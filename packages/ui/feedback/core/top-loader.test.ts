import { assertEquals, assertRejects } from "@std/assert";
import { FakeTime } from "@std/testing/time";
import { createTopLoader, TOP_LOADER_TIMING, TOP_LOADER_TRICKLE } from "./top-loader.ts";

const { revealDelayMs, finishMs, fadeMs, safetyMs } = TOP_LOADER_TIMING;
const FIRST = TOP_LOADER_TRICKLE[0].to;
const LAST = TOP_LOADER_TRICKLE[TOP_LOADER_TRICKLE.length - 1].to;

// #region Reveal threshold
Deno.test("a job that ends inside the reveal threshold never shows the bar", () => {
	using time = new FakeTime(0);
	const loader = createTopLoader();

	const end = loader.start();
	assertEquals(loader.busy.value, true);
	time.tick(revealDelayMs - 1);
	end();
	time.tick(revealDelayMs * 10);
	assertEquals(loader.phase.value, "idle");
	assertEquals(loader.value.value, FIRST);
	assertEquals(loader.busy.value, false);
});

Deno.test("a job still open at the threshold reveals the bar at the first step", () => {
	using time = new FakeTime(0);
	const loader = createTopLoader();

	loader.start();
	time.tick(revealDelayMs - 1);
	assertEquals(loader.phase.value, "idle");
	time.tick(1);
	assertEquals(loader.phase.value, "loading");
	assertEquals(loader.value.value, 0.12);
});
// #endregion

// #region Trickle
Deno.test("the trickle decelerates through 12 → 45 → 72 → 88% and never reaches 100% on its own", () => {
	using time = new FakeTime(0);
	const loader = createTopLoader({ safetyMs: Number.POSITIVE_INFINITY });

	loader.start();
	time.tick(revealDelayMs);
	const seen: number[] = [loader.value.value];
	for (const step of TOP_LOADER_TRICKLE.slice(1)) {
		time.tick(step.at - (TOP_LOADER_TRICKLE[TOP_LOADER_TRICKLE.indexOf(step) - 1]?.at ?? 0));
		seen.push(loader.value.value);
	}
	assertEquals(seen.slice(0, 4), [0.12, 0.45, 0.72, 0.88]);
	// Each increment is smaller than the one before it.
	for (let i = 2; i < seen.length; i++) {
		assertEquals(seen[i] - seen[i - 1] < seen[i - 1] - seen[i - 2], true, `step ${i}`);
	}
	time.tick(60_000);
	assertEquals(loader.phase.value, "loading");
	assertEquals(loader.value.value, LAST);
	assertEquals(loader.value.value < 1, true);
});
// #endregion

// #region Completion
Deno.test("ending the last job snaps to 100%, fades, then rests at the first step", async () => {
	using time = new FakeTime(0);
	const loader = createTopLoader();

	const end = loader.start();
	time.tick(revealDelayMs + 1_500);
	end();
	// The settle waits one task, so a navigation started right after a save keeps the same line.
	assertEquals(loader.phase.value, "loading");
	await time.tickAsync(0);
	assertEquals(loader.phase.value, "finishing");
	assertEquals(loader.value.value, 1);
	time.tick(finishMs + fadeMs - 1);
	assertEquals(loader.phase.value, "finishing");
	time.tick(1);
	assertEquals(loader.phase.value, "idle");
	assertEquals(loader.value.value, FIRST);
});

Deno.test("the bar completes only when the LAST open job ends, and an end is idempotent", async () => {
	using time = new FakeTime(0);
	const loader = createTopLoader();

	const a = loader.start();
	const b = loader.start();
	time.tick(revealDelayMs);
	a();
	a();
	await time.tickAsync(10);
	assertEquals(loader.phase.value, "loading");
	assertEquals(loader.busy.value, true);
	b();
	await time.tickAsync(0);
	assertEquals(loader.phase.value, "finishing");
});

Deno.test("done() ends every open job at once", async () => {
	using time = new FakeTime(0);
	const loader = createTopLoader();

	loader.start();
	loader.start();
	time.tick(revealDelayMs);
	loader.done();
	await time.tickAsync(0);
	assertEquals(loader.phase.value, "finishing");
	assertEquals(loader.busy.value, false);
});

Deno.test("a job opened in the same task the last one ended keeps the line going", async () => {
	using time = new FakeTime(0);
	const loader = createTopLoader();

	const save = loader.start();
	time.tick(revealDelayMs + 300);
	const before = loader.value.value;
	save();
	loader.start(); // `location.assign(next)` right after the save resolved
	await time.tickAsync(0);
	assertEquals(loader.phase.value, "loading");
	assertEquals(loader.value.value >= before, true);
});

Deno.test("a job opened during the fade resumes the same line, nearly full, without a restart", async () => {
	using time = new FakeTime(0);
	const loader = createTopLoader();

	const first = loader.start();
	time.tick(revealDelayMs);
	first();
	await time.tickAsync(0);
	assertEquals(loader.phase.value, "finishing");
	time.tick(finishMs / 2);
	loader.start();
	assertEquals(loader.phase.value, "loading");
	assertEquals(loader.value.value, LAST);
	time.tick(finishMs + fadeMs);
	assertEquals(loader.phase.value, "loading");
});
// #endregion

// #region Safety & reset
Deno.test("a cycle completes itself after the safety timeout", () => {
	using time = new FakeTime(0);
	const loader = createTopLoader();

	loader.start();
	time.tick(safetyMs - 1);
	assertEquals(loader.phase.value, "loading");
	time.tick(1);
	assertEquals(loader.phase.value, "finishing");
	assertEquals(loader.busy.value, false);
	time.tick(finishMs + fadeMs);
	assertEquals(loader.phase.value, "idle");
});

Deno.test("reset() drops straight to idle with no completion and cancels every timer", () => {
	using time = new FakeTime(0);
	const loader = createTopLoader();

	loader.start();
	time.tick(revealDelayMs + 1_000);
	loader.reset();
	assertEquals(loader.phase.value, "idle");
	assertEquals(loader.value.value, FIRST);
	assertEquals(loader.busy.value, false);
	time.tick(safetyMs * 2);
	assertEquals(loader.phase.value, "idle");
});
// #endregion

// #region track()
Deno.test("track() ends its job however the work settles, and passes the outcome through", async () => {
	using time = new FakeTime(0);
	const loader = createTopLoader();

	const ok = loader.track(Promise.resolve(42));
	assertEquals(loader.busy.value, true);
	assertEquals(await ok, 42);
	assertEquals(loader.busy.value, false);

	await assertRejects(() => loader.track(Promise.reject(new Error("refused"))), Error, "refused");
	assertEquals(loader.busy.value, false);
	await time.tickAsync(revealDelayMs * 2);
	assertEquals(loader.phase.value, "idle");
});
// #endregion
