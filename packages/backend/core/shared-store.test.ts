import { assert, assertEquals } from "@std/assert";
import { connectSharedStore } from "./kv.ts";
import {
	decodeStoreValue,
	encodeStoreValue,
	settleWithin,
	sharedStoreTarget,
	STORE_VALUE_LIMIT_BYTES,
	storeKeyId,
} from "./shared-store.ts";
import { type DenoKvHandle, denoKvStore, runsOnDeno } from "./shared-store-deno-kv.ts";
import { memoryStore } from "./shared-store-memory.ts";
import { sharedStoreConformance } from "./shared-store.testing.ts";

/**
 * shared_store_test — the shared tier's contract (Decision #757): the conformance suite for the
 * in-process store and, with `--unstable-kv`, a real in-memory Deno KV; the value codec, the
 * `SHARED_STORE_URL` reading and the choice of store; the in-process store's bounds.
 */

// #region Conformance
sharedStoreConformance({
	name: "in-process",
	open() {
		const store = memoryStore();
		return Promise.resolve({ store, peer: store, close: () => store.close() });
	},
});

/** `Deno.openKv`, read without naming `Deno`, so the file loads on a runtime that has none. */
const openKv = (globalThis as { Deno?: { openKv?: (path: string) => Promise<DenoKvHandle> } }).Deno
	?.openKv;

sharedStoreConformance({
	name: "Deno KV",
	ignore: typeof openKv !== "function",
	async open() {
		const store = denoKvStore(await openKv!(":memory:"));
		return { store, peer: store, close: () => store.close() };
	},
	quirks: {
		lateExpiry: "Deno KV deletes an expired key lazily, so callers keep their own expiresAt",
	},
});
// #endregion

// #region Codec
Deno.test("codec — tagged values round-trip through the encoding", () => {
	const value = {
		bytes: new Uint8Array(4_096).fill(7),
		big: -9_007_199_254_740_993n,
		at: new Date("2026-12-13T00:00:00.000Z"),
		odd: [Number.POSITIVE_INFINITY, Number.NaN],
		plain: { a: [1, "b", null, false] },
	};
	const text = encodeStoreValue(value);
	assert(text);
	assertEquals(decodeStoreValue(text), value);
});

Deno.test("codec — what JSON plus the tags cannot carry is refused, never mangled", () => {
	class Box {
		constructor(readonly inside: number) {}
	}
	assertEquals(encodeStoreValue(new Map([["a", 1]])), null);
	assertEquals(encodeStoreValue({ set: new Set([1]) }), null);
	assertEquals(encodeStoreValue(new Box(1)), null);
	assertEquals(encodeStoreValue({ fn: () => 1 }), null);
	assertEquals(encodeStoreValue({ "\u0000": "a forged tag" }), null);
	assertEquals(encodeStoreValue("x".repeat(STORE_VALUE_LIMIT_BYTES)), null, "over the limit");
	assertEquals(decodeStoreValue("not json"), null);
});

Deno.test("storeKeyId — the same parts are the same id; a type change is another id", () => {
	assertEquals(storeKeyId(["a", 1]), storeKeyId(["a", 1]));
	const ids = new Set([
		storeKeyId(["a", 1]),
		storeKeyId(["a", "1"]),
		storeKeyId(["a", 1n]),
		storeKeyId(["a", true]),
	]);
	assertEquals(ids.size, 4);
});

Deno.test("settleWithin — a late rejection is swallowed and the bound answers undefined", async () => {
	let reject: (error: Error) => void = () => {};
	const slow = new Promise<number>((_, no) => reject = no);
	assertEquals(await settleWithin(slow, 20), undefined);
	reject(new Error("too late"));
	assertEquals(await settleWithin(Promise.resolve(3), 20), 3);
	assertEquals(await settleWithin(Promise.reject(new Error("no")), 20), undefined);
});
// #endregion

