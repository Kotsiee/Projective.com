import type { ListingMetrics, ListingPricing } from "../catalogue/catalogue.ts";
import { coverOf, type ListingMediaSlot } from "../catalogue/media.ts";
import type { ListingOffer } from "../catalogue/offer.ts";
import { aspectRatioOf } from "../files/aspect.ts";
import { clientFeeFor } from "../finance/fee.ts";
import { displayPrice } from "../finance/format.ts";
import { toMajorUnits, toMinorUnits } from "../finance/wallet.ts";
import type { ExploreOwner, ProductItem, ServiceItem, ServiceType, SkillRef } from "./items.ts";

/**
 * explore.listing-card — the ONE mapping from a catalogue listing to the discovery card item.
 *
 * `/explore`, `/view`, the landing showcase and the seller workspace's live card all render a listing
 * through the real `ServiceCard` / `ProductCard`. They used to build that item twice: the explore
 * assembler from database rows, the workspace from the edited `ListingDetail`. Two mappings drift (a
 * pound listing previewed in dollars, a cover that was not slot 1), so both now call
 * {@link listingCardItem} with a {@link ListingCardSource}. `ListingDetail` satisfies the source as it
 * is; the explore assembler builds one from its rows.
 */

// #region Source
/** One showcase slot, as much of it as a card reads. */
export type ListingCardMedia = Pick<
	ListingMediaSlot,
	"position" | "kind" | "src" | "placeholder" | "width" | "height"
>;

/**
 * The minimal structural input a card is drawn from. Prices are MAJOR units in `currency`, as the
 * workspace edits them.
 */
export interface ListingCardSource {
	/** The listing's address: its subject's slug (`svc-…` / `prd-…`). */
	id: string;
	kind: "product" | "service";
	/** The delivery model; `null` for a product, or a service whose model is not chosen yet. */
	serviceType: ServiceType | null;
	title: string;
	owner: ExploreOwner;
	skills: SkillRef[];
	descriptionText: string;
	media: readonly ListingCardMedia[];
	category: string;
	delivery: string;
	currency: string;
	pricing: Pick<
		ListingPricing,
		"amount" | "ticketPrice" | "sessionPrice" | "freeRevisions" | "extraRevisionPrice"
	>;
	metrics: Pick<ListingMetrics, "avgRating" | "ratingCount">;
	/** The delivery time in days; a workspace listing's is read off its offer ({@link offerTurnaroundDays}). */
	turnaroundDays?: number | null;
	/**
	 * A One-Off's milestone prices, or a Pipeline's own stage prices, in minor units; a workspace
	 * listing's are read off its offer instead.
	 */
	stagePrices?: readonly (number | null)[];
	/** A session listing sold by the hour (`service_blueprints.pricing_unit`, SC10). */
	perHour?: boolean;
	/** A workspace listing's offer. */
	offer?: ListingOffer;
	updatedAt: string;
	/** When the listing first went live (else when it was created); the card's "Newest" key. */
	listedAt?: string;
	/** A product's masonry cell weight. */
	span?: 1 | 2 | 3;
}
// #endregion

// #region Money
/** Minor units as the card's display string: the one formatter, `finance/format.ts`. */
export { displayPrice };

/** The string a card shows when the listing has no fixed price yet. */
export const UNPRICED_LABEL = "Set a price";
// #endregion

// #region Adapter
/** Whether a session listing sells by the hour: the source says so, else its workspace offer does. */
function perHourOf(source: ListingCardSource): boolean {
	if (source.perHour !== undefined) return source.perHour;
	const offer = source.offer;
	return (offer?.archetype === "session" || offer?.archetype === "cohort") &&
		offer.pricingUnit === "per_hour";
}

/**
 * A Pipeline's delivery time in days: its stages' own added up, since they run one after another. `null`
 * unless every stage states one — a partial sum would promise less than the seller does.
 */
export function stagesTurnaroundDays(
	stages: readonly { turnaroundDays?: number | null }[],
): number | null {
	let days = 0;
	for (const stage of stages) {
		if (!stage.turnaroundDays) return null;
		days += stage.turnaroundDays;
	}
	return days || null;
}

/** The delivery time a workspace listing's offer states, in days, or `null`. */
export function offerTurnaroundDays(offer: ListingOffer | undefined): number | null {
	if (offer?.archetype === "one_off") {
		return offer.turnaroundDays ?? stagesTurnaroundDays(offer.milestones);
	}
	return offer?.archetype === "pipeline" ? stagesTurnaroundDays(offer.stages) : null;
}

