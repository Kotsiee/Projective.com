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

// #region One function
Deno.test("the store re-exports the types leaf's formatMoney and currencyExponent", () => {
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
	Deno.test(`fxRateLabel(${rate}) is ${text}`, () => {
		assertEquals(fxRateLabel(rate), text);
	});
}
// #endregion

// #region The spoken label
Deno.test("spokenMoneyLabel names the estimate, then the agreed figure and the rate", () => {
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

Deno.test("a figure with no origin speaks its own text", () => {
	assertEquals(spokenMoneyLabel("£78.50", null, 1), "£78.50");
});
// #endregion
