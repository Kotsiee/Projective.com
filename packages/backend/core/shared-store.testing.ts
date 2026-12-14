/**
 * shared-store.testing — the one conformance suite every shared-tier adapter runs (Decision #757).
 *
 * `shared-store.test.ts` runs it for the in-process store and, with `--unstable-kv`, a real in-memory
 * Deno KV; `shared-store-valkey.test.ts` runs it for Valkey when `SHARED_STORE_TEST_URL` names a
 * server. A case an adapter cannot keep is skipped only through {@link ConformanceTarget.quirks},
 * which names why, so the difference stays written down.
 */

import { assert, assertEquals } from "@std/assert";
import { type SharedStore, STORE_VALUE_LIMIT_BYTES, type StoreKey } from "./shared-store.ts";
import { test } from "@projective/testing";

// #region Target
/** One adapter under test. */
export interface ConformanceTarget {
	/** The adapter's name, which leads every case's name. */
	name: string;
	/**
	 * A fresh store, and a peer: a second handle on the same backend, standing for another process
	 * (the store itself where the backend lives in one handle). `close` releases both.
	 */
	open(): Promise<{ store: SharedStore; peer: SharedStore; close(): Promise<void> }>;
	/** Skip the whole suite, e.g. when its server or runtime flag is absent. */
	ignore?: boolean;
	/**
	 * Cases this adapter does not keep, each with its reason. `lateExpiry`: an entry may still be read
	 * for a while past its TTL (Deno KV deletes expired keys lazily), so callers keep `expiresAt`.
	 */
	quirks?: { lateExpiry?: string };
}

/** A key unique to one case, so cases on a shared server never meet. */
function keyFor(scope: string): StoreKey {
	return ["conformance", scope, crypto.randomUUID()];
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

/** What a watch's `next` gave within `ms`, or `"pending"` when it had not settled. */
async function nextWithin(
	next: Promise<{ value: unknown } | undefined>,
	ms: number,
): Promise<{ value: unknown } | undefined | "pending"> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			next,
			new Promise<"pending">((resolve) => timer = setTimeout(() => resolve("pending"), ms)),
		]);
	} finally {
		clearTimeout(timer);
	}
}
// #endregion

// #region Suite
/** Register the conformance cases for `target`. */
export function sharedStoreConformance(target: ConformanceTarget): void {
	const each = (
		name: string,
		run: (store: SharedStore, peer: SharedStore) => Promise<void>,
		skip?: string,
	) => {
		test({
			name: `${target.name} conformance — ${name}${skip ? ` (skipped: ${skip})` : ""}`,
			ignore: target.ignore || skip !== undefined,
			sanitizeResources: false,
			sanitizeOps: false,
			async fn() {
				const { store, peer, close } = await target.open();
				try {
					await run(store, peer);
				} finally {
					await close();
				}
			},
		});
	};

	each("a key never written is a miss", async (store) => {
		assertEquals(await store.get(keyFor("miss")), null);
	});

	each(
		"values round-trip, falsy ones and bytes, bigints and dates inside JSON",
		async (store, peer) => {
			const values: unknown[] = [
				0,
				false,
				"",
				"text",
				-1.5,
				[1, "two", null],
				{ nested: { list: [true], at: new Date("2026-12-13T10:00:00.000Z") } },
				{ bytes: new Uint8Array([0, 1, 254, 255]), big: 12_345_678_901_234_567_890n },
			];
			for (const value of values) {
				const key = keyFor("round-trip");
				assertEquals(await store.set(key, value, 60_000), true);
				assertEquals(await peer.get(key), value, `read back from another handle: ${String(value)}`);
			}
		},
	);

	each("a read is a copy: changing it does not change what is held", async (store) => {
		const key = keyFor("copy");
		await store.set(key, { list: [1] }, 60_000);
		const first = await store.get<{ list: number[] }>(key);
		first!.list.push(2);
		assertEquals(await store.get(key), { list: [1] });
	});

	each(
		"a value over the 64 KiB limit is refused and never read; one under it is held",
		async (store) => {
			const big = keyFor("big");
			assertEquals(
				await store.set(big, "x".repeat(STORE_VALUE_LIMIT_BYTES + 1_024), 60_000),
				false,
			);
			assertEquals(await store.get(big), null);
			const fits = keyFor("fits");
			assertEquals(await store.set(fits, "y".repeat(50 * 1_024), 60_000), true);
			assertEquals((await store.get<string>(fits))?.length, 50 * 1_024);
		},
	);

	each(
		"an entry is gone once its TTL passes",
		async (store) => {
			const key = keyFor("ttl");
			await store.set(key, "brief", 50);
			assertEquals(await store.get(key), "brief");
			await sleep(150);
			assertEquals(await store.get(key), null);
		},
		target.quirks?.lateExpiry,
	);

	each(
		"an entry without a TTL is held; a write replaces it; a delete drops it",
		async (store, peer) => {
			const key = keyFor("held");
			await store.set(key, "v1");
			await sleep(150);
			assertEquals(await peer.get(key), "v1");
			await peer.set(key, "v2");
			assertEquals(await store.get(key), "v2");
			await store.delete(key);
			assertEquals(await peer.get(key), null);
			await store.delete(key);
		},
	);

	each("keys differ by each part's type, not only its text", async (store) => {
		const scope = crypto.randomUUID();
		await store.set(["conformance", scope, 1], "number", 60_000);
		await store.set(["conformance", scope, "1"], "string", 60_000);
		await store.set(["conformance", scope, 1n], "bigint", 60_000);
		await store.set(["conformance", scope, true], "boolean", 60_000);
		assertEquals(await store.get(["conformance", scope, 1]), "number");
		assertEquals(await store.get(["conformance", scope, "1"]), "string");
		assertEquals(await store.get(["conformance", scope, 1n]), "bigint");
		assertEquals(await store.get(["conformance", scope, true]), "boolean");
	});

	each("a watch wakes on a write after it opened, with the value written", async (store, peer) => {
		const key = keyFor("watch");
		const watch = await store.watch(key);
		assert(watch, "the store can watch");
		const next = watch.next();
		await peer.set(key, "bumped");
		assertEquals(await nextWithin(next, 2_000), { value: "bumped" });
		watch.close();
	});

	each("a write between the open and the wait is not missed", async (store, peer) => {
		const key = keyFor("watch-gap");
		const watch = await store.watch(key);
		assert(watch);
		await peer.set(key, "early");
		await sleep(50);
		assertEquals(await nextWithin(watch.next(), 2_000), { value: "early" });
		watch.close();
	});

	each("a write before the watch opened does not wake it; a delete does", async (store, peer) => {
		const key = keyFor("watch-baseline");
		await store.set(key, "before");
		const watch = await store.watch(key);
		assert(watch);
		const next = watch.next();
		assertEquals(await nextWithin(next, 150), "pending");
		await peer.delete(key);
		assertEquals(await nextWithin(next, 2_000), { value: null });
		watch.close();
	});

	each("closing a watch ends its wait; closing twice is harmless", async (store) => {
		const watch = await store.watch(keyFor("watch-close"));
		assert(watch);
		const next = watch.next();
		watch.close();
		watch.close();
		assertEquals(await nextWithin(next, 2_000), undefined);
	});
}
// #endregion
