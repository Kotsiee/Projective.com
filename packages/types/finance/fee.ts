/**
 * finance fee — what Projective charges, as a dependency-free leaf (Model 1B-A, Decision #764;
 * `finance-model.md` §1): the seller's stage commission in per-client brackets, the client's service
 * fee, a product sale's commission, the minimums around them, and the ONE truncating rate function they
 * all run through (Decision #187). `checkout.ts` re-exports it, so `@projective/types/finance` still
 * carries every name; a client surface that needs only the fee (the landing's lazy demos) imports this
 * module by its own path (`@projective/types/finance/fee`), so the bundler never keeps the fee inside the
 * shared chunk the checkout schemas live in.
 *
 * The live authority is SQL: `finance.fn_fee_terms` → `finance.fn_stage_fee_minor` at a release,
 * `finance.fn_client_fee_minor` at a hold, `finance.fn_sale_commission_minor` at an order. This module is
 * their mirror for quotes and previews, and every constant below is held to its seeded
 * `security.platform_params` row by `fee.test.ts`. Projective absorbs Stripe's processing costs
 * (Decision #531 (A)): they are never charged to a payer or payee by payment method.
 */

// #region Published figures
/** One commission bracket: its upper bound in minor units (`null` for no bound) and its rate in basis points. */
export type FeeTier = readonly [upperMinor: number | null, rateBp: number];

/**
 * The seller's stage commission at the first bracket — **1200 bp = 12%** (`platform_fee_bp`): the rate a
 * surface quotes before it knows the client, and the flat fallback for a currency
 * {@link PLATFORM_FEE_TIERS} does not list.
 */
export const PLATFORM_FEE_BP = 1200;

/**
 * The seller's stage commission per client (`platform_fee_tiers`): marginal brackets of what this client
 * has already released to this seller in the currency. 12% to £1,000, 10% to £4,000, 8% above.
 */
export const PLATFORM_FEE_TIERS: Readonly<Record<string, readonly FeeTier[]>> = {
	GBP: [[100_000, 1200], [400_000, 1000], [null, 800]],
	USD: [[130_000, 1200], [520_000, 1000], [null, 800]],
	EUR: [[120_000, 1200], [480_000, 1000], [null, 800]],
	CHF: [[110_000, 1200], [440_000, 1000], [null, 800]],
	CAD: [[170_000, 1200], [680_000, 1000], [null, 800]],
	AUD: [[190_000, 1200], [760_000, 1000], [null, 800]],
	SGD: [[170_000, 1200], [680_000, 1000], [null, 800]],
	JPY: [[190_000, 1200], [760_000, 1000], [null, 800]],
	INR: [[11_000_000, 1200], [44_000_000, 1000], [null, 800]],
	ZAR: [[2_300_000, 1200], [9_200_000, 1000], [null, 800]],
	NGN: [[200_000_000, 1200], [800_000_000, 1000], [null, 800]],
	AED: [[470_000, 1200], [1_880_000, 1000], [null, 800]],
};

/** A figure per currency in its minor units, with a `default` for any currency it does not list. */
export type MinorByCurrency = Readonly<Record<string, number>>;

/** The smallest commission on a released share or a product sale (`min_platform_fee_minor`): £1. */
export const MIN_PLATFORM_FEE_MINOR: MinorByCurrency = {
	default: 100,
	GBP: 100,
	USD: 130,
	EUR: 120,
	CHF: 110,
	CAD: 170,
	AUD: 190,
	SGD: 170,
	JPY: 190,
	INR: 11_000,
	ZAR: 2_300,
	NGN: 200_000,
	AED: 470,
};

/** The client's service fee on a stage's price (`client_fee_bp`): 3.5%, added on top and always shown included. */
export const CLIENT_FEE_BP = 350;

/** The most the client's service fee can be on one stage (`client_fee_cap_minor`): £50. */
export const CLIENT_FEE_CAP_MINOR: MinorByCurrency = {
	default: 5_000,
	GBP: 5_000,
	USD: 6_400,
	EUR: 5_900,
	CHF: 5_600,
	CAD: 8_700,
	AUD: 9_700,
	SGD: 8_500,
	JPY: 9_600,
	INR: 530_000,
	ZAR: 120_000,
	NGN: 9_900_000,
	AED: 23_000,
};

/** The lowest price a stage, session or paid revision can be funded at (`min_stage_price_minor`): £5. */
export const MIN_STAGE_PRICE_MINOR: MinorByCurrency = {
	default: 500,
	GBP: 500,
	USD: 640,
	EUR: 590,
	CHF: 560,
	CAD: 870,
	AUD: 970,
	SGD: 850,
	JPY: 960,
	INR: 53_000,
	ZAR: 12_000,
	NGN: 990_000,
	AED: 2_300,
};

