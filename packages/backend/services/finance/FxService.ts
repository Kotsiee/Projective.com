import {
	type ConvertedAmount,
	convertMinorUnits,
	currencyExponent,
	DISPLAY_CURRENCIES,
	FX_RATE_MAX_AGE_HOURS,
	fxMarketAgeMs,
	type FxObservation,
	type FxQuote,
	type FxRateTable,
	type FxRecordAnswer,
	type FxRefreshResult,
	observedBefore,
	pairObservation,
	PLATFORM_BASE_CURRENCY,
	resolveRate,
	toDisplayCurrency,
} from "@projective/types/finance";
import { isBearerAuthorised } from "../../core/bearer.ts";
import { serverEnv } from "../../core/env.ts";
import { answerOf, Uncached } from "../../core/cache.ts";
import { bumpCacheVersion, cachedGlobal, cacheVersionTag } from "../../core/kv.ts";
import type { StoreKey } from "../../core/shared-store.ts";
import { getAnonClient, isSupabaseConfigured, useMocks } from "../../core/supabase.ts";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import {
	checkFxFeed,
	configuredFxFeed,
	type FxFeedAdapter,
	FxFeedError,
	type FxRecordCall,
	type FxRecordDoor,
	liveFxRecordDoor,
} from "./fx-feed.ts";

/**
 * FxService — the FAT currency-conversion engine. The **only** thing on the platform that turns one
 * currency into another, so there is exactly one rate table, one rounding rule, and one answer.
 *
 * ## What it is not
 *
 * It is not a settlement engine. Converting here is a **read-time projection**: it never writes, and
 * nothing it returns is authoritative for money that has already moved. A committed transaction or
 * escrow carries its own `(fx_rate, fx_base, fx_as_of)` snapshot, and a statement or invoice reprints
 * THAT — never a rate resolved today. Everything below exists so a viewer can read a figure in their
 * own currency, and for no other purpose.
 *
 * ## Caching
 *
 * A table is cached per base for {@link CACHE_TTL_MS} (15 minutes) through `cachedGlobal` (`kv.ts`),
 * in the order Decision #341, ruling E1 Q11 places it: **memory → the shared store →
 * `finance.fx_rates`**. A memory hit answers at once, so a request (the 30 s poller's included) costs
 * no store read; a store hit fills memory for the rest of the table's TTL, so another isolate's read
 * warms this one; a miss reads the database ONCE per base however many requests wait on it (ruling E1
 * Q10), answers, and writes the store without waiting. Without a store it is memory → database. The key carries the `fx` version
 * ({@link FX_VERSION}), which {@link FxService.invalidate} bumps after the feed records new rates, so
 * every isolate re-reads within a second; a write made outside the service (the seed, the SQL console)
 * is covered by the TTL alone.
 *
 * ## Failing
 *
 * No method here throws and no method returns "no answer". A failed read yields a table that knows
 * only its own base, and every pair against it is unresolvable — so, like any unresolvable pair, it
 * returns the **origin amount unchanged** with `converted: false`. That is the load-bearing choice:
 * the alternative — assuming a rate of 1, or relabelling an amount with a symbol it was not priced in
 * — turns a missing number into a WRONG one, which is the only FX failure a reader cannot detect. A
 * failed read is never cached, so the next request tries the database again.
 *
 * ## The source
 *
 * `finance.v_fx_rates_current`, each pair's newest `finance.fx_rates` row, read in one query per table
 * load (FA C20, Decision #588 flag (a)) as `anon`: the rates are public reference data (the view is
 * `security_invoker` and the table's policy is `USING (true)` for `anon` and `authenticated`), and SSR
 * converts a price for a signed-out visitor exactly as for a signed-in one. The migrations seed a
 * floor for every offerable currency, so a fresh database always has an answer; the daily feed's
 * observations land beside it and win by `as_of`.
 *
 * ## The feed
 *
 * {@link FxService.refreshRates} is the one writer besides the seed (Decision #337, ruling M5 (f);
 * Decision #471; FBP DB17; hourly since #577): the `finance-fx-hourly` job fetches the provider's
 * rates, checks them, and records them all through `finance.record_fx_rates`, or none. A refused or
 * failed feed leaves the last rates standing, so they age past {@link STALE_AFTER_MS} of market time
 * into the stale mark, the same window the conversion quote refuses them after.
 */

