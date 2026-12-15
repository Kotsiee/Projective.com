import { assertEquals } from "@std/assert";
import type { PublicMetricsAggregate } from "@projective/types/marketing";
import { ArcCache } from "../../core/cache.ts";
import { publishedFees } from "./public-metrics-model.ts";
import {
	createPublicMetricsService,
	PUBLIC_METRICS_FAILURE_HOLD_MS,
	type PublicMetricsDeps,
} from "./PublicMetricsService.ts";
import type { ConvertedPart, MoneyPart } from "./public-metrics-model.ts";
import { test } from "@projective/testing";

/**
 * PublicMetricsService — the read path's contract with injected dependencies: no database, no FX
 * table, no clock. The rules themselves are pinned in `public-metrics-model.test.ts`.
 */

function aggregate(overrides: Partial<PublicMetricsAggregate> = {}): PublicMetricsAggregate {
	return {
		as_of: "2026-10-17T12:00:00+00:00",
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
		protected_count: 30,
		protected_by_currency: [{ currency: "GBP", amount_minor: 900_000 }],
		stages_delivered: 12,
		approval_count: 11,
		median_funding_to_approval_hours: 40,
		...overrides,
	};
}

interface Harness {
	deps: Partial<PublicMetricsDeps>;
	reads: () => number;
	warnings: string[];
	/** Move the injected clock forward. */
	advance: (ms: number) => void;
}

function harness(read: () => Promise<unknown>, extra: Partial<PublicMetricsDeps> = {}): Harness {
	let reads = 0;
	let clock = Date.parse("2026-10-17T13:00:00Z");
	const warnings: string[] = [];
	return {
		reads: () => reads,
		warnings,
		advance: (ms) => {
			clock += ms;
		},
		deps: {
			live: () => true,
			realMoney: () => true,
			readAggregate: () => {
				reads++;
				return read();
			},
			now: () => new Date(clock),
			warn: (m) => warnings.push(m),
			cache: new ArcCache<unknown>({ maxEntries: 4, ttlMs: 60_000 }),
			convert: () => Promise.reject(new Error("no conversion expected")),
			...extra,
		},
	};
}

test("get: a live read is folded, validated and cached — the second call does not read", async () => {
	const h = harness(() => Promise.resolve(aggregate()));
	const service = createPublicMetricsService(h.deps);
	const first = await service.get();
	assertEquals(first.ok, true);
	assertEquals(first.status, 200);
	assertEquals(first.data?.totalValueProtected, {
		amountMinor: 900_000,
		currency: "GBP",
		converted: false,
	});
	assertEquals(first.data?.stagesDelivered, 12);
	const second = await service.get();
	assertEquals(second.data, first.data);
	assertEquals(h.reads(), 1);
	service.invalidate();
	await service.get();
	assertEquals(h.reads(), 2);
});

test("get: a database error is a 503, logged, held 30 s — never for the hour", async () => {
	const h = harness(() => Promise.reject(new Error("connection refused")));
	const service = createPublicMetricsService(h.deps);
	const result = await service.get();
	assertEquals(result.ok, false);
	assertEquals(result.status, 503);
	assertEquals(h.warnings, ["connection refused"]);
	// Inside the hold the failure is answered from memory: the failing database is not re-read.
	h.advance(PUBLIC_METRICS_FAILURE_HOLD_MS - 1);
	assertEquals((await service.get()).status, 503);
	assertEquals(h.reads(), 1);
	// Past it, the next request tries again.
	h.advance(2);
	await service.get();
	assertEquals(h.reads(), 2);
});

test("get: concurrent misses share one read (single flight)", async () => {
	let release: (value: unknown) => void = () => {};
	const gate = new Promise((resolve) => (release = resolve));
	const h = harness(() => gate.then(() => aggregate()));
	const service = createPublicMetricsService(h.deps);
	const calls = [service.get(), service.get(), service.get()];
	release(undefined);
	const results = await Promise.all(calls);
	assertEquals(h.reads(), 1);
	assertEquals(results.every((r) => r.ok), true);
	// Once settled, the cached answer serves the next caller; nothing is left in flight.
	await service.get();
	assertEquals(h.reads(), 1);
});

test("get: a malformed currency code withholds the total and is logged", async () => {
	const h = harness(() =>
		Promise.resolve(aggregate({
			protected_by_currency: [{ currency: "GBP", amount_minor: 900_000 }, {
				currency: "pounds",
				amount_minor: 10,
			}],
		}))
	);
	const result = await createPublicMetricsService(h.deps).get();
	assertEquals(result.ok, true);
	assertEquals(result.data?.totalValueProtected, null);
	assertEquals(h.warnings.some((w) => w.includes('"pounds"')), true);
});

