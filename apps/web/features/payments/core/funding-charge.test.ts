import { assertEquals } from "@std/assert";
import type { CheckoutFxQuote, FundingCharge, MoneyView } from "@projective/types/finance";
import { fundingConversionOf, fundingMethods, rateMoved } from "./funding-charge.ts";
import { stageFundingPlan } from "./stage-funding.ts";
import { test } from "@projective/testing";

const money = (minor: number, currency: string, display: string): MoneyView => ({
	minor,
	currency,
	display,
	origin: null,
});

const QUOTE: CheckoutFxQuote = {
	quoteId: null,
	indicative: true,
	fromCurrency: "GBP",
	toCurrency: "EUR",
	principal: money(7_692, "GBP", "£76.92"),
	margin: money(192, "GBP", "£1.92"),
	marginBp: 250,
	midRate: 1.17,
	rateLabel: "1 GBP = 1.17 EUR",
	marginLabel: "2.5% conversion fee",
	asOf: "2026-11-17T00:00:00.000Z",
	asOfLabel: "17 Nov 2026 00:00 UTC",
	expiresAt: "2026-11-17T10:30:00.000Z",
};

/** A €86.96 price with its 3.5% service fee, €3.04: a €90.00 hold. */
const HOLD = {
	listed: money(9_000, "EUR", "€90.00"),
	clientFee: money(304, "EUR", "€3.04"),
	clientFeeNote: "3.5% of each stage's price, up to €59 a stage",
};

function converted(over: Partial<FundingCharge> = {}): FundingCharge {
	return {
		charge: { ...money(7_884, "GBP", "£78.84"), quote: QUOTE },
		...HOLD,
		cardCharge: money(7_884, "GBP", "£78.84"),
		cardRemainder: null,
		payIn: { selected: "GBP", billing: "GBP", order: "EUR", conversion: true, reason: null },
		walletAvailableMinor: 10_000,
		walletCovers: true,
		...over,
	};
}

function listed(over: Partial<FundingCharge["payIn"]> = {}): FundingCharge {
	return {
		charge: { ...money(9_000, "EUR", "€90.00"), quote: null },
		...HOLD,
		cardCharge: money(9_000, "EUR", "€90.00"),
		cardRemainder: null,
		payIn: {
			selected: "EUR",
			billing: "EUR",
			order: "EUR",
			conversion: false,
			reason: null,
			...over,
		},
		walletAvailableMinor: 2_000,
		walletCovers: false,
	};
}

test("#436: a converted funding states what it is listed at, the conversion fee and the other currency", () => {
	assertEquals(fundingConversionOf(converted()), {
		listed: "Listed at €90.00 EUR at 1 GBP = 1.17 EUR",
		margin: "Includes the 2.5% conversion fee: £1.92",
		switchTo: { currency: "EUR", label: "Pay in EUR instead" },
		reason: null,
	});
	const free = converted({
		charge: {
			...money(7_692, "GBP", "£76.92"),
			quote: { ...QUOTE, marginBp: 0, marginLabel: "No conversion fee" },
		},
	});
	assertEquals(fundingConversionOf(free).margin, "No conversion fee");
});

test("#436: paying in the project's currency offers the payer's own back; one currency offers nothing", () => {
	assertEquals(
		fundingConversionOf(listed({ billing: "GBP", conversion: true })).switchTo,
		{ currency: "GBP", label: "Pay in GBP instead" },
	);
	assertEquals(fundingConversionOf(listed()), {
		listed: null,
		margin: null,
		switchTo: null,
		reason: null,
	});
	assertEquals(
		fundingConversionOf(listed({ billing: "GBP", reason: "Today's rate isn't in yet." })).reason,
		"Today's rate isn't in yet.",
	);
});