// #region Cache
/** How long a resolved rate table is considered current. */
const CACHE_TTL_MS = 15 * 60 * 1000;

/**
 * How old a table may be, in market time ({@link fxMarketAgeMs}: the weekend closure does not count,
 * Decision #577), before figures derived from it are disclosed as stale: the same
 * {@link FX_RATE_MAX_AGE_HOURS} after which `finance.quote_fx_conversion` refuses a rate.
 */
const STALE_AFTER_MS = FX_RATE_MAX_AGE_HOURS * 60 * 60 * 1000;

/** The key prefix for a cached table, namespaced so it cannot collide with another domain's. */
const KV_PREFIX = ["finance", "fx", "table"] as const;

/** The FX version scope (`["cache","v","fx"]`, Decision #339, ruling N2), bumped by every rate writer. */
const FX_VERSION = ["fx"] as const;

/** The cache key of `base`'s table: the prefix, the base and the `fx` version as it stands. */
async function tableKey(base: string): Promise<StoreKey> {
	return [...KV_PREFIX, base, await cacheVersionTag(FX_VERSION)];
}
// #endregion

// #region Table assembly
/**
 * One row as read from `finance.v_fx_rates_current`: `FxRateCurrent`'s columns (`@projective/types`),
 * unmapped, `rate` as PostgREST serialises a `numeric`.
 */
interface FxRow {
	base: string;
	quote: string;
	rate: number | string;
	as_of: string;
	provider: string;
}

/** Whether a table's newest observation is old enough to disclose. */
function isStale(asOf: string, now: number): boolean {
	const observed = Date.parse(asOf);
	return Number.isNaN(observed) ? true : fxMarketAgeMs(observed, now) > STALE_AFTER_MS;
}

/**
 * The table to answer with when the database could not be read: it knows only its own base, so every
 * pair against it is unresolvable and every amount stays in the currency it was priced in. Never
 * cached, and disclosed as stale.
 */
function unavailableTable(base: string, now: number): FxRateTable {
	return {
		base,
		rates: { [base]: 1 },
		asOf: new Date(now).toISOString(),
		provider: "unavailable",
		stale: true,
	};
}

/**
 * Re-quote a table from its own base into `target`, through one pivot.
 *
 * The rates are observed against the platform base. For any other base the whole table is re-quoted
 * once, here, rather than making every caller triangulate — one division per pair, done in a single
 * place, so a re-based table and a natively-based one round identically. A target the table does not
 * quote cannot be re-based honestly, so it gets the table that knows only itself.
 */
function rebase(table: FxRateTable, target: string, now: number): FxRateTable {
	if (target === table.base) return table;
	const pivot = table.rates[target];
	if (typeof pivot !== "number" || pivot <= 0) return unavailableTable(target, now);
	const rates: Record<string, number> = {};
	for (const [code, rate] of Object.entries(table.rates)) rates[code] = rate / pivot;
	rates[target] = 1;
	// A re-based quote reads two observed rates, its own and the pivot's, so it is as old as the older.
	const observed: Record<string, FxObservation> = {};
	for (const code of Object.keys(rates)) {
		if (code === target) continue;
		const seen = pairObservation(table, code, target);
		if (seen) observed[code] = seen;
	}
	return { ...table, base: target, rates, observed };
}

/** The quotes the live table reads: every display currency but the base (the feed's, DB17). */
const LIVE_QUOTES: readonly string[] = DISPLAY_CURRENCIES
	.map((entry) => entry.code)
	.filter((quote) => quote !== PLATFORM_BASE_CURRENCY);

/**
 * Every live quote's newest `finance.fx_rates` row against the platform base, in ONE read of
 * `finance.v_fx_rates_current` (FA C20, Decision #588 flag (a): `DISTINCT ON (base, quote)`, newest
 * `as_of` first, `00003004`). The `base` filter reaches `idx_fx_rates_pair_asof` under the DISTINCT
 * ON, so each quote answers with its own newest row, whatever the others did. `null` when the read
 * failed; never a throw.
 */
