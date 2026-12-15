import { buyerTotalFor, clientFeeFor } from "../finance/fee.ts";
import { toMinorUnits } from "../finance/wallet.ts";
import { pipelineTicketSpan, type ServiceItem } from "./items.ts";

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

/** A service's price to a buyer: the figure it starts at, its top when it is a range, and its unit. */
export interface ServiceBuyerPrice {
	from: BuyerPrice;
	to: BuyerPrice | null;
	/** The per-unit noun; absent when the figure is the whole engagement. */
	unit?: "ticket" | "session" | "hour" | "seat" | "hour per seat";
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
 * - **Pipeline**: billed per ticket. Sold at tiered intensity, `from` is the Low-intensity total and `to`
 *   the High-intensity one (PRODUCT_SPEC §The Weighting Engine); sold at one fixed intensity there is no `to`.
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
		| "tieredIntensity"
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

	const span = item.serviceType === "Pipeline" && item.ticketPrice
		? pipelineTicketSpan(item)
		: null;
	if (span) {
		return {
			from: price(span.low),
			to: span.high > span.low ? price(span.high) : null,
			unit: "ticket",
		};
	}
	const hourly = item.sessionPricingUnit === "per_hour";
	if (item.serviceType === "Session" && item.sessionPrice) {
		return { from: price(item.sessionPrice), to: null, unit: hourly ? "hour" : "session" };
	}
	if (item.serviceType === "Group Session" && item.sessionPrice) {
		return { from: price(item.sessionPrice), to: null, unit: hourly ? "hour per seat" : "seat" };
	}
	if (typeof item.priceMinor !== "number") return null;
	const feeMinor = item.serviceFeeMinor ?? clientFeeFor(item.priceMinor, currency);
	return { from: { minor: item.priceMinor + feeMinor, feeMinor, currency }, to: null };
}
// #endregion
