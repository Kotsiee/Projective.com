/**
 * finance format — money and rate PRESENTATION as a dependency-free leaf: the minor-unit exponent,
 * the default locale, {@link formatMoney}, {@link displayPrice} and {@link formatPercentBp}. One home
 * for each (Decision #338, ruling P5 (e) = Decision #341 flag (n)): `wallet.ts` re-exports the
 * exponent and `formatMoney`, so `@projective/types/finance` still carries every name, and
 * `@projective/ui`'s currency store imports this module by its own path
 * (`@projective/types/finance/format`), so every `MoneyView` formats with the same function without
 * pulling Zod or the finance schemas into a client bundle (the `fee.ts` pattern).
 *
 * Presentation ONLY: nothing here computes a balance, a fee or a split.
 */

// #region Exponent and locale
/**
 * Minor-unit exponent per currency (ISO 4217), every code not at 2: THE list (FA C10, Decision #435).
 * `finance.fn_currency_exponent` (`00001200`) holds the same one, and `currency.contract.test.ts` pins
 * the two to each other over every three-letter code.
 */
const CURRENCY_EXPONENT: Readonly<Record<string, number>> = Object.freeze({
	BIF: 0,
	CLP: 0,
	DJF: 0,
	GNF: 0,
	ISK: 0,
	JPY: 0,
	KMF: 0,
	KRW: 0,
	PYG: 0,
	RWF: 0,
	UGX: 0,
	UYI: 0,
	VND: 0,
	VUV: 0,
	XAF: 0,
	XOF: 0,
	XPF: 0,
	BHD: 3,
	IQD: 3,
	JOD: 3,
	KWD: 3,
	LYD: 3,
	OMR: 3,
	TND: 3,
});

/** The minor-unit exponent for a currency (default 2), read case-blind and trimmed, as SQL reads it. */
export function currencyExponent(code: string): number {
	return CURRENCY_EXPONENT[(code ?? "").trim().toUpperCase()] ?? 2;
}

/** The fallback locale when a viewer has no resolved `org.user_preferences.locale`. */
export const DEFAULT_LOCALE = "en-GB";
// #endregion

// #region Money
/**
 * Format a minor-unit amount in a currency for the viewer's locale via `Intl.NumberFormat`, always at
 * the currency's own number of decimals. Deterministic given `(minor, currency, locale)`, so SSR and
 * a hydrated island paint the same bytes. An unknown code falls back to a plain number with the code
 * appended rather than throwing: "1,234.00 XYZ" is readable, a throw takes the page down.
 */
export function formatMoney(minor: number, code: string, locale = DEFAULT_LOCALE): string {
	const exp = currencyExponent(code);
	const major = minor / 10 ** exp;
	try {
		return new Intl.NumberFormat(locale, {
			style: "currency",
			currency: code.toUpperCase(),
			minimumFractionDigits: exp,
			maximumFractionDigits: exp,
		}).format(major);
	} catch {
		return `${major.toFixed(exp)} ${(code ?? "").toUpperCase()}`;
	}
}

/**
 * Minor units as a card's price text (`$4,800`, `$99.50`, `¥5,000`): whole amounts drop the decimals
 * and fractional ones keep the currency's own, in a fixed `en-US` locale so the server render and a
 * client refetch agree. The figure is never rounded: a $74.25 ticket reads `$74.25`, the amount it
 * is charged.
 */
export function displayPrice(minor: number, currency: string): string {
	const exponent = currencyExponent(currency);
	const whole = minor % 10 ** exponent === 0;
	const amount = minor / 10 ** exponent;
	try {
		return new Intl.NumberFormat("en-US", {
			style: "currency",
			currency,
			minimumFractionDigits: whole ? 0 : exponent,
			maximumFractionDigits: whole ? 0 : exponent,
		}).format(amount);
	} catch {
		return `${amount.toFixed(whole ? 0 : exponent)} ${currency}`;
	}
}
// #endregion

// #region Percentages
/**
 * Basis points as a percentage in a sentence or a label: `500` → `"5%"`, `450` → `"4.5%"`,
 * `3333` → `"33.33%"`. Exact, because a whole number of basis points has at most two decimals as a
 * percentage, and trailing zeros are dropped. A split editor that needs fixed columns uses
 * `formatSplitPercent` (`@projective/ui/fields`, `"42.50%"`) instead.
 */
export function formatPercentBp(bp: number): string {
	return `${Math.round(bp) / 100}%`;
}
// #endregion