/** The prices the listing's milestones or stages state for themselves, in minor units. */
function stagePricesOf(source: ListingCardSource): readonly (number | null)[] {
	if (source.stagePrices) return source.stagePrices;
	const offer = source.offer;
	const stages = offer?.archetype === "one_off"
		? offer.milestones
		: offer?.archetype === "pipeline"
		? offer.stages
		: [];
	return stages.map((stage) => stage.priceCents ?? null);
}

/**
 * What one ticket of a Pipeline costs: the cheapest of its stages, each at its own price or else the
 * listing's baseline ticket, and whether the stages differ (one still unpriced counts as differing). A
 * Pipeline with no stages yet reads its baseline.
 */
function ticketPriceOf(
	source: ListingCardSource,
	currency: string,
): Pick<ServiceItem, "ticketPrice" | "ticketPriceVaries"> {
	const baseline = source.pricing.ticketPrice ?? undefined;
	if (source.serviceType !== "Pipeline") return { ticketPrice: baseline };
	const baselineMinor = toMinorUnits(baseline ?? null, currency);
	const prices = stagePricesOf(source).map((price) => price ?? baselineMinor);
	const priced = prices.filter((price): price is number => price !== null && price > 0);
	if (priced.length === 0) return { ticketPrice: baseline };
	const lowest = Math.min(...priced);
	return {
		ticketPrice: toMajorUnits(lowest, currency) ?? baseline,
		...(prices.some((price) => price !== lowest) ? { ticketPriceVaries: true as const } : {}),
	};
}

/**
 * The service fee on a One-Off sold in several milestones: each is held on its own, so each fee is capped
 * on its own. `undefined` when it is not sold that way, or a milestone has no price yet.
 */
function milestoneFeeOf(source: ListingCardSource, currency: string): number | undefined {
	if (source.serviceType !== "One-Off") return undefined;
	const prices = stagePricesOf(source);
	if (prices.length < 2 || prices.some((price) => !price)) return undefined;
	return prices.reduce<number>((sum, price) => sum + clientFeeFor(price ?? 0, currency), 0);
}

/**
 * The discovery card item for a listing. Pure: the same source always yields the same item, which is
 * what lets the workspace promise its live card is the card buyers see.
 *
 * Never invents: an unpriced listing carries no `priceMinor`, a listing without reviews no rating,
 * and a listing without a slot-1 still no media.
 */
export function listingCardItem(source: ListingCardSource): ServiceItem | ProductItem {
	const currency = source.currency.toUpperCase();
	const amountMinor = source.pricing.amount > 0
		? toMinorUnits(source.pricing.amount, currency) ?? undefined
		: undefined;
	const cover = coverOf(source.media);
	const rating = source.metrics.ratingCount > 0
		? {
			asHelper: {
				value: Math.round(source.metrics.avgRating * 10) / 10,
				count: source.metrics.ratingCount,
			},
		}
		: undefined;
	const serviceFeeMinor = source.kind === "service" ? milestoneFeeOf(source, currency) : undefined;
	const feeMinor = source.kind === "service"
		? serviceFeeMinor ?? clientFeeFor(amountMinor ?? 0, currency)
		: 0;
	const common = {
		id: source.id,
		owner: source.owner,
		skills: source.skills,
		summary: source.descriptionText,
		media: cover?.src || undefined,
		mediaPlaceholder: cover?.placeholder,
		createdAt: source.listedAt ?? source.updatedAt,
		price: amountMinor === undefined
			? UNPRICED_LABEL
			: displayPrice(amountMinor + feeMinor, currency),
		priceMinor: amountMinor,
		currency,
		rating,
	};

	if (source.kind === "service") {
		const turnaroundDays = source.turnaroundDays ?? offerTurnaroundDays(source.offer);
		return {
			...common,
			type: "services",
			title: source.title || "Untitled service",
			delivery: source.delivery,
			category: source.category,
			serviceType: source.serviceType ?? "One-Off",
			...ticketPriceOf(source, currency),
			...(turnaroundDays ? { turnaroundDays } : {}),
			...(serviceFeeMinor === undefined ? {} : { serviceFeeMinor }),
			sessionPrice: source.pricing.sessionPrice ?? undefined,
			...(perHourOf(source) ? { sessionPricingUnit: "per_hour" as const } : {}),
			freeRevisions: source.pricing.freeRevisions ?? undefined,
			extraRevisionPrice: source.pricing.extraRevisionPrice ?? undefined,
		};
	}
	const width = cover?.width;
	const height = cover?.height;
	return {
		...common,
		type: "products",
		title: source.title || "Untitled product",
		category: source.category,
		span: source.span ?? 1,
		mediaMeta: width && height
			? { width, height, aspectRatio: aspectRatioOf(width, height) }
			: undefined,
	};
}
// #endregion
