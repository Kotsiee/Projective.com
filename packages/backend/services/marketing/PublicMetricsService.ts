import {
	PUBLIC_METRICS_TTL_MS,
	type PublicMetrics,
	type PublicMetricsAggregate,
	PublicMetricsAggregateSchema,
	PublicMetricsSchema,
	type PublicProtectedTotal,
} from "@projective/types/marketing";
import { ANONYMOUS_TENANT, ArcCache, cacheKey, type CacheTenant } from "../../core/cache.ts";
import { getServiceClient, isFinanceBackendLive } from "../../core/supabase.ts";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { FxService } from "../finance/FxService.ts";
import { PUBLIC_METRICS_FIXTURE } from "./public-metrics-fixtures.ts";
import { assertFixtureRoad } from "../../core/fixture-road.ts";
import {
	aggregateWarnings,
	type ConvertedPart,
	foldPublicMetrics,
	type MoneyPart,
	planProtectedTotal,
	sumConvertedParts,
	withholdCountedMoney,
} from "./public-metrics-model.ts";
import { stripeSettings } from "../../core/stripe.ts";

/**
 * PublicMetricsService — the public site's live platform figures (Decision #277): money protected
 * in escrow, stages delivered, the median time from funding to approval and the platform fee, for
 * `/about` and the landing page's live numbers.
 *
 * ## Where the figures come from
 *
 * One SECURITY DEFINER aggregate, `finance.public_metrics()` (00001265), called with the service
 * role — the only role granted it. It returns aggregates only and applies the publication threshold
 * itself, each figure gated by its OWN count (`public_metrics_min_n`); the per-currency parts of the
 * protected total are gated by the total's count and reach only this service, never the public. The
 * fold here holds every figure to the same threshold again. No row of any table is read here.
 * With `FINANCE_BACKEND_LIVE` off the same fold runs over {@link PUBLIC_METRICS_FIXTURE}, an
 * aggregate frozen from the seeded database.
 *
 * ## Real money only (Y4)
 *
 * The figures count real money only (Decision #733, ruling #303 (c)). Escrow funded from a wallet
 * cannot be traced back to a test-mode or seeded top-up, so the guarantee is the environment's, and
 * this service enforces it: the counted figures — value protected, stages delivered, the median —
 * are published only from the live database on a server holding a LIVE Stripe key. On a test key,
 * with no key, or on the fixture road every counted figure is withheld and the platform fee (a
 * rate, not money anybody moved) is published alone. `deploy:check` holds the production target
 * to live keys, a live key cannot boot outside production (`assertStripeKeyAllowed`), and hosted
 * targets never load the seeds (#512 (h)).
 *
 * ## Currencies
 *
 * Escrow is stored in the currency each stage was priced in. One currency → the exact total, never
 * converted (`converted: false`). Several → each converted into the platform base (the
 * `base_currency` param) at the newest reference rate in `finance.fx_rates`, through
 * {@link FxService} — the product's read-time display rule (finance-model.md §11) — and summed,
 * marked `converted: true` so a surface that may print only an unconverted total can hide it
 * (Decision #277 flag (c)); if any currency cannot be converted the total is withheld rather than
 * understated. The published total is then COARSENED — floored to two
 * significant figures of whole units (`coarsenPublishedTotal`) — so comparing two hourly reads never
 * gives one escrow's exact amount.
 *
 * ## Caching
 *
 * One hour, through an {@link ArcCache} of its own, keyed to the ANONYMOUS tenant: the answer is
 * the same for every visitor, so there is no per-caller scope to leak. Concurrent misses share one
 * read (single flight). A failure is never cached for the hour; it is held for
 * {@link PUBLIC_METRICS_FAILURE_HOLD_MS} so a failing database is not re-scanned on every request.
 */

/** How long a failed read is answered from memory before the aggregate is tried again (30 s). */
export const PUBLIC_METRICS_FAILURE_HOLD_MS = 30_000;

