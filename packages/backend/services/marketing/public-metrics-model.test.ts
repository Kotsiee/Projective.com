import { assertEquals } from "@std/assert";
import {
	PUBLIC_METRICS_DEFAULT_MIN_N,
	type PublicFees,
	type PublicMetricsAggregate,
	PublicMetricsAggregateSchema,
	PublicMetricsSchema,
} from "@projective/types/marketing";
import {
	aggregateWarnings,
	coarsenPublishedTotal,
	feesOf,
	foldPublicMetrics,
	meetsThreshold,
	normaliseAsOf,
	planProtectedTotal,
	publishedFees,
	roundHours,
	sumConvertedParts,
	thresholdOf,
	totalCurrencyOf,
	withholdCountedMoney,
} from "./public-metrics-model.ts";
import { PUBLIC_METRICS_FIXTURE } from "./public-metrics-fixtures.ts";
import { test } from "@projective/testing";

/** An aggregate where every figure clears a threshold of 10. */
function rich(overrides: Partial<PublicMetricsAggregate> = {}): PublicMetricsAggregate {
	return {
		as_of: "2026-10-17T12:00:00.5+00:00",
		min_n: 10,
		min_n_configured: true,
		platform_fee_bp: 1200,
		fees: {
			currency: "GBP",
			tiers: [[100_000, 1200], [400_000, 1000], [null, 800]],
			min_fee_minor: 100,
			client_fee_bp: 350,
			client_fee_cap_minor: 5_000,
		},
		base_currency: "GBP",
		protected_count: 40,
		protected_by_currency: [{ currency: "GBP", amount_minor: 1_234_567 }],
		stages_delivered: 25,
		approval_count: 12,
		median_funding_to_approval_hours: 51.26,
		...overrides,
	};
}

const NOW = new Date("2026-10-17T13:00:00Z");

/** The schedule the seeded param rows publish in pounds. */
const GBP_FEES: PublicFees = {
	currency: "GBP",
	tiers: [[100_000, 1200], [400_000, 1000], [null, 800]],
	minFeeMinor: 100,
	clientFeeBp: 350,
	clientFeeCapMinor: 5_000,
};

// #region Threshold
test("meetsThreshold: a count at or above the threshold passes; below, null or NaN does not", () => {
	assertEquals(meetsThreshold(10, 10), true);
	assertEquals(meetsThreshold(11, 10), true);
	assertEquals(meetsThreshold(9, 10), false);
	assertEquals(meetsThreshold(null, 10), false);
	assertEquals(meetsThreshold(undefined, 10), false);
	assertEquals(meetsThreshold(Number.NaN, 1), false);
});

test("thresholdOf: the aggregate's own threshold, else the default", () => {
	assertEquals(thresholdOf({ min_n: 25 }), 25);
	assertEquals(thresholdOf({ min_n: 0 }), PUBLIC_METRICS_DEFAULT_MIN_N);
	assertEquals(thresholdOf({ min_n: 2.5 }), PUBLIC_METRICS_DEFAULT_MIN_N);
});
// #endregion

// #region Value protected
test("planProtectedTotal: one currency is the exact, unconverted total", () => {
	assertEquals(planProtectedTotal(rich()), {
		kind: "single",
		total: { amountMinor: 1_234_567, currency: "GBP" },
	});
});

test("planProtectedTotal: below the threshold, or nothing to sum, is hidden", () => {
	assertEquals(planProtectedTotal(rich({ protected_count: 9 })), { kind: "hidden" });
	assertEquals(planProtectedTotal(rich({ protected_count: null })), { kind: "hidden" });
	assertEquals(planProtectedTotal(rich({ protected_by_currency: [] })), { kind: "hidden" });
	assertEquals(planProtectedTotal(rich({ protected_by_currency: null })), { kind: "hidden" });
});

test("planProtectedTotal: several currencies convert into the base, case-folded and merged", () => {
	const plan = planProtectedTotal(rich({
		base_currency: "eur",
		protected_by_currency: [
			{ currency: "usd", amount_minor: 100 },
			{ currency: "GBP", amount_minor: 50 },
			{ currency: "USD", amount_minor: 25 },
		],
	}));
	assertEquals(plan, {
		kind: "convert",
		target: "EUR",
		parts: [{ currency: "GBP", minor: 50 }, { currency: "USD", minor: 125 }],
	});
});

test("planProtectedTotal: a row with a malformed currency withholds the total, never drops the row", () => {
	const plan = planProtectedTotal(rich({
		protected_by_currency: [
			{ currency: "GBP", amount_minor: 50 },
			{ currency: "US$", amount_minor: 999 },
		],
	}));
	assertEquals(plan, { kind: "hidden", malformed: ["US$"] });
});

