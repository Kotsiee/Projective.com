import { assert, assertEquals, assertInstanceOf, assertRejects, assertThrows } from "@std/assert";
import { fromVitest, test, type TestFn, type TestOptions, type VitestTestApi } from "./runner.ts";

// #region [Fakes]

type Registered = { via: "test" | "skip" | "only"; name: string; body: () => Promise<void> };

/** A stand-in for Vitest's global `test` that records what was registered. */
function fakeVitest(): { api: VitestTestApi; registered: Registered[] } {
	const registered: Registered[] = [];
	const record = (via: Registered["via"]) => (name: string, body: () => Promise<void>) => {
		registered.push({ via, name, body });
	};
	const api = Object.assign(record("test"), { skip: record("skip"), only: record("only") });
	return { api, registered };
}

const noop: TestFn = () => {};

// #endregion

// #region [Vitest adapter]

test("ignore maps to skip, and only to only", () => {
	const vitest = fakeVitest();
	const shim = fromVitest(vitest.api);
	shim("runs", noop);
	shim("ignored", { ignore: true }, noop);
	shim({ name: "focused", only: true, fn: noop });
	shim("ignore wins over only", { ignore: true, only: true }, noop);
	assertEquals(
		vitest.registered.map(({ via, name }) => [via, name]),
		[
			["test", "runs"],
			["skip", "ignored"],
			["only", "focused"],
			["skip", "ignore wins over only"],
		],
	);
});

test("a test whose options come without a function is refused at registration", () => {
	const shim = fromVitest(fakeVitest().api);
	assertThrows(
		() => (shim as unknown as (name: string, options: TestOptions) => void)("half", {}),
		TypeError,
		"no function to run",
	);
});

test("steps run inline and in order, and an ignored step resolves false", async () => {
	const vitest = fakeVitest();
	const order: string[] = [];
	const results: boolean[] = [];
	fromVitest(vitest.api)("stepped", async (t) => {
		order.push(t.name);
		results.push(await t.step("one", () => void order.push("one")));
		results.push(await t.step({ name: "skipped", ignore: true, fn: () => void order.push("x") }));
		results.push(
			await t.step("two", async (inner) => {
				order.push(inner.name);
				results.push(await inner.step("two.a", () => void order.push("two.a")));
			}),
		);
	});
	await vitest.registered[0].body();
	assertEquals(order, ["stepped", "one", "two", "two.a"]);
	assertEquals(results, [true, false, true, true]);
});

test("a failed step does not stop the next one, and the test fails with it", async () => {
	const vitest = fakeVitest();
	const after: boolean[] = [];
	fromVitest(vitest.api)("one failure", async (t) => {
		after.push(
			await t.step("breaks", () => {
				throw new Error("step broke");
			}),
		);
		after.push(await t.step("still runs", noop));
	});
	await assertRejects(() => vitest.registered[0].body(), Error, "step broke");
	assertEquals(after, [false, true]);
});

test("a failure inside a nested step fails its parent step and the test", async () => {
	const vitest = fakeVitest();
	let parent: boolean | undefined;
	fromVitest(vitest.api)("nested", async (t) => {
		parent = await t.step("outer", async (inner) => {
			await inner.step("inner", () => {
				throw new Error("inner broke");
			});
		});
	});
	await assertRejects(() => vitest.registered[0].body(), Error, "inner broke");
	assertEquals(parent, false);
});

test("two failed steps fail the test with both errors", async () => {
	const vitest = fakeVitest();
	fromVitest(vitest.api)("two failures", async (t) => {
		await t.step("a", () => {
			throw new Error("a broke");
		});
		await t.step("b", () => {
			throw new Error("b broke");
		});
	});
	const error = await assertRejects(() => vitest.registered[0].body());
	assertInstanceOf(error, AggregateError);
	assertEquals(error.errors.map((e: Error) => e.message), ["a broke", "b broke"]);
	assert(error.message.includes('2 steps of "two failures" failed'));
});

// #endregion
