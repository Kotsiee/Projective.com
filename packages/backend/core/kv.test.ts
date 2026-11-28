import { assert, assertEquals, assertRejects } from "@std/assert";
import {
	bumpCacheVersion,
	cachedGlobal,
	cacheVersion,
	cacheVersionTag,
	setSharedKvForTesting,
	watchCacheVersion,
} from "./kv.ts";

/**
 * kv_test — `cachedGlobal`, the version keys and the version watch, with no KV (as
 * `deno task test:unit` runs, without `--unstable-kv`) and over stub handles; with `--unstable-kv`
 * one case also runs over a real in-memory Deno KV.
 */

/** Just enough of `Deno.Kv`: a map behind `get` / `set` that records every call. */
function stubKv(options: { holdWrites?: boolean } = {}) {
	const store = new Map<string, unknown>();
	const reads: Deno.KvKey[] = [];
	const writes: Array<{ key: Deno.KvKey; value: unknown; expireIn?: number }> = [];
	const kv = {
		get: (key: Deno.KvKey) => {
			reads.push(key);
			const value = store.get(JSON.stringify(key)) ?? null;
			return Promise.resolve({ key, value, versionstamp: value === null ? null : "1" });
		},
		set: (key: Deno.KvKey, value: unknown, opts?: { expireIn?: number }) => {
			writes.push({ key, value, expireIn: opts?.expireIn });
			store.set(JSON.stringify(key), value);
			return options.holdWrites
				? new Promise<never>(() => {})
				: Promise.resolve({ ok: true, versionstamp: "1" });
		},
	};
	return { kv: kv as unknown as Deno.Kv, store, reads, writes };
}

/** A fetch that counts its calls and answers `value`. */
function counting<T>(value: T) {
	const calls = { count: 0 };
	const fetch = () => {
		calls.count++;
		return Promise.resolve(value);
	};
	return { calls, fetch };
}

// #region cachedGlobal

Deno.test("cachedGlobal without KV — falsy answers are values, fetched once each", async () => {
	setSharedKvForTesting(null);
	for (const value of [null, false, 0, ""]) {
		const { calls, fetch } = counting(value);
		const key = ["test", "falsy", String(value)];
		assertEquals(await cachedGlobal(key, 60_000, fetch), value);
		assertEquals(await cachedGlobal(key, 60_000, fetch), value);
		assertEquals(calls.count, 1, `${JSON.stringify(value)} must be cached, not treated as a miss`);
	}
});

Deno.test("cachedGlobal — concurrent misses share one fetch; a rejection is never stored", async () => {
	setSharedKvForTesting(null);
	const pending = Promise.withResolvers<string>();
	let calls = 0;
	const fetch = () => (++calls === 1 ? pending.promise : Promise.resolve("second"));
	const first = cachedGlobal(["test", "flight"], 60_000, fetch);
	const second = cachedGlobal(["test", "flight"], 60_000, fetch);
	pending.reject(new Error("down"));
	await assertRejects(() => first, Error, "down");
	await assertRejects(() => second, Error, "down");
	assertEquals(calls, 1, "the second caller joined the first flight");
	assertEquals(await cachedGlobal(["test", "flight"], 60_000, fetch), "second");
	assertEquals(calls, 2, "the failure was not cached");
});

Deno.test("cachedGlobal — a miss answers before its KV write settles, then serves from memory", async () => {
	const { kv, writes, reads } = stubKv({ holdWrites: true });
	setSharedKvForTesting(kv);
	const { calls, fetch } = counting({ GBP: 0.79 });
	assertEquals(await cachedGlobal(["fx", "USD"], 900_000, fetch), { GBP: 0.79 });
	assertEquals(writes.length, 1);
	assertEquals(writes[0].expireIn, 900_000);
	assertEquals(await cachedGlobal(["fx", "USD"], 900_000, fetch), { GBP: 0.79 });
	assertEquals(calls.count, 1);
	assertEquals(reads.length, 1, "the second read is a memory hit");
});

Deno.test("cachedGlobal — a KV hit fills memory and skips the fetch; an expired one is a miss", async () => {
	const { kv, store, reads } = stubKv();
	setSharedKvForTesting(kv);
	store.set(JSON.stringify(["ref", "plans"]), { value: ["pro"], expiresAt: Date.now() + 60_000 });
	store.set(JSON.stringify(["ref", "old"]), { value: "stale", expiresAt: Date.now() - 1 });
	const { calls, fetch } = counting<unknown>("fresh");

	assertEquals(await cachedGlobal(["ref", "plans"], 60_000, fetch), ["pro"]);
	assertEquals(await cachedGlobal(["ref", "plans"], 60_000, fetch), ["pro"]);
	assertEquals(calls.count, 0, "another isolate's value is served without a fetch");
	assertEquals(reads.length, 1, "and then from this isolate's memory");

	assertEquals(await cachedGlobal(["ref", "old"], 60_000, fetch), "fresh");
	assertEquals(calls.count, 1);
});

