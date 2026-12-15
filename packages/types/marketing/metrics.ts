import { z } from "zod";

/**
 * The public site's live platform metrics (Decision #277) — the figures `/about` and the landing
 * page's "live numbers" section print, served by `PublicMetricsService` and `GET /api/public/metrics`.
 *
 * Every figure is a real server-side aggregate over the whole platform, never row-level data, and
 * never padded: a figure whose underlying count is below the platform's threshold
 * (`security.platform_params.public_metrics_min_n`, {@link PUBLIC_METRICS_DEFAULT_MIN_N} when the
 * row is absent) is `null`, and a surface hides its tile.
 */

// #region Constants
/**
 * The threshold the service applies when `public_metrics_min_n` is missing or malformed. Mirrored by
 * the literal fallback in `finance.public_metrics()` (00001265) — the two must agree.
 */
export const PUBLIC_METRICS_DEFAULT_MIN_N = 10;

/** How long a computed answer is served from memory before the aggregate is read again (1 hour). */
export const PUBLIC_METRICS_TTL_MS = 60 * 60 * 1000;

/**
 * The escrow statuses whose principal counts as "value protected": money placed in escrow that has
 * not been handed back. `held` is locked, `reserved` is a later stage prepaid (Decision
 * #430), `disputed` is locked under a dispute, and `released` reached its payee. `refunded` is excluded
 * — refunded money can be escrowed again, and counting both would count it twice. Mirrored by
 * `finance.public_metrics()`.
 */
export const PROTECTED_ESCROW_STATUSES = ["held", "reserved", "disputed", "released"] as const;

/**
 * The stage statuses that count as "delivered" — with money evidence (at least one escrow released to
 * a payee) and never in a personal project. Mirrored by `finance.public_metrics()`.
 */
export const DELIVERED_STAGE_STATUSES = ["approved", "paid"] as const;
// #endregion

// #region Published fees
/** One commission bracket as `public_metrics()` emits it: `[upper bound in minor units or null, rate in bp]`. */
export const PublicFeeTierSchema = z.tuple([
	z.number().int().positive().nullable(),
	z.number().int().min(0).max(10_000),
]);

/**
 * What Projective charges, as published, in the platform's base currency: the seller's stage commission
 * per client in marginal brackets with its minimum, and the client's service fee with its cap per stage
 * (`finance-model.md` §1). A public page prints and works out every fee from this one object.
 */
export const PublicFeesSchema = z.object({
	currency: z.string().regex(/^[A-Z]{3}$/),
	tiers: z.array(PublicFeeTierSchema).min(1).max(10),
	minFeeMinor: z.number().int().nonnegative(),
	clientFeeBp: z.number().int().min(0).max(10_000),
	clientFeeCapMinor: z.number().int().nonnegative().nullable(),
});
export type PublicFees = z.infer<typeof PublicFeesSchema>;
// #endregion

// #region Public payload
/** A money total in one currency, in that currency's minor units. */
export const PublicMoneyTotalSchema = z.object({
	amountMinor: z.number().int().nonnegative(),
	/** ISO-4217, upper case. */
	currency: z.string().regex(/^[A-Z]{3}$/),
});
export type PublicMoneyTotal = z.infer<typeof PublicMoneyTotalSchema>;

/**
 * The published protected total: a {@link PublicMoneyTotalSchema} and whether it was CONVERTED.
 * `converted` is `false` when every protected escrow is in the total's own currency (the exact sum,
 * coarsened), and `true` when escrows in several currencies were converted into the platform base at
 * the newest reference rate and summed (Decision #277 (C), flag (c)) — a figure resting on rates, so
 * a surface that may only print an unconverted total (the landing's "Money protected so far",
 * `flows/LANDING.md` §4.7 Y1) hides it.
 */
export const PublicProtectedTotalSchema = PublicMoneyTotalSchema.extend({
	converted: z.boolean(),
});
export type PublicProtectedTotal = z.infer<typeof PublicProtectedTotalSchema>;

/**
 * What `PublicMetricsService.get()` answers and `GET /api/public/metrics` returns (inside the flat
 * `{ ok, … }` envelope every thin route uses). `null` means "below the threshold — hide the tile".
 */
export const PublicMetricsSchema = z.object({
	/** When the aggregate was computed (ISO 8601, UTC). */
	asOf: z.iso.datetime({ offset: true }),
	/** The threshold every nullable figure below was held to. */
	minN: z.number().int().positive(),
	/** Both sides' published fees. Always present. */
	fees: PublicFeesSchema,
	/**
	 * Escrowed principal (held + released, all time), in one currency, floored to two significant
	 * figures of whole units before it is published (Decision #277 (C)) — never exact to the minor unit.
	 * `converted` says whether it was summed across currencies at reference rates.
	 */
	totalValueProtected: PublicProtectedTotalSchema.nullable(),
	/** Stages approved and paid out (an escrow released to a payee; never personal), all time. */
	stagesDelivered: z.number().int().nonnegative().nullable(),
	/** Median hours from a delivered stage's first funding to its last release. */
	medianFundingToApprovalHours: z.number().nonnegative().nullable(),
	/**
	 * Set when this server counts no money at all (Decision #733, Y4): it holds no live Stripe key, so
	 * every counted figure above is `null` whatever its count, and only the fee is published. Absent on
	 * the live platform, where a `null` figure means only that it is below `minN`.
	 */
	testMoney: z.literal(true).optional(),
});
export type PublicMetrics = z.infer<typeof PublicMetricsSchema>;
// #endregion

// #region Database aggregate
/** One currency's share of the protected total, as `finance.public_metrics()` emits it. */
export const PublicMetricsCurrencyRowSchema = z.object({
	currency: z.string().min(1),
	amount_minor: z.number().int().nonnegative(),
});
export type PublicMetricsCurrencyRow = z.infer<typeof PublicMetricsCurrencyRowSchema>;

/**
 * The jsonb `finance.public_metrics()` returns (00001265). The database applies the threshold
 * itself, each figure by its OWN count, so a count below `min_n` arrives as `null` together with the
 * figure it would have produced. `protected_by_currency` is gated by the total's count only: its
 * parts reach the service role alone, never the public payload. `min_n_configured`
 * is `false` when the param row was missing or malformed and the literal default was used.
 * `platform_fee_bp` and `base_currency` are `null` when their param rows are missing or malformed.
 */
export const PublicMetricsAggregateSchema = z.object({
	as_of: z.string().min(1),
	min_n: z.number().int().positive(),
	min_n_configured: z.boolean(),
	platform_fee_bp: z.number().int().min(0).max(10_000).nullable(),
	fees: z.object({
		currency: z.string().min(1),
		tiers: z.array(PublicFeeTierSchema).nullable(),
		min_fee_minor: z.number().int().nonnegative().nullable(),
		client_fee_bp: z.number().int().min(0).max(10_000).nullable(),
		client_fee_cap_minor: z.number().int().nonnegative().nullable(),
	}).nullable(),
	base_currency: z.string().nullable(),
	protected_count: z.number().int().nonnegative().nullable(),
	protected_by_currency: z.array(PublicMetricsCurrencyRowSchema).nullable(),
	stages_delivered: z.number().int().nonnegative().nullable(),
	approval_count: z.number().int().nonnegative().nullable(),
	median_funding_to_approval_hours: z.number().nonnegative().nullable(),
});
export type PublicMetricsAggregate = z.infer<typeof PublicMetricsAggregateSchema>;
// #endregion
