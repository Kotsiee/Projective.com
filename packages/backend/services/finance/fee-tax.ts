import { countryCodeOf, type FeeTaxClaim } from "@projective/types/finance";
import { type TaxCalculationInput, type TaxCustomer, taxIdOf, type TaxQuote } from "./checkout-tax.ts";

/**
 * fee-tax — the pure half of {@link FeeTaxBackendService} (LEGAL_COMPLIANCE LG8, Decisions #626,
 * #649): the Stripe Tax request for one claimed fee, and what the record door takes from Stripe's
 * answer. The fee is TAX-INCLUSIVE (#626 (A)): it is sent as one line with `tax_behavior: inclusive`, so
 * Stripe returns the tax already inside it and the fee (and so the payout) never changes. The customer
 * is the fee's payer (the payee of a release, or a product's seller) at their billing address, with a
 * business's VAT ID for a reverse charge. No I/O.
 */

/** The customer as Stripe Tax locates them, or `null` with no billing country (the fee is unlocated). */
export function feeTaxCustomer(claim: FeeTaxClaim): TaxCustomer | null {
	const country = countryCodeOf(claim.customer.country);
	if (!country) return null;
	return {
		country,
		state: claim.customer.state?.trim() ?? "",
		city: claim.customer.city?.trim() ?? "",
		postcode: claim.customer.postcode?.trim() ?? "",
		line1: claim.customer.line1?.trim() ?? "",
		taxId: taxIdOf(country, claim.customer.taxId),
	};
}

/**
 * The one calculation for a claimed fee: its whole amount as one tax-inclusive line under the tax code
 * in force. `null` when the customer cannot be located.
 */
export function feeTaxRequest(claim: FeeTaxClaim, taxCode: string): TaxCalculationInput | null {
	const customer = feeTaxCustomer(claim);
	if (!customer) return null;
	return {
		currency: claim.currency.toUpperCase(),
		lines: [{ reference: claim.id, amountMinor: claim.fee_minor, taxCode }],
		customer,
		taxBehavior: "inclusive",
	};
}

/** The arguments of `finance.record_fee_tax` for one claim, from what Stripe Tax answered. */
export interface FeeTaxRecordArgs {
	p_id: string;
	p_tax_minor: number;
	p_rate_percent: number | null;
	p_jurisdiction: string | null;
	p_reverse_charge: boolean;
	p_calculation_ref: string | null;
	p_country: string;
	p_tax_id: string | null;
	p_tax_code: string;
}

/**
 * What the record door is told: the tax inside the fee (never more than the fee: an inclusive tax is
 * part of it), its rate, what it is, a reverse charge, the calculation, and where the customer was.
 */
export function feeTaxRecord(
	claim: FeeTaxClaim,
	request: TaxCalculationInput,
	quote: TaxQuote,
	taxCode: string,
): FeeTaxRecordArgs {
	const tax = Math.max(0, Math.min(quote.lines[claim.id]?.tax ?? quote.taxMinor, claim.fee_minor));
	return {
		p_id: claim.id,
		p_tax_minor: tax,
		p_rate_percent: tax > 0 ? quote.ratePercent ?? null : null,
		p_jurisdiction: quote.jurisdiction,
		p_reverse_charge: quote.reverseCharge,
		p_calculation_ref: quote.calculationRef || null,
		p_country: request.customer.country,
		p_tax_id: request.customer.taxId?.value ?? null,
		p_tax_code: taxCode,
	};
}

/** The fee, the tax inside it and what Projective keeps, as one statement line reads them. */
export function feeTaxParts(feeMinor: number, taxMinor: number): { fee: number; tax: number; net: number } {
	return { fee: feeMinor, tax: taxMinor, net: feeMinor - taxMinor };
}