// #region Choosing the store
Deno.test("sharedStoreTarget — a redis(s) URL is Valkey; unset and the placeholder are nothing", () => {
	assertEquals(sharedStoreTarget(undefined), null);
	assertEquals(sharedStoreTarget(""), null);
	assertEquals(sharedStoreTarget("  "), null);
	assertEquals(sharedStoreTarget("XXXX-XXXX"), null);
	assertEquals(sharedStoreTarget("redis://127.0.0.1:6379"), {
		kind: "valkey",
		url: "redis://127.0.0.1:6379",
	});
	assertEquals(sharedStoreTarget("rediss://default:secret@cache.example:25061"), {
		kind: "valkey",
		url: "rediss://default:secret@cache.example:25061",
	});
	assertEquals(sharedStoreTarget("https://cache.example"), "invalid");
	assertEquals(sharedStoreTarget("redis://"), "invalid");
	assertEquals(sharedStoreTarget("cache.example:6379"), "invalid");
});

Deno.test({
	name: "connectSharedStore — on Deno without --unstable-kv, no URL means no store, as before",
	ignore: !runsOnDeno() || typeof openKv === "function",
	async fn() {
		assertEquals(await connectSharedStore(undefined), null);
		assertEquals(await connectSharedStore("XXXX-XXXX"), null);
	},
});

Deno.test({
	name: "connectSharedStore — a value that is not a redis(s) URL is ignored after one warning",
	ignore: !runsOnDeno() || typeof openKv === "function",
	async fn() {
		const warn = console.warn;
		const warned: string[] = [];
		console.warn = (...parts: unknown[]) => warned.push(parts.map(String).join(" "));
		try {
			assertEquals(await connectSharedStore("https://user:hunter2@cache.example"), null);
		} finally {
			console.warn = warn;
		}
		assertEquals(warned.length, 1);
		assert(!warned[0].includes("hunter2"), "the value is never logged");
	},
});
// #endregion

// #region In-process bounds
Deno.test("in-process — past its entry bound the least recently used entry goes first", async () => {
	const store = memoryStore({ maxEntries: 2 });
	await store.set(["a"], 1, 60_000);
	await store.set(["b"], 2, 60_000);
	assertEquals(await store.get(["a"]), 1, "a is now the most recently used");
	await store.set(["c"], 3, 60_000);
	assertEquals(await store.get(["b"]), null);
	assertEquals(await store.get(["a"]), 1);
	assertEquals(await store.get(["c"]), 3);
});

Deno.test("in-process — past its byte bound entries go until it fits", async () => {
	const store = memoryStore({ maxBytes: 3_000 });
	await store.set(["a"], "x".repeat(1_000), 60_000);
	await store.set(["b"], "y".repeat(1_000), 60_000);
	await store.set(["c"], "z".repeat(1_000), 60_000);
	assertEquals(await store.get(["a"]), null);
	assertEquals((await store.get<string>(["c"]))?.length, 1_000);
});

Deno.test("in-process — cache fills never push out a version key", async () => {
	const store = memoryStore({ maxEntries: 1, maxHeld: 8 });
	await store.set(["cache", "v", "fx"], "version-1");
	for (let n = 0; n < 50; n++) await store.set(["fill", n], n, 60_000);
	assertEquals(await store.get(["cache", "v", "fx"]), "version-1");
});

Deno.test("in-process — expiry follows the store's clock; a rewrite of a key resets it", async () => {
	const clock = { now: 1_000 };
	const store = memoryStore({ now: () => clock.now });
	await store.set(["k"], "first", 100);
	clock.now = 1_099;
	assertEquals(await store.get(["k"]), "first");
	await store.set(["k"], "second");
	clock.now = 10_000;
	assertEquals(await store.get(["k"]), "second", "no TTL now: held");
	await store.set(["k"], "third", 100);
	clock.now = 10_100;
	assertEquals(await store.get(["k"]), null);
});

Deno.test("in-process — closing the store ends its open watches", async () => {
	const store = memoryStore();
	const watch = await store.watch(["w"]);
	assert(watch);
	const next = watch.next();
	await store.close();
	assertEquals(await next, undefined);
});
// #endregion
