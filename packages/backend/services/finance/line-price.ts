import { clientFeeFor, displayPrice, minStagePriceFor } from "@projective/types/finance";

/**
 * line-price — what one basket line costs, in its OWN currency: the price its listing or ticket states
 * today, and the client's service fee on it (Decision #764). Work is held in escrow one stage, milestone,
 * sitting or seat booking at a time, and each hold carries its own capped fee, so a line's fee is the sum
 * over its holds and never the fee on their sum: the figure `finance.place_wallet_order` charges.
 */
export interface LinePrice {
	/** The line's price with any deadline bonus, WITHOUT the service fee: what the door checks as a unit. */
	minor: number;
	currency: string;
	/** The client's service fee on it; zero on a product. */
	clientFeeMinor: number;
	/** The smallest single price it holds in escrow; `null` on a product, which holds nothing. */
	lowestHoldMinor: number | null;
}

/** A line that holds each of `prices` in an escrow of its own, beside any deadline `bonus` (which carries no fee). */
export function heldPrice(prices: readonly number[], currency: string, bonus = 0): LinePrice {
	return {
		minor: prices.reduce((sum, p) => sum + p, 0) + bonus,
		currency,
		clientFeeMinor: prices.reduce((sum, p) => sum + clientFeeFor(p, currency), 0),
		lowestHoldMinor: prices.length > 0 ? Math.min(...prices) : null,
	};
}

/** A product's price: nothing is held, so it carries no service fee. */
export function productPrice(minor: number, currency: string): LinePrice {
	return { minor, currency, clientFeeMinor: 0, lowestHoldMinor: null };
}

/** The lowest price work can be bought at, in words (`finance.fn_assert_min_stage_price`'s refusal). */
export function belowMinimumSentence(currency: string): string {
	return `Work starts at ${
		displayPrice(minStagePriceFor(currency) ?? 0, currency)
	} a stage, and this is priced below that.`;
}

/** Why a priced line cannot be bought at its price, or `null`: each thing it holds has a lowest price. */
export function priceRefusal(price: LinePrice | null): string | null {
	if (!price || price.lowestHoldMinor === null) return null;
	const minimum = minStagePriceFor(price.currency) ?? 0;
	return price.lowestHoldMinor < minimum ? belowMinimumSentence(price.currency) : null;
}
