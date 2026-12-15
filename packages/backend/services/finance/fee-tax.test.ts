import { assert, assertEquals } from "@std/assert";
import { type FeeTaxClaim, publishedFeeTerms, stageFeeFor } from "@projective/types/finance";
import { calculateTax, quoteOf, type TaxCalculationInput } from "./checkout-tax.ts";
import { feeTaxRecord, type FeeTaxRecordArgs, feeTaxRequest } from "./fee-tax.ts";
import { type FeeTaxDeps, feeStatementBlocks, sweepFeeTaxes } from "./FeeTaxBackendService.ts";
import { test } from "@projective/testing";

/**
 * The tax inside the platform's own fees (LEGAL_COMPLIANCE LG8, Decisions #626, #649). Tax-inclusive:
 * with the switch on, a GB consumer freelancer's 12% commission on a £100 release records a tax part INSIDE
 * the £12 and the payout is unchanged; with it off nothing is requested, so nothing changes. An EU business
 * with a VAT ID is a reverse charge, a US freelancer is located by state and postcode, a customer with
 * no billing country is unlocated, and a Stripe failure backs off without stopping the rest.
 */

const TAX_CODE = "txcd_10000000";

function claim(customer: FeeTaxClaim["customer"], fee = 500, currency = "GBP"): FeeTaxClaim {
	return {
		id: "11111111-1111-4111-8111-111111111111",
		fee_minor: fee,
		currency,
		customer_kind: "person",
		customer_id: "22222222-2222-4222-8222-222222222222",
		customer,
		attempt: 1,
	};
}

/** A Stripe Tax calculation for one tax-inclusive line, as Stripe answers it. */
function inclusiveCalc(input: TaxCalculationInput, rate: number, where: string, tax: string) {
	const line = input.lines[0];
	const taxMinor = Math.round(line.amountMinor - line.amountMinor / (1 + rate / 100));
	return {
		id: "taxcalc_test_lg8",
		currency: input.currency.toLowerCase(),
		tax_amount_exclusive: 0,
		tax_amount_inclusive: taxMinor,
		expires_at: 1_800_000_000,
		customer_details: { tax_ids: input.customer.taxId ? [input.customer.taxId] : [] },
		line_items: {
			data: [{
				reference: line.reference,
				amount: line.amountMinor,
				amount_tax: taxMinor,
				tax_breakdown: rate > 0
					? [{
						amount: taxMinor,
						jurisdiction: { country: input.customer.country, display_name: where, level: "country" },
						taxability_reason: "standard_rated",
						tax_rate_details: { display_name: tax, percentage_decimal: String(rate), tax_type: "vat" },
					}]
					: [{
						amount: 0,
						jurisdiction: { country: input.customer.country, display_name: where, level: "country" },
						taxability_reason: "reverse_charge",
						tax_rate_details: null,
					}],
			}],
		},
	};
}

/** Fake deps: one claim, Stripe answering at `rate`, every door call recorded. */
function deps(claims: FeeTaxClaim[], rate: number, where = "United Kingdom", tax = "VAT", taxCode: string | null = TAX_CODE) {
	const calls = { calculated: [] as TaxCalculationInput[], recorded: [] as FeeTaxRecordArgs[], unlocated: [] as string[], failed: [] as string[] };
	const d: FeeTaxDeps = {
		claim: () => Promise.resolve({ tax_code: taxCode, claims }),
		calculate: (input) => {
			calls.calculated.push(input);
			return Promise.resolve(quoteOf(inclusiveCalc(input, rate, where, tax) as never));
		},
		record: (args) => {
			calls.recorded.push(args);
			return Promise.resolve({ state: args.p_tax_minor > 0 ? "recorded" : "not_due" });
		},
		unlocated: (id) => {
			calls.unlocated.push(id);
			return Promise.resolve();
		},
		fail: (id) => {
			calls.failed.push(id);
			return Promise.resolve();
		},
	};
	return { d, calls };
}

test("LG8 step 1: a GB consumer's 12% commission on a £100 release holds its tax inside the £12; the payout is unchanged", async () => {
	const fee = stageFeeFor(10_000, 0, publishedFeeTerms("GBP"));
	assertEquals(fee, 1_200);
	const payout = 10_000 - fee;
	const { d, calls } = deps([claim({ country: "GB", postcode: "EC1A 1BB", city: "London" }, fee)], 20);
	const run = await sweepFeeTaxes(20, d);
	assertEquals(run, { claimed: 1, recorded: 1, notDue: 0, unlocated: 0, failed: 0 });
	const sent = calls.calculated[0];
	assertEquals(sent.taxBehavior, "inclusive", "the fee is sent tax-inclusive");
	assertEquals(sent.lines, [{
		reference: claim({ country: "GB" }).id,
		amountMinor: 1_200,
		taxCode: TAX_CODE,
	}]);
	const rec = calls.recorded[0];
	assertEquals([rec.p_tax_minor, rec.p_rate_percent, rec.p_country, rec.p_reverse_charge], [
		200,
		20,
		"GB",
		false,
	]);
	assert(rec.p_tax_minor < fee, "the tax is a part of the £12, not added to it");
	assertEquals(10_000 - fee, payout, "the payout is still £88");
});