test("totalCurrencyOf: the base_currency param, else the platform base", () => {
	assertEquals(totalCurrencyOf({ base_currency: "usd" }), "USD");
	assertEquals(totalCurrencyOf({ base_currency: null }), "GBP");
	assertEquals(totalCurrencyOf({ base_currency: "pounds" }), "GBP");
});

test("sumConvertedParts: sums only when every part reached the target", () => {
	const converted = [
		{ minor: 50, currency: "GBP", converted: false, origin: { currency: "GBP" } },
		{ minor: 98, currency: "GBP", converted: true, origin: { currency: "USD" } },
	];
	assertEquals(sumConvertedParts("GBP", converted), { amountMinor: 148, currency: "GBP" });
	// A currency with no rate comes back unconverted, in its own currency: the total is withheld.
	assertEquals(
		sumConvertedParts("GBP", [
			...converted,
			{ minor: 7, currency: "XAF", converted: false, origin: { currency: "XAF" } },
		]),
		null,
	);
	assertEquals(sumConvertedParts("GBP", []), null);
});

test("coarsenPublishedTotal: whole units floored to two significant figures, back in minor units", () => {
	assertEquals(coarsenPublishedTotal({ amountMinor: 15_100_000, currency: "USD" }), {
		amountMinor: 15_000_000,
		currency: "USD",
	});
	assertEquals(coarsenPublishedTotal({ amountMinor: 1_234_567, currency: "GBP" }), {
		amountMinor: 1_200_000,
		currency: "GBP",
	});
	// Floored, never rounded up: £9,999.99 → £9,900.
	assertEquals(
		coarsenPublishedTotal({ amountMinor: 999_999, currency: "GBP" })?.amountMinor,
		990_000,
	);
	// An exact power of ten keeps its value.
	assertEquals(
		coarsenPublishedTotal({ amountMinor: 100_000, currency: "GBP" })?.amountMinor,
		100_000,
	);
	// A zero-exponent currency is coarsened in its own whole units.
	assertEquals(coarsenPublishedTotal({ amountMinor: 98_765, currency: "JPY" }), {
		amountMinor: 98_000,
		currency: "JPY",
	});
	assertEquals(coarsenPublishedTotal({ amountMinor: 900, currency: "GBP" })?.amountMinor, 900);
	// Less than one whole unit is too small to publish.
	assertEquals(coarsenPublishedTotal({ amountMinor: 99, currency: "GBP" }), null);
});

test("coarsenPublishedTotal: one escrow moving between two reads is seen only in whole steps", () => {
	const before = coarsenPublishedTotal({ amountMinor: 15_100_000, currency: "USD" });
	const after = coarsenPublishedTotal({ amountMinor: 15_100_000 + 235_000, currency: "USD" });
	assertEquals(before, after);
});
// #endregion

// #region Fold
test("foldPublicMetrics: every figure that clears the threshold is published, median up to 0.1h", () => {
	const aggregate = rich();
	const out = foldPublicMetrics(aggregate, planTotal(aggregate), NOW);
	assertEquals(out, {
		asOf: "2026-10-17T12:00:00.500Z",
		minN: 10,
		fees: GBP_FEES,
		totalValueProtected: { amountMinor: 1_200_000, currency: "GBP", converted: false },
		stagesDelivered: 25,
		medianFundingToApprovalHours: 51.3,
	});
	assertEquals(PublicMetricsSchema.safeParse(out).success, true);
});

test("foldPublicMetrics: re-holds each figure to the threshold even if the database did not", () => {
	const aggregate = rich({ min_n: 30 });
	const out = foldPublicMetrics(
		aggregate,
		{ amountMinor: 5_000_000, currency: "GBP", converted: false },
		NOW,
	);
	assertEquals(out.totalValueProtected, {
		amountMinor: 5_000_000,
		currency: "GBP",
		converted: false,
	});
	assertEquals(out.stagesDelivered, null);
	assertEquals(out.medianFundingToApprovalHours, null);
	const thin = foldPublicMetrics(rich({ protected_count: 3 }), {
		amountMinor: 5_000_000,
		currency: "GBP",
		converted: false,
	}, NOW);
	assertEquals(thin.totalValueProtected, null);
});

test("foldPublicMetrics: a converted total keeps its marker through the coarsening", () => {
	const out = foldPublicMetrics(
		rich(),
		{ amountMinor: 1_234_567, currency: "GBP", converted: true },
		NOW,
	);
	assertEquals(out.totalValueProtected, {
		amountMinor: 1_200_000,
		currency: "GBP",
		converted: true,
	});
	assertEquals(PublicMetricsSchema.safeParse(out).success, true);
});

test("foldPublicMetrics: a missing schedule falls back to the fee constants; a bad timestamp to now", () => {
	const out = foldPublicMetrics(rich({ fees: null, as_of: "not a date" }), null, NOW);
	assertEquals(out.fees, GBP_FEES);
	assertEquals(out.asOf, NOW.toISOString());
	assertEquals(PublicMetricsSchema.safeParse(out).success, true);
});

