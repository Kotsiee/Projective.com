/**
 * pipeline-range.parity — the ONE pipeline range (`pipelineRange`, Decision #338 ruling P5 (e)) held
 * to a fixture of what each ticket is charged, and every reader of it in `@projective/types` held to
 * the helper. The charge is `stageCostCents`, which `stage-own-price.test.ts` pins to
 * `projects.fn_ticket_stage_price`: `round(standard × 0.75)` and `round(standard × 1.5)` in MINOR
 * units, so a figure is never rounded to whole major units on the way to a buyer.
 */
import { assertEquals } from "@std/assert";
import { type ListingPricing, resolveListingPricing } from "../catalogue/catalogue.ts";
import { pipelineTicketSpan } from "../explore/items.ts";
import { toMajorUnits } from "../finance/wallet.ts";
import { pipelineRange, stageCostCents } from "./board.ts";
import { test } from "@projective/testing";

// #region Fixture
/** A Standard per-ticket price in minor units and its charged Low / High, worked by hand. */
interface RangeRow {
	currency: string;
	standard: number;
	low: number;
	high: number;
}

const ROWS: readonly RangeRow[] = [
	{ currency: "USD", standard: 0, low: 0, high: 0 },
	{ currency: "USD", standard: 1, low: 1, high: 2 },
	{ currency: "USD", standard: 100, low: 75, high: 150 },
	{ currency: "USD", standard: 9_900, low: 7_425, high: 14_850 },
	{ currency: "USD", standard: 9_999, low: 7_499, high: 14_999 },
	{ currency: "GBP", standard: 40_000, low: 30_000, high: 60_000 },
	// A zero-exponent currency: the minor unit IS the yen.
	{ currency: "JPY", standard: 999, low: 749, high: 1_499 },
	// A three-exponent currency: 12.345 KWD.
	{ currency: "KWD", standard: 12_345, low: 9_259, high: 18_518 },
];
// #endregion

// #region The helper
for (const row of ROWS) {
	test(`pipelineRange ${row.currency} ${row.standard}: tiered is the charged Low–High`, () => {
		assertEquals(pipelineRange(row.standard, true), { low: row.low, high: row.high });
		assertEquals(pipelineRange(row.standard, true), {
			low: stageCostCents(row.standard, "low"),
			high: stageCostCents(row.standard, "high"),
		});
	});

	test(`pipelineRange ${row.currency} ${row.standard}: fixed is the one price`, () => {
		assertEquals(pipelineRange(row.standard, false), { low: row.standard, high: row.standard });
	});
}
// #endregion

// #region Its readers in @projective/types
/** A Pipeline listing's pricing block at `ticketPrice` major units, every other price unset. */
function pipelinePricing(ticketPrice: number): ListingPricing {
	return {
		amount: 0,
		ticketPrice,
		sessionPrice: null,
		seatsPerSession: null,
		freeRevisions: null,
		extraRevisionPrice: null,
	};
}

for (const row of ROWS) {
	const major = toMajorUnits(row.standard, row.currency) ?? 0;
	const expected = {
		low: toMajorUnits(row.low, row.currency),
		high: toMajorUnits(row.high, row.currency),
	};

	test(`pipelineTicketSpan ${row.currency} ${row.standard}: the card reads the charge`, () => {
		const span = pipelineTicketSpan({
			ticketPrice: major,
			tieredIntensity: true,
			currency: row.currency,
		});
		assertEquals(span, expected);
	});

	test(`resolveListingPricing ${row.currency} ${row.standard}: the console reads the charge`, () => {
		const pricing = resolveListingPricing({
			kind: "service",
			serviceType: "Pipeline",
			pricing: pipelinePricing(major),
			currency: row.currency,
			tieredIntensity: true,
		});
		// An unpriced Pipeline quotes nothing: the range starts at a price.
		if (row.standard === 0) return assertEquals(pricing.mode, "quote");
		assertEquals({ low: pricing.min ?? null, high: pricing.max ?? null }, expected);
	});
}

test("resolveListingPricing prints the charged figures, cents and all", () => {
	const at = (currency: string, ticketPrice: number) =>
		resolveListingPricing({
			kind: "service",
			serviceType: "Pipeline",
			pricing: pipelinePricing(ticketPrice),
			currency,
			tieredIntensity: true,
		}).display;
	assertEquals(at("USD", 99), "$74.25 – $148.50");
	assertEquals(at("USD", 1), "$0.75 – $1.50");
	assertEquals(at("GBP", 400), "£300 – £600");
	assertEquals(at("JPY", 999), "¥749 – ¥1,499");
});

test("an item with no ticket price has no span", () => {
	assertEquals(pipelineTicketSpan({ ticketPrice: undefined, tieredIntensity: true }), null);
});
// #endregion