test("LG8: with the switch off nothing is requested, so the job calculates and records nothing", async () => {
	const { d, calls } = deps([], 20);
	const run = await sweepFeeTaxes(20, d);
	assertEquals(run.claimed, 0);
	assertEquals([calls.calculated.length, calls.recorded.length], [0, 0]);
});

test("LG8: with no tax code chosen the job claims nothing and says why", async () => {
	const { d, calls } = deps([claim({ country: "GB" })], 20, "United Kingdom", "VAT", null);
	assertEquals(await sweepFeeTaxes(20, d), { claimed: 0, recorded: 0, notDue: 0, unlocated: 0, failed: 0, skipped: "tax_code_missing" });
	assertEquals(calls.calculated.length, 0);
});

test("LG8: an EU business with a VAT ID is a reverse charge: no tax inside the fee", async () => {
	const { d, calls } = deps([claim({ country: "Ireland", taxId: "IE 6388047V" }, 500, "EUR")], 0, "Ireland");
	const run = await sweepFeeTaxes(20, d);
	assertEquals([run.recorded, run.notDue], [0, 1]);
	assertEquals(calls.calculated[0].customer.taxId, { type: "eu_vat", value: "IE6388047V" });
	const rec = calls.recorded[0];
	assertEquals([rec.p_tax_minor, rec.p_reverse_charge, rec.p_country, rec.p_tax_id], [0, true, "IE", "IE6388047V"]);
});

test("LG8: a US freelancer is located by state and postcode, and the tax is what Stripe returns inside the fee", async () => {
	const { d, calls } = deps([claim({ country: "US", state: "WA", city: "Seattle", postcode: "98109" }, 500, "USD")], 10.55, "Washington", "Sales Tax");
	await sweepFeeTaxes(20, d);
	assertEquals([calls.calculated[0].customer.state, calls.calculated[0].customer.postcode], ["WA", "98109"]);
	assertEquals([calls.recorded[0].p_tax_minor, calls.recorded[0].p_rate_percent], [48, 10.55]);
});

test("LG8: no billing country is unlocated; a Stripe failure backs off and the rest still run", async () => {
	const located = claim({ country: "GB" });
	const lost = { ...claim({ country: null }), id: "33333333-3333-4333-8333-333333333333" };
	const failing = { ...claim({ country: "GB" }), id: "44444444-4444-4444-8444-444444444444" };
	const { d, calls } = deps([lost, failing, located], 20);
	const calculate = d.calculate;
	d.calculate = (input) =>
		input.lines[0].reference === failing.id ? Promise.reject(new Error("stripe down")) : calculate(input);
	const run = await sweepFeeTaxes(20, d);
	assertEquals(run, { claimed: 3, recorded: 1, notDue: 0, unlocated: 1, failed: 1 });
	assertEquals([calls.unlocated, calls.failed], [[lost.id], [failing.id]]);
});

test("LG8: CK4's calculation sends a fee line tax-inclusive, and a checkout line still exclusive", async () => {
	const sent: { line_items: { tax_behavior: string }[] }[] = [];
	const stripe = {
		tax: {
			calculations: {
				create: (params: { line_items: { tax_behavior: string }[] }) => {
					sent.push(params);
					return Promise.resolve(inclusiveCalc(
						{ currency: "GBP", lines: [{ reference: "f", amountMinor: 500, taxCode: TAX_CODE }], customer: { country: "GB", state: "", city: "", postcode: "", line1: "", taxId: null } },
						20,
						"United Kingdom",
						"VAT",
					));
				},
			},
		},
	};
	const request = feeTaxRequest(claim({ country: "GB" }), TAX_CODE)!;
	const quote = await calculateTax(stripe as never, request);
	await calculateTax(stripe as never, { ...request, taxBehavior: undefined });
	assertEquals(sent.map((p) => p.line_items[0].tax_behavior), ["inclusive", "exclusive"]);
	assertEquals([quote.taxMinor, quote.ratePercent], [83, 20]);
	assertEquals(feeTaxRecord(claim({ country: "GB" }), request, quote, TAX_CODE).p_tax_minor, 83);
});

test("LG8: the fee statement names Projective as supplier, pending, and each fee with the tax inside it", () => {
	const text = JSON.stringify(feeStatementBlocks({
		ownerType: "user",
		ownerId: "22222222-2222-4222-8222-222222222222",
		month: "2026-12",
		enabled: true,
		rows: [{
			id: "11111111-1111-4111-8111-111111111111",
			kind: "charge",
			at: "2026-12-01T10:00:00.000Z",
			what: "Logo",
			source: "escrow",
			currency: "GBP",
			feeMinor: 500,
			taxMinor: 83,
			ratePercent: 20,
			jurisdiction: "United Kingdom VAT 20%",
			reverseCharge: false,
			state: "recorded",
		}],
		totals: [{ currency: "GBP", feeMinor: 500, taxMinor: 83, netMinor: 417 }],
	}));
	assert(text.includes("this is not a VAT invoice"));
	assert(text.includes("December 2026"));
	assert(text.includes("United Kingdom VAT 20%"));
	assert(text.includes("£5.00 · £0.83"));
	assert(text.includes("£4.17"));
});
