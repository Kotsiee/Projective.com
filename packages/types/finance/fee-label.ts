import { CLIENT_FEE_BP, CLIENT_FEE_CAP_MINOR, minorFor } from "./fee.ts";
import { displayPrice, formatPercentBp } from "./format.ts";

/**
 * finance fee-label — the client's service fee in words, for the line beside every price that includes
 * it (`finance-model.md` §1.1). Its figures are the fee engine's own (`fee.ts`), so a sentence never
 * states a rate the hold does not charge. A leaf like the two modules it reads, for a client surface
 * that imports it by its own path (`@projective/types/finance/fee-label`).
 */

/** How the fee is worked out: `3.5% of each stage's price, up to £50 a stage`. */
export function clientFeeRule(currency: string): string {
	const rate = `${formatPercentBp(CLIENT_FEE_BP)} of each stage's price`;
	const cap = minorFor(CLIENT_FEE_CAP_MINOR, currency);
	return cap === null ? rate : `${rate}, up to ${displayPrice(cap, currency)} a stage`;
}

/** {@link clientFeeRule} for a fee that is charged; `null` when there is none to explain. */
export function clientFeeNoteFor(feeMinor: number, currency: string): string | null {
	return feeMinor > 0 ? clientFeeRule(currency) : null;
}
