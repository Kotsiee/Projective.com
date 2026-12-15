import { assertEquals } from "@std/assert";
import { stageBelowMinimum, stageFundingQuoteOf } from "./stage-funding.ts";
import { test } from "@projective/testing";

/*
 * The stage funding quote: `projects.get_stage_funding_quote`'s row onto the SSOT. Two tickets at
 * £300.00 and £200.00 hold £10.50 and £7.00 of service fee, so the stage takes £517.50.
 */

const ROW = {
	stage_id: "s-a",
	stage_name: "Design",
	stage_status: "open",
	fundable: true,
	ticket_count: 2,
	unpriced_count: 0,
	amount_cents: "51750",
	client_fee_cents: "1750",
	lowest_price_cents: 20_000,
	min_stage_price_cents: 500,
	currency: "gbp",
	payer_scope: "business",
	payer_id: "biz",
	wallet_balance_cents: 1_500,
};

test("a stage's quote is its whole hold, with the service fee inside it named", () => {
	const quote = stageFundingQuoteOf(ROW, "p");
	assertEquals([quote.amountMinor, quote.clientFeeMinor, quote.currency], [51_750, 1_750, "GBP"]);
	assertEquals(quote.payer, { scope: "business", id: "biz" });
});

test("a ticket priced under the lowest fundable price is said before the press", () => {
	assertEquals(stageBelowMinimum(ROW), null);
	assertEquals(stageBelowMinimum({ ...ROW, lowest_price_cents: 500 }), null);
	assertEquals(
		stageBelowMinimum({ ...ROW, lowest_price_cents: 499 }),
		"Work starts at £5 a stage, and this is priced below that.",
	);
	// Nothing priced yet is the unpriced count's to say.
	assertEquals(stageBelowMinimum({ ...ROW, lowest_price_cents: null }), null);
});
