import { assertEquals } from "@std/assert";
import {
	chargeWitness,
	conversionBreakdownLines,
	feeInCharge,
	fxBreakdownLines,
	listedReference,
	settlementEstimate,
	settlementRateLabels,
} from "./checkout-model.ts";
import type { BuyerCharge, CheckoutFxQuote, MoneyView } from "../types/checkout-types.ts";
import { test } from "@projective/testing";

const QUOTE = {
	rateLabel: "1 USD = 0.7874 GBP",
	asOfLabel: "1 Aug 2026 00:00 UTC",
	originCurrency: "USD",
} as const;

test("a converted charge states the exact figure, the locked rate and the bank caveat", () => {
	assertEquals(fxBreakdownLines("charged", { currency: "USD", display: "US$1,220.00" }, QUOTE), [
		"Charged in USD: US$1,220.00",
		"Rate: 1 USD = 0.7874 GBP (locked 1 Aug 2026 00:00 UTC)",
		"Your bank may apply its own conversion fee.",
	]);
});

test("a held balance states its own currency and no bank caveat", () => {
	assertEquals(fxBreakdownLines("held", { currency: "USD", display: "US$40.00" }, QUOTE), [
		"Held in USD: US$40.00",
		"Rate: 1 USD = 0.7874 GBP (locked 1 Aug 2026 00:00 UTC)",
	]);
});

test("a rate for another pair is never printed against this figure", () => {
	assertEquals(fxBreakdownLines("held", { currency: "EUR", display: "€40.00" }, QUOTE), [
		"Held in EUR: €40.00",
	]);
	assertEquals(
		fxBreakdownLines("charged", { currency: "USD", display: "US$5.00" }, {
			rateLabel: null,
			asOfLabel: null,
			originCurrency: null,
		}),
		["Charged in USD: US$5.00", "Your bank may apply its own conversion fee."],
	);
});

const money = (minor: number, currency: string, display: string): MoneyView => ({
	minor,
	currency,
	display,
	origin: null,
});

const CONVERSION: CheckoutFxQuote = {
	quoteId: "7b4e2f10-9c3d-4a5b-8e6f-1a2b3c4d5e6f",
	indicative: false,
	fromCurrency: "GBP",
	toCurrency: "EUR",
	principal: money(7_692, "GBP", "£76.92"),
	margin: money(192, "GBP", "£1.92"),
	marginBp: 250,
	midRate: 1.17,
	rateLabel: "1 GBP = 1.17 EUR",
	marginLabel: "2.5% conversion fee",
	asOf: "2026-08-01T00:00:00.000Z",
	asOfLabel: "1 Aug 2026 00:00 UTC",
	expiresAt: "2026-11-16T10:30:00.000Z",
};

const CHARGE: BuyerCharge = { ...money(7_884, "GBP", "£78.84"), quote: CONVERSION };
const LISTED = money(9_000, "EUR", "€90.00");

test("#435: a charge converted into the buyer's currency states the listing, the rate and the margin, not the bank caveat", () => {
	assertEquals(conversionBreakdownLines(CHARGE, LISTED, CONVERSION), [
		"Charged in GBP: £78.84",
		"Listed at €90.00 EUR",
		"Rate: 1 GBP = 1.17 EUR (locked 1 Aug 2026 00:00 UTC)",
		"2.5% conversion fee: £1.92",
	]);
	assertEquals(
		conversionBreakdownLines(CHARGE, LISTED, {
			...CONVERSION,
			marginBp: 0,
			marginLabel: "No conversion fee",
		})
			.at(-1),
		"No conversion fee",
	);
});

test("#730: a previewed rate says it is fixed when the buyer pays, never that it is locked", () => {
	assertEquals(
		conversionBreakdownLines(CHARGE, LISTED, { ...CONVERSION, indicative: true }).at(2),
		"Rate: 1 GBP = 1.17 EUR (as of 1 Aug 2026 00:00 UTC, fixed when you pay)",
	);
});

test("#435/#730: the listed reference and the write's witness come from the session; no quote id travels", () => {
	const originTotals = {
		currency: "EUR",
		total: LISTED,
		clientFee: { minor: 304, currency: "EUR", display: "€3.04", origin: null },
	};
	const session = { buyerCharge: CHARGE, originTotals };
	assertEquals(listedReference(session), { value: LISTED, rateLabel: "1 GBP = 1.17 EUR" });
	assertEquals(chargeWitness(session), { expectedCharge: { minor: 7_884, currency: "GBP" } });
	const plain = { buyerCharge: { ...LISTED, quote: null }, originTotals };
	assertEquals(listedReference(plain), null);
	assertEquals(chargeWitness(plain), { expectedCharge: { minor: 9_000, currency: "EUR" } });
	assertEquals(chargeWitness({ buyerCharge: null }), { expectedCharge: null });
});

test("#764: the fee beside a charge reads in the charge's own currency, or stays an estimate", () => {
	const usd = (minor: number, display: string): MoneyView => ({
		minor,
		currency: "USD",
		display,
		origin: null,
	});
	const charge = { ...usd(82_800, "US$828.00"), quote: null };
	const originTotals = { currency: "USD", total: charge, clientFee: usd(2_800, "US$28.00") };
	assertEquals(feeInCharge({ buyerCharge: charge, originTotals }), originTotals.clientFee);
	// Charged through a conversion quote, or with no single charge, only the estimate exists.
	assertEquals(feeInCharge({ buyerCharge: CHARGE, originTotals }), null);
	assertEquals(feeInCharge({ buyerCharge: null, originTotals: null }), null);
});

test("a converted settlement marks its figures with the oldest rate's date, stale when it is", () => {
	const settlement = {
		rates: [
			{ currency: "USD", rate: 0.7874, label: "1 USD = 0.7874 GBP" },
			{ currency: "EUR", rate: 0.8722, label: "1 EUR = 0.8722 GBP" },
		],
		fxAsOf: "2026-08-01T00:00:00Z",
		stale: true,
	};
	assertEquals(settlementEstimate(settlement), {
		estimated: true,
		asOf: "2026-08-01T00:00:00Z",
		stale: true,
		excluded: [],
	});
	assertEquals(settlementRateLabels(settlement), ["1 USD = 0.7874 GBP", "1 EUR = 0.8722 GBP"]);
});

test("a same-currency settlement is exact and states no rate", () => {
	const settlement = { rates: [], fxAsOf: null, stale: false };
	assertEquals(settlementEstimate(settlement), {
		estimated: false,
		asOf: null,
		stale: false,
		excluded: [],
	});
	assertEquals(settlementRateLabels(settlement), []);
});
