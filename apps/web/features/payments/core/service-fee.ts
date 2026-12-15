import type { FundingCharge } from "@projective/types/finance";
import { minStagePriceFor } from "@projective/types/finance/fee";
import { displayPrice } from "@projective/types/finance/format";

/**
 * service-fee — what a funding surface says beside an amount that includes the client's service fee, and
 * the two limits a funding meets (`finance-model.md` §1): the smallest card payment and the lowest price
 * work can be funded at. Every figure is the server's or the fee engine's own, so no surface states a
 * number of its own. Pure and free of Zod, so an island may import it.
 */

// #region The card minimum
/**
 * What a card is charged when the amount due is below the smallest card payment, and where the rest
 * goes; `null` when the card is charged exactly the amount due.
 */
export function cardMinimumLine(
	funding: Pick<FundingCharge, "cardCharge" | "cardRemainder">,
): string | null {
	const { cardCharge, cardRemainder } = funding;
	return cardRemainder
		? `${cardCharge.display} is the smallest card payment, so that is what your card is charged. The other ${cardRemainder.display} stays in your wallet.`
		: null;
}
// #endregion

// #region The lowest price
/** Whether a price can be set but never funded: above nothing and below the lowest price work starts at. */
export function belowMinimumPrice(
	priceMinor: number | null | undefined,
	currency: string,
): boolean {
	const minimum = minStagePriceFor(currency);
	return minimum !== null && typeof priceMinor === "number" && priceMinor > 0 &&
		priceMinor < minimum;
}

/**
 * The note under a price that is below the lowest price work can be funded at, said where the price is
 * set or shown, before anyone tries to pay it; `null` for any other price, an unset one included.
 */
export function belowMinimumNote(
	priceMinor: number | null | undefined,
	currency: string,
	what = "stage",
): string | null {
	const minimum = minStagePriceFor(currency);
	if (minimum === null || !belowMinimumPrice(priceMinor, currency)) return null;
	return `The lowest price a ${what} can be funded at is ${displayPrice(minimum, currency)}.`;
}
// #endregion
