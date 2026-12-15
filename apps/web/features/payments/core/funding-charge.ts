import type { FundingCharge } from "@projective/types/finance";

/**
 * funding-charge — what a funding dialog says about the currency it charges in (Decision #436), from
 * the server's `FundingCharge` and nothing else: every figure and label is the server's, so the
 * board's Fund stage and the review's Buy a revision word one quote the same way as the checkout.
 */

/** The lines under a funding's charge, and the other currency it may be paid in. */
export interface FundingConversion {
	/** `Listed at €90.00 EUR at 1 GBP = 1.17 EUR`: the escrow's own amount and the rate. */
	listed: string | null;
	/** `Includes the 2.5% conversion fee: £1.92` in the quote's own words and rate, or that there is none. */
	margin: string | null;
	/** The currency the payer may pay in instead, with the label that offers it. */
	switchTo: { currency: string; label: string } | null;
	/** Why paying in their own currency is not possible now, when the server said why. */
	reason: string | null;
}

/**
 * Whether a funding commit was refused because the converted figure moved since it was shown
 * (`details.reason === "price_changed"`, Decision #730): the dialog re-reads the charge and restates it
 * for a second press.
 */
export function rateMoved(details: unknown): boolean {
	return typeof details === "object" && details !== null &&
		(details as { reason?: unknown }).reason === "price_changed";
}

/** How a funding dialog may pay: from the payer's wallet, or by card. */
export type FundingMethod = "wallet" | "card";

/**
 * The methods a funding dialog offers, the primary first (`PaidRevisionPayDialog`). The wallet only
 * when the server's `walletCovers` says its Available covers the charge, judged in the charge's own
 * currency (O·WP6, audit L-20; Decision #338 P5 (e)); the card always, since a card payment tops the
 * same wallet up. With no charge read, or no flag on it, the wallet is not offered: it fails closed,
 * and the funding door asks the wallet again at commit either way.
 */
export function fundingMethods(funding: FundingCharge | null): FundingMethod[] {
	return funding?.walletCovers === true ? ["wallet", "card"] : ["card"];
}

/** The conversion lines for one funding: none when it is charged in the project's own currency. */
export function fundingConversionOf(funding: FundingCharge): FundingConversion {
	const quote = funding.charge.quote;
	const { payIn } = funding;
	const twoCurrencies = payIn.billing !== payIn.order;
	const other = payIn.selected === payIn.billing ? payIn.order : payIn.billing;
	return {
		listed: quote
			? `Listed at ${funding.listed.display} ${funding.listed.currency} at ${quote.rateLabel}`
			: null,
		margin: quote
			? quote.marginBp > 0
				? `Includes the ${quote.marginLabel}: ${quote.margin.display}`
				: quote.marginLabel
			: null,
		switchTo: twoCurrencies && payIn.conversion
			? { currency: other, label: `Pay in ${other} instead` }
			: null,
		reason: twoCurrencies && !payIn.conversion ? payIn.reason : null,
	};
}
