/**
 * format.parity — the money and rate presentation leaf (`format.ts`, Decision #338 ruling P5 (e))
 * held to a fixture: one `formatMoney` at each currency's own exponent (JPY 0, KWD 3), one card
 * `displayPrice`, one basis-points `formatPercentBp`. `wallet.ts` and the explore card re-export the
 * same functions, not copies.
 */
import { assertEquals, assertStrictEquals } from "@std/assert";
import { displayPrice as cardDisplayPrice } from "../explore/listing-card.ts";
import {
	currencyExponent,
	DEFAULT_LOCALE,
	displayPrice,
	formatMoney,
	formatPercentBp,
} from "./format.ts";
import { DEFAULT_LOCALE as fxDefaultLocale } from "./fx.ts";
import { currencyExponent as walletExponent, formatMoney as walletFormatMoney } from "./wallet.ts";
import { test } from "@projective/testing";

// #region One function, re-exported
test("wallet.ts, fx.ts and the explore card re-export the leaf's functions", () => {
	assertStrictEquals(walletFormatMoney, formatMoney);
	assertStrictEquals(walletExponent, currencyExponent);
	assertStrictEquals(cardDisplayPrice, displayPrice);
	assertStrictEquals(fxDefaultLocale, DEFAULT_LOCALE);
});
// #endregion

// #region formatMoney
/** Minor units, code, locale → the text, at the currency's own exponent. */
const MONEY_ROWS: readonly [number, string, string, string][] = [
	[0, "GBP", "en-GB", "£0.00"],
	[1, "GBP", "en-GB", "£0.01"],
	[123_456, "GBP", "en-GB", "£1,234.56"],
	[5_000, "JPY", "en-GB", "JP¥5,000"],
	[12_345, "KWD", "en-US", "KWD 12.345"],
	// An unlisted but well-formed code formats at 2 decimals; a malformed one falls back to text.
	[999, "XYZ", "en-GB", "XYZ 9.99"],
	[999, "XY", "en-GB", "9.99 XY"],
];

for (const [minor, code, locale, text] of MONEY_ROWS) {
	test(`formatMoney(${minor}, ${code}, ${locale}) is ${text}`, () => {
		// Intl separates a code from its figure with a no-break space; compare on a plain one.
		assertEquals(formatMoney(minor, code, locale).replace(/ /g, " "), text);
	});
}

test("formatMoney defaults to the platform locale", () => {
	assertEquals(formatMoney(123_456, "GBP"), formatMoney(123_456, "GBP", DEFAULT_LOCALE));
});
// #endregion

// #region displayPrice
const CARD_ROWS: readonly [number, string, string][] = [
	[480_000, "USD", "$4,800"],
	[9_950, "USD", "$99.50"],
	[7_425, "USD", "$74.25"],
	[0, "GBP", "£0"],
	[5_000, "JPY", "¥5,000"],
	[9_259, "KWD", "KWD 9.259"],
	[12_000, "KWD", "KWD 12"],
];

for (const [minor, code, text] of CARD_ROWS) {
	test(`displayPrice(${minor}, ${code}) is ${text}`, () => {
		assertEquals(displayPrice(minor, code).replace(/ /g, " "), text);
	});
}
// #endregion

// #region formatPercentBp
const BP_ROWS: readonly [number, string][] = [
	[0, "0%"],
	[1, "0.01%"],
	[50, "0.5%"],
	[450, "4.5%"],
	[500, "5%"],
	[1_250, "12.5%"],
	[3_333, "33.33%"],
	[4_000, "40%"],
	[10_000, "100%"],
];

for (const [bp, text] of BP_ROWS) {
	test(`formatPercentBp(${bp}) is ${text}`, () => {
		assertEquals(formatPercentBp(bp), text);
	});
}
// #endregion
