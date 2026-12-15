import { toMinorUnits } from "@projective/types/finance";
import { lowestActivePrice, serviceBuyerPrice } from "@projective/types/explore";
import type { ProfileItem, ProjectItem, ServiceItem } from "../types/explore-types.ts";

/**
 * Explore — client-side price DISPLAY helpers.
 *
 * Every figure leaves here STRUCTURED — integer minor units plus the currency they are quoted in — so
 * the surface renders it through `MoneyView` and follows the viewer's display currency. Nothing here
 * formats a currency symbol for the reader: a figure printed in its origin money beside a converted one
 * is two prices for one thing.
 *
 * A service's figure is the total a buyer pays, with the service fee in it (`serviceBuyerPrice`, the same
 * derivation the server sorts and filters on), and the fee travels beside it so a surface can break it out.
 *
 * A freelancer has no stored rate: their floor is derived from their active linked-service prices,
 * with statistical outliers trimmed by `lowestActivePrice` (`@projective/types/explore`), the same
 * fenced floor the backend sorts and filters on.
 */

/** One structured money figure — integer minor units plus the currency it is quoted in. */
export interface PriceAmount {
	minor: number;
	currency: string;
}

/**
 * A freelancer's fenced floor as structured money, or `null` when they have no active services or
 * their services span more than one currency (`serviceCurrency` absent) — a floor across currencies
 * is not a price.
 */
export function freelancerFloorAmount(item: ProfileItem): PriceAmount | null {
	if (!item.servicePrices?.length || !item.serviceCurrency) return null;
	const low = lowestActivePrice(item.servicePrices);
	const minor = low === null ? null : toMinorUnits(low, item.serviceCurrency);
	return minor === null ? null : { minor, currency: item.serviceCurrency };
}

/** A project's escrow budget as structured money, or `null` when the brief carries none. */
export function projectBudgetAmount(item: ProjectItem): PriceAmount | null {
	return typeof item.budgetMinor === "number"
		? { minor: item.budgetMinor, currency: item.currency ?? "USD" }
		: null;
}

/**
 * A service's price to a buyer as STRUCTURED amounts: {@link serviceBuyerPrice} split into the figures a
 * surface renders and the service fee inside the first of them. `null` when the item carries no structured
 * price (a fixture without `priceMinor`, a "Contact us" listing), so the caller falls back to the formatted
 * string rather than to a fabricated zero.
 */
export function servicePriceParts(
	item: ServiceItem,
): { from: PriceAmount; to: PriceAmount | null; fee: PriceAmount | null; unit?: string } | null {
	const price = serviceBuyerPrice(item);
	if (!price) return null;
	const { from, to, unit } = price;
	return {
		from: { minor: from.minor, currency: from.currency },
		to: to && { minor: to.minor, currency: to.currency },
		fee: from.feeMinor > 0 ? { minor: from.feeMinor, currency: from.currency } : null,
		unit,
	};
}

/**
 * The per-unit noun a service card prints under its figure — `/ ticket`, `/ session`, `/ seat`.
 *
 * Every delivery model gets one, including the two that quote a single total. A figure with no unit
 * beside it is read as "the price", and for a One-Off that is exactly right, so the unit says
 * `/ project` and confirms it rather than leaving the reader to infer it from the absence of a word.
 */
const SERVICE_UNITS: Record<string, string> = {
	"Pipeline": "ticket",
	"Session": "session",
	"Group Session": "seat",
	"One-Off": "project",
	"Direct Deliverable": "deliverable",
};

/** One service's price line: the starting figure, its unit, and whether the figure is a FLOOR. */
export interface ServiceStartingPrice {
	/** The structured amount to render through `MoneyView`, or `null` for a listing with no figure. */
	amount: PriceAmount | null;
	/** The service fee inside {@link amount}; `null` when there is none. */
	fee: PriceAmount | null;
	/** The pre-formatted fallback string, for a listing that carries no structured minor units. */
	fallback: string;
	/** The per-unit noun, without the leading slash. */
	unit?: string;
	/**
	 * True when the underlying price is a RANGE and this is only its low end, so the figure must be
	 * announced as a floor ("From £120.00"). False when the figure is the whole price — a One-Off
	 * quoted at £150 is £150, and prefixing it with "From" would invent an open-ended cost the seller
	 * never offered.
	 */
	isFloor: boolean;
}

/**
 * The STARTING rate a service displays — one figure, never a range. The card and the search drawer
 * both render this, so the two cannot disagree about what a service costs; the full Pipeline range
 * stays on `/view/[id]`, where the stage ledger explains what moves it.
 */
export function serviceStartingPrice(item: ServiceItem): ServiceStartingPrice {
	const parts = servicePriceParts(item);
	// The parts' own unit when they name one (`hour` for a listing sold by the hour), else the model's.
	const unit = parts?.unit ?? SERVICE_UNITS[item.serviceType];
	return {
		amount: parts?.from ?? null,
		fee: parts?.fee ?? null,
		fallback: item.price,
		unit,
		isFloor: !!parts?.to,
	};
}