async function readCurrentRows(): Promise<FxRow[] | null> {
	try {
		const { data, error } = await getAnonClient()
			.schema("finance")
			.from("v_fx_rates_current")
			.select("base,quote,rate,as_of,provider")
			.eq("base", PLATFORM_BASE_CURRENCY)
			.in("quote", [...LIVE_QUOTES]);
		if (error || !Array.isArray(data)) return null;
		return data as FxRow[];
	} catch {
		return null;
	}
}

/**
 * Read the newest observation of EACH quote against the PLATFORM base ({@link readCurrentRows}: one
 * query per table load, never one per quote, never a global newest-first window a quote refreshed
 * less often could fall out of).
 *
 * Read as `anon`: the rates are public reference data, and SSR reads them for signed-out visitors
 * too. `complete` is false when a live quote is missing from the answer: that table is used but never
 * cached, so the next miss reads again. `null` — never a throw — when the read failed or no quote
 * answered.
 */
async function readLiveTable(
	now: number,
): Promise<{ table: FxRateTable; complete: boolean } | null> {
	const base = PLATFORM_BASE_CURRENCY;
	const rows = await readCurrentRows();
	if (!rows) return null;

	const rates: Record<string, number> = { [base]: 1 };
	const observed: Record<string, FxObservation> = {};
	let newest: FxObservation | null = null;
	for (const row of rows) {
		const quote = String(row.quote ?? "").toUpperCase();
		const rate = typeof row.rate === "number" ? row.rate : Number.parseFloat(String(row.rate));
		if (!quote || quote === base || !Number.isFinite(rate) || rate <= 0) continue;
		rates[quote] = rate;
		const seen: FxObservation = {
			asOf: row.as_of,
			provider: row.provider || "unknown",
			stale: isStale(row.as_of, now),
		};
		observed[quote] = seen;
		if (newest === null || observedBefore(newest.asOf, seen.asOf)) newest = seen;
	}
	if (newest === null) return null;

	return {
		table: {
			base,
			rates,
			asOf: newest.asOf,
			provider: newest.provider,
			stale: newest.stale,
			observed,
		},
		complete: LIVE_QUOTES.every((quote) => Object.hasOwn(observed, quote)),
	};
}

/** A live read: the table as read, and whether every quote answered. */
type LiveTable = { table: FxRateTable; complete: boolean };

/** The database read, or `null` where no database is configured. */
function readFromDatabase(now: number): Promise<LiveTable | null> {
	return isSupabaseConfigured() ? readLiveTable(now) : Promise.resolve(null);
}

/** Where a table is read from — the database, or a test's fake ({@link setFxSourceForTesting}). */
let readSource: (now: number) => Promise<LiveTable | null> = readFromDatabase;

/**
 * The miss path for `base`: read the database, re-base the table, and answer. A table that is to be
 * answered but never stored — the unavailable one, or one missing a live quote — is thrown as
 * {@link Uncached}, so it reaches only this read's waiting callers and the next miss reads again.
 */
async function loadTable(base: string): Promise<FxRateTable> {
	const now = Date.now();
	const live = await readSource(now);
	if (!live) throw new Uncached(unavailableTable(base, now));
	const table = rebase(live.table, base, now);
	if (!live.complete) throw new Uncached(table);
	return table;
}

/**
 * The observation a converted figure states (FA C6): the pair's own ({@link pairObservation}, the
 * older of the quotes it reads), else the table's for the identity.
 */
function observationOf(table: FxRateTable, from: string, to: string): FxObservation {
	return pairObservation(table, from, to) ??
		{ asOf: table.asOf, provider: table.provider, stale: table.stale };
}
// #endregion

// #region The daily feed
/** What one run of the feed reads and writes through; each defaults to the live one. */
export interface FxRefreshDeps {
	/** The provider. Omitted: {@link configuredFxFeed}; `null`: none is configured. */
	feed?: FxFeedAdapter | null;
	/** Where the feed is recorded. Omitted: `finance.record_fx_rates` as the service role. */
	record?: FxRecordDoor;
	/** The clock an `as_of` is judged against. */
	now?: () => number;
}

/**
 * The call a run makes of the door — the feed if it passed, or the refusal found first — and the
 * currencies that refusal names.
 */
