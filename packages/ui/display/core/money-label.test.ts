/**
 * money-label — the store's money text is the ONE formatter and the ONE rate label (Decision #338,
 * ruling P5 (e)): `formatMoney` and `currencyExponent` are `@projective/types/finance/format`'s own
 * functions, and `fxRateLabel` / `spokenMoneyLabel` are what `MoneyView` and the app's DOM sweep both
 * speak, held to a fixture.
 */
import { assertEquals, assertStrictEquals } from "@std/assert";
import {
	currencyExponent as typesExponent,
	formatMoney as typesFormatMoney,
} from "@projective/types/finance/format";
import { currencyExponent, formatMoney, fxRateLabel, spokenMoneyLabel } from "./currency-store.ts";
import { test } from "@projective/testing";

// #region One function
test("the store re-exports the types leaf's formatMoney and currencyExponent", () => {
	assertStrictEquals(formatMoney, typesFormatMoney);
	assertStrictEquals(currencyExponent, typesExponent);
});
// #endregion

// #region The rate label
const RATE_ROWS: readonly [number, string][] = [
	[1, "1"],
	[1.17, "1.17"],
	[0.853412, "0.853412"],
	[0.8534129, "0.853413"],
	[182.4, "182.4"],
	[1234.5, "1,234.5"],
];

for (const [rate, text] of RATE_ROWS) {
	test(`fxRateLabel(${rate}) is ${text}`, () => {
		assertEquals(fxRateLabel(rate), text);
	});
}
// #endregion

// #region The spoken label
test("spokenMoneyLabel names the estimate, then the agreed figure and the rate", () => {
	assertEquals(
		spokenMoneyLabel("£78.50", { display: "€90.00", currency: "EUR" }, 0.872222),
		"approximately £78.50, converted from €90.00 EUR at a rate of 0.872222",
	);
	assertEquals(
		spokenMoneyLabel("£78.50", { display: "90,00 EUR", currency: "eur" }, 0.8722221),
		"approximately £78.50, converted from 90,00 EUR at a rate of 0.872222",
		"a locale that already writes the code is not given it twice",
	);
});

test("a figure with no origin speaks its own text", () => {
	assertEquals(spokenMoneyLabel("£78.50", null, 1), "£78.50");
});

test("spokenMoneyLabel says a sign as a word, so a debit is never heard as a credit", () => {
	assertEquals(spokenMoneyLabel("£2,059.06", null, 1, null, "en-GB", "−"), "minus £2,059.06");
	assertEquals(spokenMoneyLabel("£4,106.30", null, 1, null, "en-GB", "+"), "plus £4,106.30");
	assertEquals(spokenMoneyLabel("£12.00", null, 1, null, "en-GB", null), "£12.00");
	assertEquals(
		spokenMoneyLabel(
			"£2,047.25",
			null,
			1,
			{
				estimated: true,
				asOf: "2026-08-01T00:00:00Z",
				stale: true,
				excluded: [],
			},
			"en-GB",
			"−",
		),
		"approximately minus £2,047.25 at rates from 1 Aug 2026, now stale",
	);
	assertEquals(
		spokenMoneyLabel(
			"£78.50",
			{ display: "€90.00", currency: "EUR" },
			0.872222,
			null,
			"en-GB",
			"−",
		),
		"approximately minus £78.50, converted from €90.00 EUR at a rate of 0.872222",
	);
});
// #endregion

// #region The estimate (Decision #337, ruling M5 (f))
test("spokenMoneyLabel states a converted figure's rate date, and that it is stale", () => {
	assertEquals(
		spokenMoneyLabel("£78.50", { display: "€90.00", currency: "EUR" }, 0.872222, {
			estimated: true,
			asOf: "2026-08-01T00:00:00Z",
			stale: true,
			excluded: [],
		}),
		"approximately £78.50, converted from €90.00 EUR at a rate of 0.872222 from 1 Aug 2026, now stale",
	);
});

test("spokenMoneyLabel states a total's estimate and the currencies it leaves out", () => {
	assertEquals(
		spokenMoneyLabel("£1,234.56", null, 1, {
			estimated: true,
			asOf: "2026-12-10T09:00:00Z",
			stale: false,
			excluded: ["AED", "JPY", "KRW"],
		}),
		"approximately £1,234.56 at rates from 10 Dec 2026; excludes AED, JPY and KRW",
	);
	assertEquals(
		spokenMoneyLabel("£12.00", null, 1, {
			estimated: false,
			asOf: null,
			stale: false,
			excluded: ["JPY"],
		}),
		"£12.00; excludes JPY",
	);
});
// #endregion