// #region Dependencies
/** What the service reaches for — injectable so the rules are tested without a database. */
export interface PublicMetricsDeps {
	/** Whether to read the database (`isFinanceBackendLive`). */
	live(): boolean;
	/**
	 * Whether this server's money is real: it holds a LIVE Stripe secret key (Decision #733, Y4).
	 * False on a test key or none, so development and staging publish no counted figure.
	 */
	realMoney(): boolean;
	/** Call `finance.public_metrics()`; resolves to the RPC's `data`, rejects on any error. */
	readAggregate(): Promise<unknown>;
	/** The fixture aggregate for the gate-off path. */
	fixture(): PublicMetricsAggregate;
	/** Convert minor amounts into one currency (`FxService.convertMany`). */
	convert(parts: readonly MoneyPart[], target: string): Promise<ConvertedPart[]>;
	now(): Date;
	/** Where a fallback or a failure is reported. */
	warn(message: string): void;
	/** The cache the answer is held in. */
	cache: ArcCache<unknown>;
}

/** The tenant every public-metrics key is scoped to: the anonymous one (the answer is public). */
export const PUBLIC_METRICS_TENANT: CacheTenant = ANONYMOUS_TENANT;

/** The cache namespace. */
const NAMESPACE = "marketing.public-metrics";

async function readLiveAggregate(): Promise<unknown> {
	const { data, error } = await getServiceClient().schema("finance").rpc("public_metrics");
	if (error) {
		throw new Error(`finance.public_metrics failed — ${error.code ?? ""} ${error.message}`);
	}
	return data;
}

const DEFAULT_DEPS: PublicMetricsDeps = {
	live: isFinanceBackendLive,
	realMoney: () => stripeSettings()?.mode === "live",
	readAggregate: readLiveAggregate,
	// Production never publishes the seed's figures: off, the read refuses and the band is hidden (LD4).
	fixture: () => (assertFixtureRoad("marketing"), PUBLIC_METRICS_FIXTURE),
	convert: (parts, target) => FxService.convertMany(parts, target),
	now: () => new Date(),
	warn: (message) => console.warn(`[public-metrics] ${message}`),
	cache: new ArcCache<unknown>({ maxEntries: 4, ttlMs: PUBLIC_METRICS_TTL_MS }),
};
// #endregion

// #region Service
/** The service surface: one read, and an eviction for tests and an operator refresh hook. */
export interface PublicMetricsReader {
	/** The current public figures; cached for an hour. */
	get(): Promise<ServiceResult<PublicMetrics>>;
	/** Drop the cached answer so the next `get()` reads the aggregate again. */
	invalidate(): void;
}

/** Resolve the protected total for an aggregate (exact, converted, or withheld), marked by which. */
async function protectedTotal(
	aggregate: PublicMetricsAggregate,
	deps: PublicMetricsDeps,
): Promise<PublicProtectedTotal | null> {
	const plan = planProtectedTotal(aggregate);
	if (plan.kind === "hidden") {
		if (plan.malformed?.length) {
			deps.warn(
				`finance.escrows holds currency codes that are not ISO-4217 (${
					plan.malformed.map((c) => JSON.stringify(c)).join(", ")
				}); the value-protected total is withheld`,
			);
		}
		return null;
	}
	if (plan.kind === "single") return { ...plan.total, converted: false };
	const converted = await deps.convert(plan.parts, plan.target);
	const total = sumConvertedParts(plan.target, converted);
	if (total === null) {
		const missing = converted
			.filter((part) => !part.converted && part.origin.currency.toUpperCase() !== plan.target)
			.map((part) => part.origin.currency)
			.join(", ");
		deps.warn(
			`no reference rate into ${plan.target} for ${missing || "a currency"}; ` +
				"the value-protected total is withheld",
		);
		return null;
	}
	return { ...total, converted: true };
}