test("#436/#730: a converted stage offers the wallet on the server's walletCovers, and its card always", () => {
	const stage = {
		projectId: "00000000-0000-4000-8000-000000000001",
		stageId: "00000000-0000-4000-8000-000000000002",
		stageName: "Discovery",
		stageStatus: "open",
		fundable: true,
		ticketCount: 1,
		unpricedCount: 0,
		clientFeeMinor: 304,
		amountMinor: 9_000,
		currency: "EUR",
		payer: { scope: "personal" as const, id: "00000000-0000-4000-8000-000000000003" },
		walletBalanceMinor: 0,
	};
	const plan = stageFundingPlan(stage, converted());
	assertEquals([plan.amountLabel, plan.methods], ["£78.84", ["wallet", "card"]]);
	// The service fee is stated in the project's currency, the one the stage is priced and held in.
	assertEquals([plan.serviceFee?.minor, plan.serviceFee?.currency], [304, "EUR"]);
	assertEquals(plan.walletLabel.includes("£100.00"), true);
	// The figure shown is the charge itself, in the payer's currency, exactly.
	assertEquals([plan.amount.minor, plan.amount.currency, plan.amount.origin], [7_884, "GBP", null]);
	assertEquals(plan.walletAvailable.currency, "GBP");
	// The server judged a GBP 78.83 Available short of the GBP 78.84 charge (O·WP6, L-20).
	assertEquals(
		stageFundingPlan(stage, converted({ walletAvailableMinor: 7_883, walletCovers: false }))
			.methods,
		["card"],
	);
	assertEquals(stageFundingPlan(stage, listed()).methods, ["card"]);
});

test("O·WP6 L-20: a paid revision whose round costs more than the wallet holds is not offered the wallet", () => {
	// A €90.00 round against a €20.00 Available: the server says the wallet is short.
	const short = listed();
	assertEquals([short.walletAvailableMinor < short.charge.minor, short.walletCovers], [
		true,
		false,
	]);
	assertEquals(fundingMethods(short), ["card"]);
});

test("O·WP6 L-20: the paid revision's wallet follows the server's walletCovers in both directions", () => {
	assertEquals(fundingMethods(converted()), ["wallet", "card"]);
	assertEquals(fundingMethods(converted({ walletCovers: false })), ["card"]);
	// The server's answer wins over the figures beside it: the island never compares them itself.
	assertEquals(fundingMethods(converted({ walletAvailableMinor: 0, walletCovers: true })), [
		"wallet",
		"card",
	]);
	assertEquals(fundingMethods(converted({ walletAvailableMinor: 50_000, walletCovers: false })), [
		"card",
	]);
	// No charge read (a failed or unfinished quote) offers the card alone: it fails closed.
	assertEquals(fundingMethods(null), ["card"]);
	assertEquals(
		fundingMethods({ ...converted(), walletCovers: undefined } as unknown as FundingCharge),
		["card"],
	);
});

test("O·WP6 L-20: a paid revision is judged in the charge's currency, not the one it is shown in", () => {
	// A €90.00 round paid in USD at $98.00: the $95.00 Available reads as covering it beside the
	// round's €90.00, but the charge is $98.00, so the server says it does not.
	const usd = converted({
		charge: { ...money(9_800, "USD", "$98.00"), quote: { ...QUOTE, fromCurrency: "USD" } },
		payIn: { selected: "USD", billing: "USD", order: "EUR", conversion: true, reason: null },
		walletAvailableMinor: 9_500,
		walletCovers: false,
	});
	assertEquals(usd.walletAvailableMinor >= usd.listed.minor, true);
	assertEquals(fundingMethods(usd), ["card"]);
});

test("#730: only a price_changed refusal restates the figure", () => {
	assertEquals(
		rateMoved({ reason: "price_changed", chargeMinor: 7_900, chargeCurrency: "GBP" }),
		true,
	);
	assertEquals(rateMoved({ reason: "quote_unavailable" }), false);
	assertEquals(rateMoved(null), false);
	assertEquals(rateMoved("price_changed"), false);
});