Deno.test("cachedGlobal — a value over 60 KiB is served from memory and never written to KV", async () => {
	const { kv, writes } = stubKv();
	setSharedKvForTesting(kv);
	const { calls, fetch } = counting("x".repeat(70 * 1024));
	assertEquals((await cachedGlobal(["test", "big"], 60_000, fetch)).length, 70 * 1024);
	assertEquals((await cachedGlobal(["test", "big"], 60_000, fetch)).length, 70 * 1024);
	assertEquals(writes.length, 0);
	assertEquals(calls.count, 1);
});

// #endregion

// #region Version keys

Deno.test("version keys without KV — a bump holds in its own isolate, past the version check", async () => {
	setSharedKvForTesting(null);
	assertEquals(await cacheVersion(["catalogue"]), null);
	assertEquals(await cacheVersionTag(["catalogue"]), "v0");
	await bumpCacheVersion(["catalogue"]);
	const bumped = await cacheVersion(["catalogue"]);
	assert(bumped !== null, "the writer's isolate sees its own bump (ST6: the KV-less dev server)");
	assertEquals(await cacheVersionTag(["catalogue"]), bumped);
	assertEquals(await cacheVersion(["fx"]), null, "scopes are independent");
	// Past VERSION_CHECK_MS the version is re-read, and must not lapse back to "v0" — that would
	// re-key every reader onto entries stored before the bump.
	await new Promise((resolve) => setTimeout(resolve, 1_100));
	assertEquals(await cacheVersion(["catalogue"]), bumped);
});

Deno.test("version keys — the writer's isolate sees its bump at once, under the scope's KV key", async () => {
	const { kv, writes } = stubKv();
	setSharedKvForTesting(kv);
	assertEquals(await cacheVersionTag(["messaging", "u1"]), "v0");
	await bumpCacheVersion(["messaging", "u1"]);
	assertEquals(writes[0].key, ["cache", "v", "messaging", "u1"]);
	const bumped = await cacheVersion(["messaging", "u1"]);
	assertEquals(bumped, writes[0].value);
	assertEquals(await cacheVersionTag(["messaging", "u1"]), bumped);
	assertEquals(await cacheVersion(["messaging", "u2"]), null, "scopes are independent");
});

Deno.test("version keys — another isolate's bump is read at most once a second", async () => {
	const { kv, store, reads } = stubKv();
	setSharedKvForTesting(kv);
	const scope = ["catalogue"];
	store.set(JSON.stringify(["cache", "v", ...scope]), "a");
	const [x, y] = await Promise.all([cacheVersion(scope), cacheVersion(scope)]);
	assertEquals([x, y], ["a", "a"]);

	store.set(JSON.stringify(["cache", "v", ...scope]), "b");
	assertEquals(await cacheVersion(scope), "a", "inside the window the isolate's read stands");
	assertEquals(reads.length, 1, "one KV read for every check inside the window");

	await new Promise((resolve) => setTimeout(resolve, 1_100));
	assertEquals(await cacheVersion(scope), "b", "past the window the bump is seen");
	assertEquals(reads.length, 2);
});

Deno.test("version keys over a failing KV — a bump, a read and a watch neither throw nor block", async () => {
	const failing = {
		get: () => Promise.reject(new Error("kv down")),
		set: () => Promise.reject(new Error("kv down")),
		watch: () => {
			throw new Error("kv down");
		},
	};
	setSharedKvForTesting(failing as unknown as Deno.Kv);
	await bumpCacheVersion(["messaging", "u1"]);
	assertEquals(await cacheVersion(["messaging", "u1"]), null);
	assertEquals(await cacheVersionTag(["messaging", "u1"]), "v0");
	assertEquals(await watchCacheVersion(["messaging", "u1"]), null);
});

// #endregion

// #region Watching a version (the chat's long-poll, MS3)