/** The smallest card charge (`min_card_payment_minor`): £20. The rest of a smaller purchase stays in the wallet. */
export const MIN_CARD_PAYMENT_MINOR: MinorByCurrency = {
	default: 2_000,
	GBP: 2_000,
	USD: 2_500,
	EUR: 2_300,
	CHF: 2_200,
	CAD: 3_500,
	AUD: 3_900,
	SGD: 3_400,
	JPY: 3_800,
	INR: 210_000,
	ZAR: 46_000,
	NGN: 4_000_000,
	AED: 9_300,
};

/**
 * The smallest withdrawal (`min_withdrawal_minor`, `finance-model.md` §13): £50, and no fee on any. A
 * person's closing wallet may withdraw its whole balance below it; only the database knows which is.
 */
export const MIN_WITHDRAWAL_MINOR: MinorByCurrency = {
	default: 5_000,
	GBP: 5_000,
	USD: 6_500,
	EUR: 6_000,
	CHF: 6_000,
	CAD: 9_000,
	AUD: 10_000,
	SGD: 9_000,
	JPY: 10_000,
	INR: 550_000,
	ZAR: 120_000,
	NGN: 10_000_000,
	AED: 24_000,
};

/** The payment from which Pay by Bank is offered first (`bank_first_minor`): £250. Only these currencies offer it. */
export const BANK_FIRST_MINOR: MinorByCurrency = { GBP: 25_000, EUR: 29_000 };

/** A product sale's marketplace commission: 8% for every seller, whatever their Standing (`finance-model.md` §1.2). */
export const PRODUCT_COMMISSION_BP = 800;

/** The figure `table` sets for `currency`: its own, else the `default`, else `null`. `finance.fn_param_minor`'s rule. */
export function minorFor(table: MinorByCurrency, currency: string): number | null {
	return table[currency.trim().toUpperCase()] ?? table.default ?? null;
}
// #endregion

// #region The seller's commission
/**
 * A rate on a base, in integer minor units, TRUNCATED to the minor unit exactly once — the integer
 * division every SQL fee path runs (`(amount * bp) / 10000`, Decision #187). Defaults to the first
 * bracket's rate. It is one rate on one amount: a stage release is {@link stageFeeFor}, and a product
 * line is {@link saleCommissionFor}, which also know the brackets and the minimum.
 */
export function platformFeeFor(baseMinor: number, feeBp: number = PLATFORM_FEE_BP): number {
	if (baseMinor <= 0 || feeBp <= 0) return 0;
	return Math.floor((baseMinor * feeBp) / 10_000);
}

/** What one client's releases are charged by (`finance.fn_fee_terms`). */
export interface FeeTerms {
	/** Whether the client holds a negotiated flat rate, which replaces the brackets and the minimum. */
	negotiated: boolean;
	/** The smallest commission on a released share, in minor units. */
	minMinor: number;
	tiers: readonly FeeTier[];
}

/** The published terms in a currency; one it has no brackets for is charged {@link PLATFORM_FEE_BP} flat. */
export function publishedFeeTerms(currency: string): FeeTerms {
	return {
		negotiated: false,
		minMinor: minorFor(MIN_PLATFORM_FEE_MINOR, currency) ?? 0,
		tiers: PLATFORM_FEE_TIERS[currency.trim().toUpperCase()] ?? [[null, PLATFORM_FEE_BP]],
	};
}

/** A negotiated client's terms: one flat rate, no minimum. */
export function negotiatedFeeTerms(feeBp: number): FeeTerms {
	return { negotiated: true, minMinor: 0, tiers: [[null, feeBp]] };
}

/** One bracket's part of a release: what fell in it and the rate it was charged at. */
export interface FeeBracketShare {
	amountMinor: number;
	rateBp: number;
}

/**
 * How a release divides over the brackets when this client had already released `positionMinor` to this
 * seller: one entry per bracket it touches, in order.
 */
export function feeBrackets(
	amountMinor: number,
	positionMinor: number,
	terms: FeeTerms,
): FeeBracketShare[] {
	const shares: FeeBracketShare[] = [];
	if (amountMinor <= 0) return shares;
	const from = Math.max(positionMinor, 0);
	const to = from + amountMinor;
	let lower = 0;
	for (const [upper, rateBp] of terms.tiers) {
		const part = Math.min(to, upper ?? to) - Math.max(from, lower);
		if (part > 0) shares.push({ amountMinor: part, rateBp });
		if (upper === null) break;
		lower = upper;
	}
	return shares;
}