async function feedCall(
	feed: FxFeedAdapter | null,
	now: number,
): Promise<{ call: FxRecordCall; named: string[] }> {
	if (!feed) {
		return {
			call: { provider: "none", asOf: null, rates: null, failure: "feed_not_configured" },
			named: [],
		};
	}
	try {
		const snapshot = await feed.fetchLatest();
		const check = checkFxFeed(snapshot, now);
		return {
			call: {
				provider: snapshot.provider,
				asOf: Number.isNaN(Date.parse(snapshot.asOf)) ? null : snapshot.asOf,
				rates: snapshot.rates,
				failure: check.ok ? null : check.reason,
			},
			named: check.ok ? [] : check.currencies,
		};
	} catch (error) {
		const failure = error instanceof FxFeedError ? error.code : "fetch_failed";
		console.error(
			"[fx-feed:fetch]",
			failure,
			error instanceof Error ? error.message : String(error),
		);
		return { call: { provider: feed.provider, asOf: null, rates: null, failure }, named: [] };
	}
}

/** The run's outcome from the door's answer; a refusal names the door's currencies, else the check's. */
function refreshResult(answer: FxRecordAnswer, named: readonly string[]): FxRefreshResult {
	if (answer.refused) {
		return {
			recorded: 0,
			provider: answer.provider,
			asOf: answer.as_of,
			outcome: "refused",
			reason: answer.refused,
			currencies: answer.currencies?.length ? answer.currencies : [...named],
		};
	}
	return {
		recorded: answer.recorded,
		provider: answer.provider,
		asOf: answer.as_of,
		outcome: answer.recorded > 0 ? "recorded" : "replay",
		reason: null,
		currencies: [],
	};
}
// #endregion

export class FxService {
	/**
	 * The current rate table for `base` (defaults to the platform base), cached for 15 minutes in
	 * memory and the shared store (see "Caching" above).
	 *
	 * Total: a read that fails yields a table that converts nothing rather than an error, so a caller
	 * never has to branch on "did FX work" — only on whether an individual pair resolved. That table is
	 * not cached, nor is one missing a quote: a database that comes back is read on the very next
	 * request.
	 */
	static async rates(base: string = PLATFORM_BASE_CURRENCY): Promise<FxRateTable> {
		const code = (base || PLATFORM_BASE_CURRENCY).toUpperCase();
		try {
			return await answerOf(
				cachedGlobal(await tableKey(code), CACHE_TTL_MS, () => loadTable(code)),
			);
		} catch {
			return unavailableTable(code, Date.now());
		}
	}

	/**
	 * The multiplier from `from` into `to`, with the observation instant it was quoted at.
	 *
	 * `null` when the pair cannot be resolved from the table. Callers must treat that as "leave the
	 * amount alone" — see the class doc on why an assumed rate is worse than no rate.
	 */
	static async quote(from: string, to: string): Promise<FxQuote | null> {
		const src = (from || "").toUpperCase();
		const dst = (to || "").toUpperCase();
		if (!src || !dst) return null;

		const table = await FxService.rates(PLATFORM_BASE_CURRENCY);
		const rate = resolveRate(table, src, dst);
		if (rate === null) return null;

		return { base: src, quote: dst, rate, ...observationOf(table, src, dst) };
	}

	/**
	 * Convert `amountMinor` from `originCurrency` into `targetCurrency`, returning both the converted
	 * value and the exact FX snapshot instant (`asOf`) it was computed at — the two facts a surface
	 * needs to render an honest cross-currency figure, and the two an invoice needs to reproduce one.
	 *
	 * Exponent-aware (¥1000 and £10.00 are both "1000 minor units" and must not be conflated) and
	 * rounded exactly once, at the end, so a long ledger cannot accumulate a rounding drift.
	 */
	static async convertAmount(
		amountMinor: number,
		originCurrency: string,
		targetCurrency: string,
	): Promise<ConvertedAmount> {
		const origin = {
			minor: Math.trunc(amountMinor),
			currency: (originCurrency || PLATFORM_BASE_CURRENCY).toUpperCase(),
		};
		const target = (targetCurrency || origin.currency).toUpperCase();

		const table = await FxService.rates(PLATFORM_BASE_CURRENCY);
		const identity = origin.currency === target;
		const rate = identity ? 1 : resolveRate(table, origin.currency, target);

		// Unresolvable pair → hand back the origin untouched. Never a fabricated rate, never a
		// relabelled amount.
		if (rate === null) {
			return {
				minor: origin.minor,
				currency: origin.currency,
				origin,
				rate: 1,
				asOf: table.asOf,
				provider: table.provider,
				converted: false,
				stale: table.stale,
			};
		}

		const minor = identity ? origin.minor : convertMinorUnits(
			origin.minor,
			rate,
			currencyExponent(origin.currency),
			currencyExponent(target),
		);

		return {
			minor,
			currency: target,
			origin,
			rate,
			...observationOf(table, origin.currency, target),
			converted: !identity,
		};
	}

