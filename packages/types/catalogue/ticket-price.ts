/** What a ticket of a Pipeline costs ({@link cheapestTicketPrice}). */
export interface TicketPrice {
	/** The cheapest stage's price in minor units, or `null` while nothing is priced. */
	minor: number | null;
	/** Whether the stages cost different amounts, so the price reads "From". */
	varies: boolean;
}

/**
 * What one ticket of a Pipeline costs: the cheapest of its stages, each at its own price or else the
 * listing's baseline ticket, and whether they differ (one still unpriced counts as differing). Every
 * ticket in a stage costs the same (Decision #769). With no priced stage it is the baseline. All figures
 * are minor units.
 */
export function cheapestTicketPrice(
	stagePrices: readonly (number | null)[],
	baseline: number | null,
): TicketPrice {
	const prices = stagePrices.map((price) => price ?? baseline);
	const priced = prices.filter((price): price is number => price !== null && price > 0);
	if (priced.length === 0) return { minor: baseline, varies: false };
	const minor = Math.min(...priced);
	return { minor, varies: prices.some((price) => price !== minor) };
}