test("feesOf: the database's schedule as it stands, each missing part from the fee constants", () => {
	const live = {
		currency: "usd",
		tiers: [[50_000, 1500], [null, 900]] as [number | null, number][],
		min_fee_minor: 50,
		client_fee_bp: 200,
		client_fee_cap_minor: null,
	};
	// No cap is an answer, not a gap.
	assertEquals(feesOf({ fees: live }), {
		currency: "USD",
		tiers: [[50_000, 1500], [null, 900]],
		minFeeMinor: 50,
		clientFeeBp: 200,
		clientFeeCapMinor: null,
	});
	assertEquals(
		feesOf({
			fees: {
				currency: "GBP",
				tiers: [],
				min_fee_minor: null,
				client_fee_bp: null,
				client_fee_cap_minor: null,
			},
		}),
		GBP_FEES,
	);
	assertEquals(feesOf({ fees: { ...live, currency: "not a code" } }), GBP_FEES);
	assertEquals(publishedFees("USD").clientFeeCapMinor, 6_400);
});

test("the frozen fixture parses and, at the default threshold, publishes only the fees", () => {
	const aggregate = PublicMetricsAggregateSchema.parse(PUBLIC_METRICS_FIXTURE);
	const out = foldPublicMetrics(aggregate, planTotal(aggregate), NOW);
	assertEquals(out, {
		asOf: "2026-10-17T21:07:08.982Z",
		minN: PUBLIC_METRICS_DEFAULT_MIN_N,
		fees: GBP_FEES,
		totalValueProtected: null,
		stagesDelivered: null,
		medianFundingToApprovalHours: null,
	});
	// With the threshold the transaction used (1), the same raw figures would all show.
	const lifted = foldPublicMetrics(
		{ ...aggregate, min_n: 1 },
		planTotal({
			...aggregate,
			min_n: 1,
		}),
		NOW,
	);
	// $151,000 raw, published coarsened to two significant figures.
	assertEquals(lifted.totalValueProtected, {
		amountMinor: 15_000_000,
		currency: "USD",
		converted: false,
	});
	assertEquals(lifted.stagesDelivered, 2);
	assertEquals(lifted.medianFundingToApprovalHours, 396);
});

test("roundHours rounds up to the tenth, so a 'within' figure stays true / normaliseAsOf", () => {
	assertEquals(roundHours(395.999978254167), 396);
	assertEquals(roundHours(0.04), 0.1);
	assertEquals(roundHours(12.35), 12.4);
	assertEquals(roundHours(36.04), 36.1);
	assertEquals(roundHours(36), 36);
	assertEquals(roundHours(36.1), 36.1);
	assertEquals(roundHours(0), 0);
	for (const hours of [0.01, 1.96, 12.3, 36.04, 47.999, 51.26, 395.999978254167]) {
		const published = roundHours(hours);
		assertEquals(
			published >= hours - 1e-9 && published - hours < 0.1,
			true,
			`${hours} → ${published}`,
		);
	}
	assertEquals(normaliseAsOf("2026-10-17T21:07:08+01:00", NOW), "2026-10-17T20:07:08.000Z");
});

test("aggregateWarnings: names each fallback a live answer depends on", () => {
	assertEquals(aggregateWarnings(rich()), []);
	const warnings = aggregateWarnings(rich({ min_n_configured: false, fees: null }));
	assertEquals(warnings.length, 2);
	assertEquals(warnings[0].includes("public_metrics_min_n"), true);
	assertEquals(warnings[1].includes("platform_fee_tiers"), true);
});
// #endregion

/** The single-currency total of an aggregate, as the service resolves it before the fold. */
function planTotal(aggregate: PublicMetricsAggregate) {
	const plan = planProtectedTotal(aggregate);
	return plan.kind === "single" ? { ...plan.total, converted: false } : null;
}

// #region withholdCountedMoney (Decision #733, Y4)
test("withholdCountedMoney: every counted figure goes, the params stay", () => {
	const out = withholdCountedMoney(PUBLIC_METRICS_FIXTURE);
	assertEquals(out.protected_count, null);
	assertEquals(out.protected_by_currency, null);
	assertEquals(out.stages_delivered, null);
	assertEquals(out.approval_count, null);
	assertEquals(out.median_funding_to_approval_hours, null);
	assertEquals(out.fees, PUBLIC_METRICS_FIXTURE.fees);
	assertEquals(out.base_currency, PUBLIC_METRICS_FIXTURE.base_currency);
	assertEquals(out.min_n, PUBLIC_METRICS_FIXTURE.min_n);
	assertEquals(out.as_of, PUBLIC_METRICS_FIXTURE.as_of);
});
// #endregion