/** Build a {@link PublicMetricsReader} over `deps` (the default instance is {@link PublicMetricsService}). */
export function createPublicMetricsService(
	overrides: Partial<PublicMetricsDeps> = {},
): PublicMetricsReader {
	const deps: PublicMetricsDeps = { ...DEFAULT_DEPS, ...overrides };

	const keyFor = (source: "live" | "fixture") =>
		cacheKey(PUBLIC_METRICS_TENANT, NAMESPACE, { source });

	/** The read in progress per key: concurrent callers on a miss share it (single flight). */
	const inFlight = new Map<string, Promise<ServiceResult<PublicMetrics>>>();
	/** The last failure per key and when it may be retried (a short back-off, never the TTL). */
	const heldFailure = new Map<string, { result: ServiceResult<PublicMetrics>; until: number }>();

	/** One full read: aggregate → validate → protected total → fold. Caches a success only. */
	async function compute(key: string, live: boolean): Promise<ServiceResult<PublicMetrics>> {
		let raw: unknown;
		if (live) {
			try {
				raw = await deps.readAggregate();
			} catch (error) {
				deps.warn(error instanceof Error ? error.message : String(error));
				return fail(503, { message: "Live figures are unavailable right now." });
			}
		} else {
			raw = deps.fixture();
		}

		const parsed = PublicMetricsAggregateSchema.safeParse(raw);
		if (!parsed.success) {
			deps.warn(
				`finance.public_metrics answered an unexpected shape: ${
					parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"} ${i.message}`).join("; ")
				}`,
			);
			return fail(502, { message: "Live figures are unavailable right now." });
		}
		// Counted money is published only from the live database on a live key (Decision #733, Y4):
		// the fixture is the seed's money, and a test key's database holds test-mode money.
		const counted = live && deps.realMoney();
		const aggregate = counted ? parsed.data : withholdCountedMoney(parsed.data);
		if (live) {
			for (const warning of aggregateWarnings(aggregate)) deps.warn(warning);
			if (!counted) {
				deps.warn(
					"this server holds no live Stripe key, so the counted figures (value protected, stages " +
						"delivered, the funding-to-approval median) are withheld; only the platform fee is published",
				);
			}
		}

		const total = await protectedTotal(aggregate, deps);
		const fold = foldPublicMetrics(aggregate, total, deps.now());
		const folded = PublicMetricsSchema.safeParse(counted ? fold : { ...fold, testMoney: true });
		if (!folded.success) {
			deps.warn(`the folded figures failed their schema: ${folded.error.message}`);
			return fail(500, { message: "Live figures are unavailable right now." });
		}
		deps.cache.set(key, folded.data);
		return ok(folded.data);
	}

	return {
		get(): Promise<ServiceResult<PublicMetrics>> {
			const live = deps.live();
			const key = keyFor(live ? "live" : "fixture");
			const hit = deps.cache.get(key) as PublicMetrics | undefined;
			if (hit) return Promise.resolve(ok(hit));

			const held = heldFailure.get(key);
			if (held && deps.now().getTime() < held.until) return Promise.resolve(held.result);
			heldFailure.delete(key);

			const pending = inFlight.get(key);
			if (pending) return pending;

			const read = compute(key, live)
				.catch((error): ServiceResult<PublicMetrics> => {
					deps.warn(error instanceof Error ? error.message : String(error));
					return fail(503, { message: "Live figures are unavailable right now." });
				})
				.then((result) => {
					if (!result.ok) {
						heldFailure.set(key, {
							result,
							until: deps.now().getTime() + PUBLIC_METRICS_FAILURE_HOLD_MS,
						});
					}
					return result;
				})
				.finally(() => inFlight.delete(key));
			inFlight.set(key, read);
			return read;
		},
		invalidate(): void {
			deps.cache.clear();
			heldFailure.clear();
		},
	};
}

/**
 * The public figures, cached for an hour — `PublicMetricsService.get()`.
 *
 * @example
 * ```ts
 * const result = await PublicMetricsService.get();
 * if (result.ok) render(result.data.totalValueProtected); // null → hide the tile
 * ```
 */
export const PublicMetricsService: PublicMetricsReader = createPublicMetricsService();
// #endregion