/**
 * The seller's commission on releasing `amountMinor` (`finance.fn_stage_fee_minor`): each bracket's rate
 * on the part that falls in it, truncated once, raised to the minimum and never above the amount itself.
 * `positionMinor` is what this client has already released to this seller; `0` is a new client.
 */
export function stageFeeFor(amountMinor: number, positionMinor: number, terms: FeeTerms): number {
	if (amountMinor <= 0) return 0;
	const scaled = feeBrackets(amountMinor, positionMinor, terms)
		.reduce((sum, b) => sum + b.amountMinor * b.rateBp, 0);
	return Math.min(amountMinor, Math.max(terms.minMinor, Math.floor(scaled / 10_000)));
}

/**
 * The ONE rate {@link stageFeeFor} charges an amount at (`finance.fn_stage_fee_bp`), for a label beside
 * the figure; `null` when the amount spans two brackets or pays the minimum, where no single rate is true.
 */
export function stageFeeBp(
	amountMinor: number,
	positionMinor: number,
	terms: FeeTerms,
): number | null {
	const brackets = feeBrackets(amountMinor, positionMinor, terms);
	if (brackets.length !== 1) return null;
	const rateBp = brackets[0].rateBp;
	return stageFeeFor(amountMinor, positionMinor, terms) === platformFeeFor(amountMinor, rateBp)
		? rateBp
		: null;
}

/**
 * A product sale's commission on what the buyer paid for the line (`finance.fn_sale_commission_minor`):
 * 8%, raised to the minimum and never above the sale. A seller with a negotiated rate pays that rate and
 * no minimum.
 */
export function saleCommissionFor(
	paidMinor: number,
	currency: string,
	commissionBp: number = PRODUCT_COMMISSION_BP,
	negotiated = false,
): number {
	if (paidMinor <= 0) return 0;
	const minimum = negotiated ? 0 : minorFor(MIN_PLATFORM_FEE_MINOR, currency) ?? 0;
	return Math.min(paidMinor, Math.max(minimum, platformFeeFor(paidMinor, commissionBp)));
}
// #endregion

// #region The client's service fee
/**
 * The client's service fee on one stage, sitting or seat at `priceMinor` (`finance.fn_client_fee_minor`):
 * 3.5%, truncated, capped per stage. A deadline bonus and a product carry none. Each stage is capped on
 * its own, so a total over several is the sum of their fees, never the fee on their sum.
 */
export function clientFeeFor(priceMinor: number, currency: string): number {
	const fee = platformFeeFor(priceMinor, CLIENT_FEE_BP);
	return Math.min(fee, minorFor(CLIENT_FEE_CAP_MINOR, currency) ?? fee);
}

/**
 * What a buyer pays for work priced at `priceMinor`: the price with the service fee in it. Every price
 * shown to a buyer is this figure (DMCC Act 2024 s.230), with the fee broken out beside it.
 */
export function buyerTotalFor(priceMinor: number, currency: string): number {
	return Math.max(priceMinor, 0) + clientFeeFor(priceMinor, currency);
}

/** How much of a held service fee a released share of the price earns (`finance.fn_client_fee_earned`). */
export function clientFeeEarned(
	clientFeeMinor: number,
	shareMinor: number,
	priceMinor: number,
): number {
	if (priceMinor <= 0 || clientFeeMinor <= 0) return 0;
	return Math.floor((clientFeeMinor * Math.min(Math.max(shareMinor, 0), priceMinor)) / priceMinor);
}

/** The lowest price work can be funded at in a currency, or `null` when none is set. */
export function minStagePriceFor(currency: string): number | null {
	return minorFor(MIN_STAGE_PRICE_MINOR, currency);
}

/** What a card is charged to cover `dueMinor`: the amount, or the card minimum when that is more. */
export function cardChargeFor(dueMinor: number, currency: string): number {
	if (dueMinor <= 0) return 0;
	return Math.max(dueMinor, minCardPaymentFor(currency));
}

/** The smallest card charge in a currency, or 0 when none is set: a top-up below it is refused. */
export function minCardPaymentFor(currency: string): number {
	return minorFor(MIN_CARD_PAYMENT_MINOR, currency) ?? 0;
}

/** The smallest withdrawal in a currency, or 0 when none is set. */
export function minWithdrawalFor(currency: string): number {
	return minorFor(MIN_WITHDRAWAL_MINOR, currency) ?? 0;
}

/** Whether a payment is large enough that Pay by Bank is offered before a card. */
export function isBankFirst(amountMinor: number, currency: string): boolean {
	const from = BANK_FIRST_MINOR[currency.trim().toUpperCase()];
	return from !== undefined && amountMinor >= from;
}
// #endregion
