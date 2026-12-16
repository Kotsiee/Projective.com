import { assert, assertEquals, assertRejects } from "@std/assert";
import {
	bumpCacheVersion,
	cachedGlobal,
	cacheVersion,
	cacheVersionTag,
	setSharedStoreForTesting,
	watchCacheVersion,
} from "./kv.ts";
import { downStore, recordingStore } from "./shared-store-recording.testing.ts";
import { test } from "@projective/testing";

/**
 * kv_test — `cachedGlobal`, the version keys and the version watch: with no shared store, over a
 * recording one ({@link recordingStore}) and over one that is down.
 */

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

test("cachedGlobal without a store — falsy answers are values, fetched once each", async () => {
	setSharedStoreForTesting(null);
	for (const value of [null, false, 0, ""]) {
		const { calls, fetch } = counting(value);
		const key = ["test", "falsy", String(value)];
		assertEquals(await cachedGlobal(key, 60_000, fetch), value);
		assertEquals(await cachedGlobal(key, 60_000, fetch), value);
		assertEquals(calls.count, 1, `${JSON.stringify(value)} must be cached, not treated as a miss`);
	}
});

test("cachedGlobal — concurrent misses share one fetch; a rejection is never stored", async () => {
	setSharedStoreForTesting(null);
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

test("cachedGlobal — a miss answers before its store write settles, then serves from memory", async () => {
	const { store, writes, reads } = recordingStore({ holdWrites: true });
	setSharedStoreForTesting(store);
	const { calls, fetch } = counting({ GBP: 0.79 });
	assertEquals(await cachedGlobal(["fx", "USD"], 900_000, fetch), { GBP: 0.79 });
	assertEquals(writes.length, 1);
	assertEquals(writes[0].ttlMs, 900_000);
	assertEquals(await cachedGlobal(["fx", "USD"], 900_000, fetch), { GBP: 0.79 });
	assertEquals(calls.count, 1);
	assertEquals(reads.length, 1, "the second read is a memory hit");
});

test("cachedGlobal — a store hit fills memory and skips the fetch; an expired one is a miss", async () => {
	const { store, peer, reads } = recordingStore();
	setSharedStoreForTesting(store);
	await peer.set(["ref", "plans"], { value: ["pro"], expiresAt: Date.now() + 60_000 });
	await peer.set(["ref", "old"], { value: "stale", expiresAt: Date.now() - 1 });
	const { calls, fetch } = counting<unknown>("fresh");

	assertEquals(await cachedGlobal(["ref", "plans"], 60_000, fetch), ["pro"]);
	assertEquals(await cachedGlobal(["ref", "plans"], 60_000, fetch), ["pro"]);
	assertEquals(calls.count, 0, "another isolate's value is served without a fetch");
	assertEquals(reads.length, 1, "and then from this isolate's memory");

	assertEquals(await cachedGlobal(["ref", "old"], 60_000, fetch), "fresh");
	assertEquals(calls.count, 1);
});

test("cachedGlobal — a value over 60 KiB is served from memory and never written to the store", async () => {
	const { store, writes } = recordingStore();
	setSharedStoreForTesting(store);
	const { calls, fetch } = counting("x".repeat(70 * 1024));
	assertEquals((await cachedGlobal(["test", "big"], 60_000, fetch)).length, 70 * 1024);
	assertEquals((await cachedGlobal(["test", "big"], 60_000, fetch)).length, 70 * 1024);
	assertEquals(writes.length, 0);
	assertEquals(calls.count, 1);
});

// #endregion

// #region Version keys

test("version keys without a store — a bump holds in its own isolate, past the version check", async () => {
	setSharedStoreForTesting(null);
	assertEquals(await cacheVersion(["catalogue"]), null);
	assertEquals(await cacheVersionTag(["catalogue"]), "v0");
	await bumpCacheVersion(["catalogue"]);
	const bumped = await cacheVersion(["catalogue"]);
	assert(bumped !== null, "the writer's isolate sees its own bump (ST6)");
	assertEquals(await cacheVersionTag(["catalogue"]), bumped);
	assertEquals(await cacheVersion(["fx"]), null, "scopes are independent");
	// Past VERSION_CHECK_MS the version is re-read, and must not lapse back to "v0" — that would
	// re-key every reader onto entries stored before the bump.
	await new Promise((resolve) => setTimeout(resolve, 1_100));
	assertEquals(await cacheVersion(["catalogue"]), bumped);
});

test("version keys — the writer's isolate sees its bump at once, under the scope's store key", async () => {
	const { store, writes } = recordingStore();
	setSharedStoreForTesting(store);
	assertEquals(await cacheVersionTag(["messaging", "u1"]), "v0");
	await bumpCacheVersion(["messaging", "u1"]);
	assertEquals(writes[0].key, ["cache", "v", "messaging", "u1"]);
	const bumped = await cacheVersion(["messaging", "u1"]);
	assertEquals(bumped, writes[0].value);
	assertEquals(await cacheVersionTag(["messaging", "u1"]), bumped);
	assertEquals(await cacheVersion(["messaging", "u2"]), null, "scopes are independent");
});

test("version keys — another isolate's bump is read at most once a second", async () => {
	const { store, peer, reads } = recordingStore();
	setSharedStoreForTesting(store);
	const scope = ["catalogue"];
	await peer.set(["cache", "v", ...scope], "a");
	const [x, y] = await Promise.all([cacheVersion(scope), cacheVersion(scope)]);
	assertEquals([x, y], ["a", "a"]);

	await peer.set(["cache", "v", ...scope], "b");
	assertEquals(await cacheVersion(scope), "a", "inside the window the isolate's read stands");
	assertEquals(reads.length, 1, "one store read for every check inside the window");

	await new Promise((resolve) => setTimeout(resolve, 1_100));
	assertEquals(await cacheVersion(scope), "b", "past the window the bump is seen");
	assertEquals(reads.length, 2);
});

test("version keys over a store that is down — a bump, a read and a watch neither throw nor block", async () => {
	setSharedStoreForTesting(downStore());
	await bumpCacheVersion(["messaging", "u1"]);
	assertEquals(await cacheVersion(["messaging", "u1"]), null);
	assertEquals(await cacheVersionTag(["messaging", "u1"]), "v0");
	assertEquals(await watchCacheVersion(["messaging", "u1"]), null);
});

// #endregion

// #region Watching a version (the chat's long-poll, MS3)

const THREAD = ["thread", "cht-23456789ab"];

test("watch — another isolate's bump wakes the wait, and this isolate reads it at once", async () => {
	const { store, peer, watching } = recordingStore();
	setSharedStoreForTesting(store);
	assertEquals(await cacheVersion(THREAD), null, "read, and trusted for a second");
	const watch = await watchCacheVersion(THREAD);
	assert(watch);
	const woke = watch.changed(5_000);
	await peer.set(["cache", "v", ...THREAD], "bumped-elsewhere");
	assertEquals(await woke, true);
	assertEquals(await cacheVersion(THREAD), "bumped-elsewhere", "inside the window, not after it");
	assertEquals(watching(), 0, "the wake closed the watch");
});

test("watch — a bump between the open and the wait is not missed", async () => {
	const { store, watching } = recordingStore();
	setSharedStoreForTesting(store);
	const watch = await watchCacheVersion(THREAD);
	assert(watch);
	await bumpCacheVersion(THREAD);
	const started = Date.now();
	assertEquals(await watch.changed(5_000), true);
	assert(Date.now() - started < 1_000, "answered at once, not at the timeout");
	assertEquals(watching(), 0);
});

test("watch — no bump answers false after the hold; an abort ends it early; both close it", async () => {
	const { store, watching } = recordingStore();
	setSharedStoreForTesting(store);
	const quiet = await watchCacheVersion(THREAD);
	assert(quiet);
	const started = Date.now();
	assertEquals(await quiet.changed(120), false);
	assert(Date.now() - started >= 100, "it held");
	assertEquals(watching(), 0);

	const aborted = await watchCacheVersion(THREAD);
	assert(aborted);
	const gone = new AbortController();
	const wait = aborted.changed(5_000, gone.signal);
	gone.abort();
	assertEquals(await wait, false);
	assertEquals(watching(), 0);

	const closed = await watchCacheVersion(THREAD);
	assert(closed);
	closed.close();
	closed.close();
	assertEquals(watching(), 0, "close is idempotent");
});

test("watch — without a store, or on one that cannot watch, there is nothing to wait on", async () => {
	setSharedStoreForTesting(null);
	assertEquals(await watchCacheVersion(THREAD), null);
	setSharedStoreForTesting(recordingStore({ noWatch: true }).store);
	assertEquals(await watchCacheVersion(THREAD), null);
});

// #endregion
