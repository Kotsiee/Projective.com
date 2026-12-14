import { assert, assertEquals } from "@std/assert";
import { FakeTime } from "@std/testing/time";
import type { FxRateTable } from "@projective/types/finance";
import { setSharedKvForTesting } from "../../core/kv.ts";
import { FxService, setFxSourceForTesting } from "./FxService.ts";
import { test } from "@projective/testing";

/**
 * FxService.cache_test — the FX table in its Q11 tier (Decision #341, ruling E1 Q11; D-12, QW-7):
 * memory → Deno KV → `finance.fx_rates`, one database read per base however many requests wait
 * (ruling E1 Q10), and the `fx` version as the cross-isolate invalidation (Decision #339, ruling N2).
 * The database is a counting fake ({@link setFxSourceForTesting}); KV is a stub that records every
 * call, shared the way two isolates would share the real one.
 */

// #region Fakes
/** Just enough of `Deno.Kv`: a map behind `get` / `set` that records every key read and written. */
function stubKv() {
	const store = new Map<string, unknown>();
	const reads: Deno.KvKey[] = [];
	const writes: Deno.KvKey[] = [];
	const kv = {
		get: (key: Deno.KvKey) => {
			reads.push(key);
			const value = store.get(JSON.stringify(key)) ?? null;
			return Promise.resolve({ key, value, versionstamp: value === null ? null : "1" });
		},
		set: (key: Deno.KvKey, value: unknown) => {
			writes.push(key);
			store.set(JSON.stringify(key), value);
			return Promise.resolve({ ok: true, versionstamp: "1" });
		},
	};
	return { kv: kv as unknown as Deno.Kv, store, reads, writes };
}

/** A table as the database would answer it, at `usd`. */
function table(usd: number): FxRateTable {
	return {
		base: "GBP",
		rates: { GBP: 1, USD: usd },
		asOf: new Date().toISOString(),
		provider: "test",
		stale: false,
	};
}

/** The database: counts its reads; each waits on `gate`, then answers the current `usd` rate. */
function fakeDb(options: { complete?: boolean; answer?: boolean } = {}) {
	const db = { reads: 0, usd: 1.27, gate: Promise.resolve() };
	setFxSourceForTesting(async () => {
		db.reads++;
		const usd = db.usd;
		await db.gate;
		if (options.answer === false) return null;
		return { table: table(usd), complete: options.complete ?? true };
	});
	return db;
}

/** Whether a recorded KV key is a table's (not a version's). */
const isTableKey = (key: Deno.KvKey) =>
	key[0] === "finance" && key[1] === "fx" && key[2] === "table";

/** Reset every cache and restore the real database and KV after `run`. */
async function isolated(kv: Deno.Kv | null, run: () => Promise<void>): Promise<void> {
	setSharedKvForTesting(kv);
	try {
		await run();
	} finally {
		setFxSourceForTesting(null);
		setSharedKvForTesting(undefined);
	}
}

/** Fifteen minutes, the table's TTL, and a second past it. */
const PAST_TTL_MS = 15 * 60_000 + 1_000;
// #endregion

test("FX tiers — N reads inside the TTL: one fill, then no KV read and no database read", async () => {
	const { kv, reads } = stubKv();
	await isolated(kv, async () => {
		const time = new FakeTime();
		try {
			const db = fakeDb();
			assertEquals((await FxService.rates()).rates.USD, 1.27);
			assertEquals(db.reads, 1);
			assertEquals(
				reads.filter(isTableKey).length,
				1,
				"the first read misses memory and asks KV once",
			);
			const filled = reads.length;

			for (let i = 0; i < 50; i++) await FxService.rates();
			time.tick(10 * 60_000); // still inside the 15 min TTL
			for (let i = 0; i < 50; i++) await FxService.rates();

			assertEquals(reads.length, filled, "after the first fill no read reaches KV");
			assertEquals(db.reads, 1);
		} finally {
			time.restore();
		}
	});
});

test("FX tiers — concurrent reads at expiry share ONE database read", async () => {
	const { kv } = stubKv();
	await isolated(kv, async () => {
		const time = new FakeTime();
		try {
			const db = fakeDb();
			await FxService.rates();
			assertEquals(db.reads, 1);

			time.tick(PAST_TTL_MS); // memory AND the KV copy are past their TTL
			db.usd = 1.3;
			let release!: () => void;
			db.gate = new Promise((resolve) => release = resolve);
			const waiting = Array.from({ length: 20 }, () => FxService.rates());
			await time.runMicrotasks();
			release();
			const tables = await Promise.all(waiting);

			assertEquals(db.reads, 2, "twenty requests at expiry cost one database read");
			assert(tables.every((t) => t.rates.USD === 1.3));
		} finally {
			time.restore();
		}
	});
});

test("FX tiers — a KV hit (another isolate's fill) fills memory; the database is not read", async () => {
	const { kv, store, reads } = stubKv();
	await isolated(kv, async () => {
		const db = fakeDb();
		store.set(
			JSON.stringify(["finance", "fx", "table", "GBP", "v0"]),
			{ value: table(1.25), expiresAt: Date.now() + 60_000 },
		);
		assertEquals((await FxService.rates()).rates.USD, 1.25);
		const filled = reads.length;
		for (let i = 0; i < 20; i++) await FxService.rates();
		assertEquals(reads.length, filled, "the KV hit filled memory");
		assertEquals(db.reads, 0);
	});
});

test("FX tiers — invalidate() bumps the fx version: the next read refills once", async () => {
	const { kv, writes } = stubKv();
	await isolated(kv, async () => {
		const db = fakeDb();
		await FxService.rates();
		db.usd = 1.31;
		await FxService.invalidate();
		assert(writes.some((key) => JSON.stringify(key) === JSON.stringify(["cache", "v", "fx"])));
		assertEquals((await FxService.rates()).rates.USD, 1.31);
		for (let i = 0; i < 10; i++) await FxService.rates();
		assertEquals(db.reads, 2);
	});
});

test("FX tiers — the feed's write invalidates through refreshRates", async () => {
	await isolated(null, async () => {
		const db = fakeDb();
		await FxService.rates();
		const recorded = await FxService.refreshRates({
			feed: null,
			record: () =>
				Promise.resolve({ recorded: 12, quotes: 12, provider: "test", as_of: null, replay: false }),
		});
		assert(recorded.ok);
		db.usd = 1.4;
		assertEquals((await FxService.rates()).rates.USD, 1.4, "new rates are read at once");
		assertEquals(db.reads, 2);
	});
});

test("FX tiers — an incomplete table and an unavailable one are answered, never stored", async () => {
	const { kv, writes } = stubKv();
	await isolated(kv, async () => {
		const partial = fakeDb({ complete: false });
		assertEquals((await FxService.rates()).rates.USD, 1.27);
		await FxService.rates();
		assertEquals(partial.reads, 2, "a table missing a quote is read again");

		const down = fakeDb({ answer: false });
		assertEquals((await FxService.rates()).provider, "unavailable");
		await FxService.rates();
		assertEquals(down.reads, 2, "a failed read is read again");
		assertEquals(writes.filter(isTableKey).length, 0, "neither reached KV");
	});
});

test("FX tiers — without KV: memory → database, one read per TTL", async () => {
	await isolated(null, async () => {
		const db = fakeDb();
		for (let i = 0; i < 30; i++) await FxService.rates();
		assertEquals(db.reads, 1);
	});
});