test("get: a drifted function answer is a 502, not a guess", async () => {
	const h = harness(() => Promise.resolve({ as_of: "now", min_n: "ten" }));
	const result = await createPublicMetricsService(h.deps).get();
	assertEquals(result.status, 502);
	assertEquals(h.warnings.length, 1);
});

test("get: an absent threshold row still answers (default 10) and is logged", async () => {
	const h = harness(() => Promise.resolve(aggregate({ min_n_configured: false })));
	const result = await createPublicMetricsService(h.deps).get();
	assertEquals(result.ok, true);
	assertEquals(result.data?.minN, 10);
	assertEquals(h.warnings.some((w) => w.includes("public_metrics_min_n")), true);
});

test("get: several currencies convert into the base and sum; one unconvertible withholds", async () => {
	const several = aggregate({
		protected_by_currency: [
			{ currency: "GBP", amount_minor: 1000 },
			{ currency: "USD", amount_minor: 1270 },
		],
	});
	const convert = (parts: readonly MoneyPart[], target: string): Promise<ConvertedPart[]> =>
		Promise.resolve(
			parts.map((p) =>
				p.currency === target
					? { minor: p.minor, currency: target, converted: false, origin: { currency: p.currency } }
					: {
						minor: Math.round(p.minor / 1.27),
						currency: target,
						converted: true,
						origin: { currency: p.currency },
					}
			),
		);
	const ok = harness(() => Promise.resolve(several), { convert });
	const result = await createPublicMetricsService(ok.deps).get();
	assertEquals(result.data?.totalValueProtected, {
		amountMinor: 2000,
		currency: "GBP",
		converted: true,
	});

	const noRate = (parts: readonly MoneyPart[]): Promise<ConvertedPart[]> =>
		Promise.resolve(parts.map((p) => ({
			minor: p.minor,
			currency: p.currency,
			converted: false,
			origin: { currency: p.currency },
		})));
	const missing = harness(() => Promise.resolve(several), { convert: noRate });
	const withheld = await createPublicMetricsService(missing.deps).get();
	assertEquals(withheld.ok, true);
	assertEquals(withheld.data?.totalValueProtected, null);
	assertEquals(missing.warnings.some((w) => w.includes("USD")), true);
});

test("get: the gate off serves the frozen fixture, with no read and no warning", async () => {
	const h = harness(() => Promise.reject(new Error("must not read")), { live: () => false });
	const result = await createPublicMetricsService(h.deps).get();
	assertEquals(result.ok, true);
	assertEquals(result.data?.fees, publishedFees());
	assertEquals(result.data?.totalValueProtected, null);
	assertEquals(h.reads(), 0);
	assertEquals(h.warnings, []);
});

// #region Real money only (Decision #733, Y4)
test("Y4: a live read on a server with no live Stripe key withholds every counted figure, keeps the fee", async () => {
	const h = harness(() => Promise.resolve(aggregate()), { realMoney: () => false });
	const result = await createPublicMetricsService(h.deps).get();
	assertEquals(result.ok, true);
	assertEquals(result.data?.fees, publishedFees());
	assertEquals(result.data?.totalValueProtected, null);
	assertEquals(result.data?.stagesDelivered, null);
	assertEquals(result.data?.medianFundingToApprovalHours, null);
	assertEquals(result.data?.testMoney, true);
	assertEquals(h.warnings.some((w) => w.includes("no live Stripe key")), true);
});

test("Y4: the same aggregate on a live key publishes the counted figures", async () => {
	const h = harness(() => Promise.resolve(aggregate()), { realMoney: () => true });
	const result = await createPublicMetricsService(h.deps).get();
	assertEquals(result.data?.stagesDelivered, 12);
	assertEquals(result.data?.medianFundingToApprovalHours, 40);
	assertEquals(result.data?.totalValueProtected?.amountMinor, 900_000);
	assertEquals(result.data?.testMoney, undefined);
});

test("Y4: the fixture road never publishes counted money, even on a live key", async () => {
	const rich = aggregate();
	const h = harness(() => Promise.reject(new Error("must not read")), {
		live: () => false,
		realMoney: () => true,
		fixture: () => rich,
	});
	const result = await createPublicMetricsService(h.deps).get();
	assertEquals(result.ok, true);
	assertEquals(result.data?.fees, publishedFees());
	assertEquals(result.data?.stagesDelivered, null);
	assertEquals(result.data?.totalValueProtected, null);
	assertEquals(result.data?.testMoney, true);
	assertEquals(h.reads(), 0);
});
// #endregion
