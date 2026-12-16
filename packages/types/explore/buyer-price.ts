import { buyerTotalFor, clientFeeFor } from "../finance/fee.ts";
import { toMinorUnits } from "../finance/wallet.ts";
import type { ServiceItem } from "./items.ts";

/**
 * explore.buyer-price — what a buyer pays for a service, the ONE derivation every price shown to one reads
 * (DMCC Act 2024 s.230, Decision #764): the card, the search drawer, `/view`, the price sort and the price
 * filter. A listing stores its seller's price; a buyer is always shown that price with the client's service
 * fee in it, and the fee beside it. A product carries no service fee, so its price is its total.
 */

// #region Shapes
/** A total in minor units of `currency`, and the service fee inside it. */
export interface BuyerPrice {
	minor: number;
	feeMinor: number;
	currency: string;
}

/** A service's price to a buyer, and the unit it is charged per. */
export interface ServiceBuyerPrice {
	price: BuyerPrice;
	/** The per-unit noun; absent when the figure is the whole engagement. */
	unit?: "ticket" | "session" | "hour" | "seat" | "hour per seat";
	/** Whether {@link price} is only the lowest of several, so it must read as "From". */
	isFloor: boolean;
}
// #endregion

// #region Derivation
/** The total a buyer pays for one stage, sitting or seat at `priceMinor`, with the fee inside it. */
export function buyerPriceOf(priceMinor: number, currency: string): BuyerPrice {
	return {
		minor: buyerTotalFor(priceMinor, currency),
		feeMinor: clientFeeFor(priceMinor, currency),
		currency,
	};
}

/**
 * A service's price to a buyer, by engagement model:
 *
 * - **Pipeline**: billed per ticket, at its stage's one price; a floor when its stages cost different amounts.
 * - **Session** / **Group Session**: one sitting, or one seat. Sold by the hour (SC10), one hour of it.
 * - **One-Off** / **Direct Deliverable**: the whole engagement. Each milestone's fee is capped on its own,
 *   so the fee is the item's `serviceFeeMinor` where it sells in milestones.
 *
 * `null` when the item carries no structured price.
 */
export function serviceBuyerPrice(
	item: Pick<
		ServiceItem,
		| "serviceType"
		| "ticketPrice"
		| "ticketPriceVaries"
		| "sessionPrice"
		| "sessionPricingUnit"
		| "priceMinor"
		| "serviceFeeMinor"
		| "currency"
	>,
): ServiceBuyerPrice | null {
	const currency = item.currency ?? "USD";
	// The per-unit prices are MAJOR units, scaled by the currency's own exponent and never a fixed `× 100`.
	const price = (major: number): BuyerPrice =>
		buyerPriceOf(toMinorUnits(major, currency) ?? 0, currency);

	if (item.serviceType === "Pipeline" && item.ticketPrice) {
		return {
			price: price(item.ticketPrice),
			unit: "ticket",
			isFloor: item.ticketPriceVaries === true,
		};
	}
	const hourly = item.sessionPricingUnit === "per_hour";
	if (item.serviceType === "Session" && item.sessionPrice) {
		return {
			price: price(item.sessionPrice),
			unit: hourly ? "hour" : "session",
			isFloor: false,
		};
	}
	if (item.serviceType === "Group Session" && item.sessionPrice) {
		return {
			price: price(item.sessionPrice),
			unit: hourly ? "hour per seat" : "seat",
			isFloor: false,
		};
	}
	if (typeof item.priceMinor !== "number") return null;
	const feeMinor = item.serviceFeeMinor ?? clientFeeFor(item.priceMinor, currency);
	return { price: { minor: item.priceMinor + feeMinor, feeMinor, currency }, isFloor: false };
}
// #endregion
