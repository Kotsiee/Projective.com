import { assertEquals } from "@std/assert";
import { type FxRateTable, IncomeSourcesViewSchema } from "@projective/types/finance";
import { projectorFor } from "./commerce-money.ts";
import { incomeFirstDay, incomeSlicesOf } from "./wallet-income.ts";
import { test } from "@projective/testing";

/**
 * wallet-income — the revenue mix's projection (Decision #680): the window it opens on, and each
 * source's per-currency sums converted once, with a currency no rate converts named rather than
 * counted.
 */

// #region Harness
const TABLE: FxRateTable = {
	base: "GBP",
	rates: { GBP: 1, USD: 1.25 },
	asOf: "2026-11-27T12:00:00.000Z",
	provider: "seed",
	stale: false,
};

const money = projectorFor("GBP", TABLE, "en-GB");
// #endregion

test("the mix opens on the Activity 30d window's first day, in the viewer's zone", () => {
	const now = Date.parse("2026-11-30T23:30:00Z");
	assertEquals(incomeFirstDay(now, "UTC"), "2026-11-01");
	assertEquals(incomeFirstDay(now, "Asia/Tokyo"), "2026-11-02", "already 1 December in Tokyo");
	assertEquals(incomeFirstDay(now, "UTC", 7), "2026-11-24");
});

test("each source is summed per currency and converted once, in the source order, empty ones left out", () => {
	const { slices, total } = incomeSlicesOf({ money }, [
		{ source: "digital_products", currency: "USD", total_cents: 12_500, line_count: 3 },
		{ source: "staged_projects", currency: "GBP", total_cents: 40_000, line_count: 1 },
		{ source: "digital_products", currency: "GBP", total_cents: 1_000, line_count: 1 },
		{ source: "services", currency: "GBP", total_cents: 0, line_count: 0 },
	]);
	assertEquals(slices.map((s) => [s.source, s.amount.minor, s.lines, s.amount.estimated]), [
		["staged_projects", 40_000, 1, false],
		["digital_products", 11_000, 4, true],
	]);
	assertEquals(total.minor, 51_000);
	assertEquals(total.excluded, []);
	assertEquals(
		IncomeSourcesViewSchema.safeParse({ firstDay: "2026-11-01", timezone: "UTC", slices, total })
			.success,
		true,
	);
});

test("a currency no rate converts is named in the total, never counted as nothing", () => {
	const { total } = incomeSlicesOf({ money }, [
		{ source: "other", currency: "JPY", total_cents: 5_000, line_count: 1 },
		{ source: "services", currency: "GBP", total_cents: 2_000, line_count: 1 },
	]);
	assertEquals(total.minor, 2_000);
	assertEquals(total.excluded, ["JPY"]);
});
