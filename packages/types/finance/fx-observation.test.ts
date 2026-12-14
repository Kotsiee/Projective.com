/**
 * `pairObservation` (FA C6, C13): the rate a pair reads is as old as the older quote behind it.
 */
import { assertEquals } from "@std/assert";
import { type FxRateTable, observedBefore, pairObservation } from "./fx.ts";
import { test } from "@projective/testing";

const TABLE: FxRateTable = {
	base: "GBP",
	rates: { GBP: 1, USD: 1.27, EUR: 1.17, JPY: 192 },
	asOf: "2026-11-27T12:00:00.000Z",
	provider: "openexchangerates",
	stale: false,
	observed: {
		USD: { asOf: "2026-11-27T12:00:00.000Z", provider: "openexchangerates", stale: false },
		EUR: { asOf: "2026-11-25T08:00:00.000Z", provider: "openexchangerates", stale: true },
	},
};

test("a pair through the base reads one quote; a cross pair the older of two", () => {
	assertEquals(pairObservation(TABLE, "GBP", "USD"), TABLE.observed?.USD);
	assertEquals(pairObservation(TABLE, "usd", "gbp"), TABLE.observed?.USD);
	assertEquals(pairObservation(TABLE, "USD", "EUR"), TABLE.observed?.EUR);
	assertEquals(pairObservation(TABLE, "EUR", "USD"), TABLE.observed?.EUR);
});

test("the identity reads no rate; an unobserved quote answers with the table's own facts", () => {
	assertEquals(pairObservation(TABLE, "EUR", "eur"), null);
	assertEquals(pairObservation(TABLE, "GBP", "JPY"), {
		asOf: TABLE.asOf,
		provider: TABLE.provider,
		stale: TABLE.stale,
	});
	const { observed: _none, ...legacy } = TABLE;
	assertEquals(pairObservation(legacy, "USD", "EUR"), {
		asOf: TABLE.asOf,
		provider: TABLE.provider,
		stale: false,
	});
});

test("a stale leg makes the pair stale even when the other leg is older", () => {
	const table: FxRateTable = {
		...TABLE,
		observed: {
			USD: { asOf: "2026-11-20T00:00:00.000Z", provider: "seed", stale: false },
			EUR: { asOf: "2026-11-27T00:00:00.000Z", provider: "openexchangerates", stale: true },
		},
	};
	assertEquals(pairObservation(table, "USD", "EUR"), {
		asOf: "2026-11-20T00:00:00.000Z",
		provider: "seed",
		stale: true,
	});
});

test("an unreadable instant counts as the earliest", () => {
	assertEquals(
		[observedBefore("nope", "2026-01-01"), observedBefore("2026-01-01", "nope")],
		[true, false],
	);
	assertEquals(observedBefore("2026-01-01", "2026-01-02"), true);
});
