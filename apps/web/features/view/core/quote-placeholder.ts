import type { LedgerPrice } from "./conversion-ledger.ts";

/**
 * The "Rough budget" field's placeholder: the listing's current price as a bare figure in the field's
 * own currency (the field draws the symbol) — the floor's figure when that price is a range's floor.
 * A listing priced on request, or in another currency, returns `undefined`, so the field shows its
 * own zero. Always a figure, never a word (Decision #776): the field's hint says what it is for.
 */
export function quotePlaceholder(
	price: LedgerPrice,
	currency: string,
	locale?: string,
): string | undefined {
	const amount = price.amount;
	if (!amount || amount.currency.toUpperCase() !== currency.toUpperCase()) return undefined;
	const digits = new Intl.NumberFormat(locale, { style: "currency", currency }).resolvedOptions()
		.maximumFractionDigits ?? 2;
	return new Intl.NumberFormat(locale, {
		minimumFractionDigits: digits,
		maximumFractionDigits: digits,
	}).format(amount.minor / 10 ** digits);
}