	/**
	 * Convert many amounts sharing one target in a single pass. Resolves the table ONCE, so a page
	 * rendering forty figures does forty multiplications rather than forty cache reads.
	 */
	static async convertMany(
		amounts: ReadonlyArray<{ minor: number; currency: string }>,
		targetCurrency: string,
	): Promise<ConvertedAmount[]> {
		if (amounts.length === 0) return [];
		// Warm the shared table before the loop; each `convertAmount` below then hits the cache.
		await FxService.rates(PLATFORM_BASE_CURRENCY);
		const out: ConvertedAmount[] = [];
		for (const amount of amounts) {
			out.push(await FxService.convertAmount(amount.minor, amount.currency, targetCurrency));
		}
		return out;
	}

	/**
	 * Narrow an arbitrary code to a currency this engine can actually price. Re-exported from the
	 * SSOT so a caller reaching for the service does not have to know which module owns the list.
	 */
	static supportedCurrency(code: string | null | undefined): string {
		return toDisplayCurrency(code);
	}

	/**
	 * Whether a scheduler's `Authorization: Bearer …` header carries `FINANCE_CRON_SECRET` (≥ 32
	 * characters; unset or short authorises nothing), compared in constant time.
	 */
	static isCronAuthorised(authorization: string | null): boolean {
		return isBearerAuthorised(authorization, serverEnv().financeCronSecret);
	}

	/**
	 * One run of the daily feed: fetch the provider's rates, check them ({@link checkFxFeed}), then
	 * record them through `finance.record_fx_rates`, all twelve or none. The door applies the checks
	 * again and is the authority; a refusal found here is passed to it, so it logs the `finance.fx`
	 * error and records nothing. A run with no configured feed records nothing and is logged the same
	 * way (`feed_not_configured`). New rates drop the cached tables, so the next read sees them.
	 *
	 * 200 whenever the door answered, with what it did (`recorded`, `replay` or `refused`); 503 when the
	 * database cannot be written in this environment or the door could not be reached.
	 */
	static async refreshRates(deps: FxRefreshDeps = {}): Promise<ServiceResult<FxRefreshResult>> {
		if (!deps.record && (useMocks() || !isSupabaseConfigured())) {
			return fail(503, { message: "Exchange rates can't be recorded in this environment." });
		}
		const record = deps.record ?? liveFxRecordDoor;
		const feed = deps.feed === undefined ? configuredFxFeed() : deps.feed;
		const { call, named } = await feedCall(feed, (deps.now ?? Date.now)());
		let answer: FxRecordAnswer;
		try {
			answer = await record(call);
		} catch (error) {
			console.error("[fx-feed:record]", error instanceof Error ? error.message : String(error));
			return fail(503, { message: "The exchange rates could not be recorded. Try again later." });
		}
		if (answer.recorded > 0) await FxService.invalidate();
		return ok(refreshResult(answer, named));
	}

	/**
	 * Retire every cached table on every isolate: bump the `fx` version ({@link FX_VERSION}), which
	 * every table key carries, so this isolate's next read misses at once and every other isolate's
	 * within a second. Called by each rate writer after its write commits — today
	 * {@link FxService.refreshRates}, the one writer besides the seed. The retired entries age out
	 * under their own TTL. Never rejects.
	 */
	static async invalidate(): Promise<void> {
		await bumpCacheVersion(FX_VERSION);
	}
}

// #region Testing
/**
 * Swap the database read for a test's fake (`null` restores it). The caches are `kv.ts`'s: reset them
 * with `setSharedStoreForTesting`. Tests only.
 */
export function setFxSourceForTesting(
	read: ((now: number) => Promise<LiveTable | null>) | null,
): void {
	readSource = read ?? readFromDatabase;
}
// #endregion
