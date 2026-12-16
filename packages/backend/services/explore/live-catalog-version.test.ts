import { assertEquals } from "@std/assert";
import { FakeTime } from "@std/testing/time";
import { setSharedStoreForTesting } from "../../core/kv.ts";
import { hungStore, recordingStore } from "../../core/shared-store-recording.testing.ts";
import { type Catalog, CATALOG_TTL_MS, VERSION_WAIT_MS } from "./live-catalog.ts";
import { test } from "@projective/testing";

/**
 * live-catalog-version_test — the catalogue invalidates across isolates through its shared version key
 * (Decision #339, ruling N2), and falls back to its TTL with the store absent or hung.
 *
 * Each simulated isolate is a fresh instance of the module (`./live-catalog.ts?isolate=N`) reading a
 * fake corpus instead of Postgres. They share one recording store, and also `kv.ts` itself, so its 1 s version
 * memory is shared too: the window is waited out in real time, as `kv.test.ts` does.
 */

// #region Fakes
type CatalogModule = typeof import("./live-catalog.ts");

/** The database every isolate reads: the revision a corpus read sees, and how many reads ran. */
interface Db {
	rev: number;
	reads: number;
	/** Each read waits on this before it answers. */
	gate: Promise<void>;
}

function db(): Db {
	return { rev: 1, reads: 0, gate: Promise.resolve() };
}

let isolates = 0;

/** One simulated isolate: a fresh instance of the module whose corpus read is `source`. */
async function isolate(source: Db): Promise<CatalogModule> {
	const mod: CatalogModule = await import(
		/* @vite-ignore */ `./live-catalog.ts?isolate=${++isolates}`
	);
	mod.setCatalogReaderForTesting(async () => {
		source.reads++;
		const rev = source.rev;
		await source.gate;
		return { loadedAt: rev } as unknown as Catalog;
	});
	return mod;
}

/** The revision a fake catalogue was read at. */
const revision = (catalog: Catalog) => catalog.loadedAt;

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Whether `read` settles on microtasks alone, with no timer advanced. */
async function answersAtOnce(read: Promise<unknown>, time: FakeTime): Promise<boolean> {
	let settled = false;
	const settle = () => {
		settled = true;
	};
	read.then(settle, settle);
	await time.runMicrotasks();
	return settled;
}
// #endregion

test("version key — a write in one isolate refreshes the other on its next read, without blocking it", async () => {
	const { store, reads, writes } = recordingStore();
	setSharedStoreForTesting(store);
	try {
		const source = db();
		const writer = await isolate(source);
		const reader = await isolate(source);
		assertEquals(revision(await writer.loadCatalog()), 1);
		assertEquals(revision(await reader.loadCatalog()), 1);

		source.rev = 2;
		writer.invalidateCatalog();
		await tick();
		assertEquals(
			writes.map((w) => w.key),
			[["cache", "v", "catalogue"]],
			"the write bumped the catalogue's version",
		);
		assertEquals(revision(await writer.loadCatalog()), 2, "the writer reads its own write at once");
		assertEquals(source.reads, 3);

		await new Promise((resolve) => setTimeout(resolve, 1_100));
		const held = Promise.withResolvers<void>();
		source.gate = held.promise;
		const storeReads = reads.length;
		assertEquals(revision(await reader.loadCatalog()), 1, "the read that checks is served at once");
		await tick();
		assertEquals(
			reads.slice(storeReads),
			[["cache", "v", "catalogue"]],
			"its check read the store",
		);
		assertEquals(source.reads, 4, "and the changed version started one background refresh");
		assertEquals(revision(await reader.loadCatalog()), 1, "served while the refresh runs");

		held.resolve();
		await tick();
		assertEquals(revision(await reader.loadCatalog()), 2);
		assertEquals(revision(await reader.loadCatalog()), 2);
		assertEquals(source.reads, 4, "one refresh, and the new version holds");
	} finally {
		setSharedStoreForTesting(undefined);
	}
});

test("version key — without a store, a write elsewhere reaches the other isolate when its TTL lapses", async () => {
	setSharedStoreForTesting(null);
	try {
		const source = db();
		const writer = await isolate(source);
		const reader = await isolate(source);
		using time = new FakeTime();
		assertEquals(revision(await reader.loadCatalog()), 1);

		source.rev = 2;
		writer.invalidateCatalog();
		assertEquals(revision(await writer.loadCatalog()), 2, "the writer still reads its own write");
		// Both simulated isolates share one kv.ts, so forget the version the writer's isolate now
		// holds in memory without a store: a real second isolate never sees it.
		setSharedStoreForTesting(null);

		await time.tickAsync(CATALOG_TTL_MS - 1);
		assertEquals(revision(await reader.loadCatalog()), 1, "fresh until its TTL");
		await time.tickAsync(1);
		assertEquals(revision(await reader.loadCatalog()), 1, "expired: served while it refreshes");
		await time.runMicrotasks();
		assertEquals(revision(await reader.loadCatalog()), 2);
		assertEquals(source.reads, 3);
	} finally {
		setSharedStoreForTesting(undefined);
	}
});

test("version key — a hung store never stalls a read: a load waits its bound, then the TTL governs", async () => {
	setSharedStoreForTesting(hungStore());
	try {
		const source = db();
		const reader = await isolate(source);
		using time = new FakeTime();

		const cold = reader.loadCatalog();
		await time.tickAsync(VERSION_WAIT_MS - 1);
		assertEquals(source.reads, 0, "the cold load waits on the store for the version…");
		await time.tickAsync(1);
		assertEquals(revision(await cold), 1, "…for its bound, then reads");

		const cachedRead = reader.loadCatalog();
		assertEquals(
			await answersAtOnce(cachedRead, time),
			true,
			"a cached read never waits on the store",
		);
		assertEquals(revision(await cachedRead), 1);

		source.rev = 2;
		await time.tickAsync(CATALOG_TTL_MS);
		const expiredRead = reader.loadCatalog();
		assertEquals(await answersAtOnce(expiredRead, time), true, "an expired one is served at once");
		assertEquals(revision(await expiredRead), 1);
		await time.tickAsync(VERSION_WAIT_MS);
		await time.runMicrotasks();
		assertEquals(revision(await reader.loadCatalog()), 2, "and the TTL refreshed it");
		assertEquals(source.reads, 2);
	} finally {
		setSharedStoreForTesting(undefined);
	}
});

test("version key — a store that hangs after a load never stalls a cached read's version check", async () => {
	setSharedStoreForTesting(recordingStore().store);
	try {
		const source = db();
		const reader = await isolate(source);
		using time = new FakeTime();
		assertEquals(revision(await reader.loadCatalog()), 1);

		setSharedStoreForTesting(hungStore());
		for (const attempt of ["first", "second"]) {
			const read = reader.loadCatalog();
			assertEquals(await answersAtOnce(read, time), true, `the ${attempt} cached read answers`);
		}

		source.rev = 2;
		await time.tickAsync(CATALOG_TTL_MS);
		assertEquals(revision(await reader.loadCatalog()), 1, "expired: served while it refreshes");
		await time.tickAsync(VERSION_WAIT_MS);
		await time.runMicrotasks();
		assertEquals(
			revision(await reader.loadCatalog()),
			2,
			"the TTL refreshed it past the hung store",
		);
		assertEquals(source.reads, 2);
	} finally {
		setSharedStoreForTesting(undefined);
	}
});