/** A stub whose `watch` streams the watched keys' state: at once, then after every `set` of one. */
function watchableKv() {
	const store = new Map<string, { value: unknown; versionstamp: string }>();
	const listeners = new Set<(id: string) => void>();
	let stamp = 0;
	const entryOf = (key: Deno.KvKey) => {
		const held = store.get(JSON.stringify(key));
		return { key, value: held?.value ?? null, versionstamp: held?.versionstamp ?? null };
	};
	const kv = {
		get: (key: Deno.KvKey) => Promise.resolve(entryOf(key)),
		set: (key: Deno.KvKey, value: unknown) => {
			const versionstamp = String(++stamp).padStart(20, "0");
			store.set(JSON.stringify(key), { value, versionstamp });
			for (const listener of [...listeners]) listener(JSON.stringify(key));
			return Promise.resolve({ ok: true, versionstamp });
		},
		watch: (keys: Deno.KvKey[]) => {
			const ids = keys.map((key) => JSON.stringify(key));
			let listener: (id: string) => void = () => {};
			return new ReadableStream<ReturnType<typeof entryOf>[]>({
				start(controller) {
					const emit = () => controller.enqueue(keys.map(entryOf));
					listener = (id) => {
						if (ids.includes(id)) emit();
					};
					listeners.add(listener);
					emit();
				},
				cancel() {
					listeners.delete(listener);
				},
			});
		},
	};
	return { kv: kv as unknown as Deno.Kv, set: kv.set, watchers: () => listeners.size };
}

const THREAD = ["thread", "cht-23456789ab"];

Deno.test("watch — another isolate's bump wakes the wait, and this isolate reads it at once", async () => {
	const { kv, set, watchers } = watchableKv();
	setSharedKvForTesting(kv);
	assertEquals(await cacheVersion(THREAD), null, "read, and trusted for a second");
	const watch = await watchCacheVersion(THREAD);
	assert(watch);
	const woke = watch.changed(5_000);
	await set(["cache", "v", ...THREAD], "bumped-elsewhere");
	assertEquals(await woke, true);
	assertEquals(await cacheVersion(THREAD), "bumped-elsewhere", "inside the window, not after it");
	assertEquals(watchers(), 0, "the wake closed the watch");
});

Deno.test("watch — a bump between the open and the wait is not missed", async () => {
	const { kv, watchers } = watchableKv();
	setSharedKvForTesting(kv);
	const watch = await watchCacheVersion(THREAD);
	assert(watch);
	await bumpCacheVersion(THREAD);
	const started = Date.now();
	assertEquals(await watch.changed(5_000), true);
	assert(Date.now() - started < 1_000, "answered at once, not at the timeout");
	assertEquals(watchers(), 0);
});

Deno.test("watch — no bump answers false after the hold; an abort ends it early; both close it", async () => {
	const { kv, watchers } = watchableKv();
	setSharedKvForTesting(kv);
	const quiet = await watchCacheVersion(THREAD);
	assert(quiet);
	const started = Date.now();
	assertEquals(await quiet.changed(120), false);
	assert(Date.now() - started >= 100, "it held");
	assertEquals(watchers(), 0);

	const aborted = await watchCacheVersion(THREAD);
	assert(aborted);
	const gone = new AbortController();
	const wait = aborted.changed(5_000, gone.signal);
	gone.abort();
	assertEquals(await wait, false);
	assertEquals(watchers(), 0);

	const closed = await watchCacheVersion(THREAD);
	assert(closed);
	closed.close();
	closed.close();
	assertEquals(watchers(), 0, "close is idempotent");
});

Deno.test("watch — without KV, or on a KV that cannot watch, there is nothing to wait on", async () => {
	setSharedKvForTesting(null);
	assertEquals(await watchCacheVersion(THREAD), null);
	setSharedKvForTesting(stubKv().kv);
	assertEquals(await watchCacheVersion(THREAD), null);
});

Deno.test({
	name: "version keys over a real Deno KV — a bump is read within a second and wakes a watch",
	ignore: typeof (Deno as { openKv?: unknown }).openKv !== "function",
	async fn() {
		const kv = await (Deno as unknown as { openKv(path: string): Promise<Deno.Kv> }).openKv(
			":memory:",
		);
		setSharedKvForTesting(kv);
		try {
			assertEquals(await cacheVersion(THREAD), null);
			const watch = await watchCacheVersion(THREAD);
			assert(watch);
			const woke = watch.changed(5_000);
			await kv.set(["cache", "v", ...THREAD], "from-another-isolate");
			assertEquals(await woke, true);
			assertEquals(await cacheVersion(THREAD), "from-another-isolate");

			await kv.set(["cache", "v", ...THREAD], "later");
			await new Promise((resolve) => setTimeout(resolve, 1_100));
			assertEquals(await cacheVersion(THREAD), "later", "a bump is seen within a second");
		} finally {
			setSharedKvForTesting(undefined);
			kv.close();
		}
	},
});

// #endregion
