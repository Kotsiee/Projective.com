import type {
	ListingPromotion,
	ListingPromotionFlight,
	PaidPromotionOffer,
	PromotionFunding,
	PromotionState,
	PromotionSurface,
} from "@projective/types/catalogue";
import { formatMoney, PRODUCT_COMMISSION_BP } from "@projective/types/finance";

/**
 * promotion-model — the pure rules behind the listing workspace's Promote control (Decisions #454, #770):
 * the Dev Context Switcher's `promotionState` simulation over the server's answer, the choice the control
 * starts with, and the words a flight and its price are stated in. No DOM, no dev seam, so it is tested
 * without a browser.
 */

// #region Simulation
/** The `promotionState` dev axis, restated here so this model never imports the dev seam. */
export type PromotionSimulation =
	| "auto"
	| "not_entitled"
	| "available"
	| "funded"
	| "earned"
	| "earned_used"
	| "plan_wait"
	| "quality"
	| "cooldown"
	| "queued"
	| "live"
	| "paused"
	| "elsewhere";

const SIMULATED_PLACEMENT = "00000000-0000-4000-8000-000000000454";
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The control's answer under the simulation: `auto` is the server's own; every other value draws the
 * published listing in that state, keeping the server's live or elsewhere facts when it has them. The
 * door is still the judge of a promote or a stop.
 */
export function simulatePromotion(
	real: ListingPromotion,
	sim: PromotionSimulation,
	now: Date,
): ListingPromotion {
	if (sim === "auto") return real;
	const after = (days: number) => new Date(now.getTime() + days * DAY_MS).toISOString();
	const base: ListingPromotion = {
		...real,
		published: true,
		entitled: true,
		qualityOk: true,
		cooldownUntil: null,
		paid: null,
		saleShare: null,
		allocation: null,
		refusal: null,
		availableAt: null,
		earned: { ...real.earned, perQuarter: 0, used: 0 },
		live: null,
		elsewhere: null,
	};
	const flight: ListingPromotionFlight = real.live ?? {
		placementId: SIMULATED_PLACEMENT,
		state: "live",
		pausedReason: null,
		surface: real.surfaces[0],
		allocation: "plan",
		startsAt: now.toISOString(),
		endsAt: after(real.maxDays),
		clicksQuota: real.includedClicks,
		clicksDelivered: 4,
		views: 312,
		clicks: 7,
		orders: 0,
		pricePerClickMinor: null,
		budgetMinor: null,
		spendMinor: 0,
		currency: "GBP",
	};
	switch (sim) {
		case "not_entitled":
			return { ...base, entitled: false, refusal: "not_entitled" };
		case "available":
			return { ...base, allocation: "plan" };
		case "funded":
			return {
				...base,
				allocation: "plan",
				paid: real.paid ?? { priceMinor: 30, currency: "GBP", minClicks: 20, maxClicks: 500 },
				saleShare: real.saleShare ?? { commissionBp: 2000, withinDays: 30 },
			};
		case "earned":
			return {
				...base,
				entitled: false,
				allocation: "earned",
				earned: { ...base.earned, perQuarter: 3, used: 1 },
			};
		case "earned_used":
			return {
				...base,
				entitled: false,
				refusal: "earned_used",
				availableAt: base.earned.renewsAt,
				earned: { ...base.earned, perQuarter: 3, used: 3 },
			};
		case "plan_wait":
			return { ...base, refusal: "plan_wait", availableAt: real.availableAt ?? after(3) };
		case "quality":
			return { ...base, qualityOk: false };
		case "cooldown":
			return { ...base, cooldownUntil: real.cooldownUntil ?? after(5) };
		case "queued":
			return {
				...base,
				live: {
					...flight,
					state: "queued",
					pausedReason: null,
					clicksDelivered: 0,
					views: 0,
					clicks: 0,
				},
			};
		case "live":
			return { ...base, live: { ...flight, state: "live", pausedReason: null } };
		case "paused":
			return { ...base, live: { ...flight, state: "paused", pausedReason: "click_rate" } };
		case "elsewhere":
			return {
				...base,
				refusal: "promotion_live",
				elsewhere: real.elsewhere ?? {
					slug: "",
					title: "another listing",
					endsAt: after(real.maxDays),
				},
			};
	}
}
// #endregion

// #region Choices
/** The seller's choice while it is still offered, else the first one that is. */
export function chosenOf<T extends PromotionFunding | PromotionSurface>(
	offered: readonly T[],
	chosen: T | null,
): T {
	return chosen !== null && offered.includes(chosen) ? chosen : offered[0];
}

/** How many clicks the next bought flight asks for, kept inside what one may buy. */
export function clicksToBuy(offer: PaidPromotionOffer, chosen: number | null): number {
	const clicks = Math.round(chosen ?? offer.minClicks);
	return Math.min(offer.maxClicks, Math.max(offer.minClicks, clicks));
}

/** The words a seller chooses a way to pay by. */
export const PROMOTION_FUNDING_LABEL: Record<PromotionFunding, string> = {
	included: "Included",
	paid: "Buy clicks",
	sale_share: "Pay when it sells",
};
// #endregion

// #region Words
const figure = (n: number) =>
	new Intl.NumberFormat("en-GB", { maximumFractionDigits: 1 }).format(n);
const plural = (n: number, one: string, many = `${one}s`) => `${figure(n)} ${n === 1 ? one : many}`;

/** A date as the control states it ("25 Nov"), in the reader's own calendar. */
export function promotionEndLabel(iso: string): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return "";
	return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(date);
}

/** What the chosen way to promote gives and costs, before the seller starts it. */
export function promotionOfferNote(
	view: ListingPromotion,
	funding: PromotionFunding,
	clicks: number,
): string {
	if (funding === "paid" && view.paid) {
		const { priceMinor, currency } = view.paid;
		return `${formatMoney(priceMinor, currency)} a click this week. ${
			formatMoney(priceMinor * clicks, currency)
		} is set aside in your wallet, and what isn't used within ${view.maxDays} days is released.`;
	}
	if (funding === "sale_share" && view.saleShare) {
		const { commissionBp, withinDays } = view.saleShare;
		return `Nothing up front. If someone buys within ${withinDays} days of clicking the promotion, our commission on that sale is ${
			commissionBp / 100
		}% instead of ${PRODUCT_COMMISSION_BP / 100}%. It gets the slots other promotions leave free.`;
	}
	const runs = `Runs until ${
		plural(view.includedClicks, "person clicks", "people click")
	} it, for up to ${view.maxDays} days.`;
	if (view.allocation !== "earned") return `${runs} Included with your plan.`;
	const left = Math.max(0, view.earned.perQuarter - view.earned.used);
	return left <= 1
		? `${runs} It's the last one your Standing earned this quarter.`
		: `${runs} Your Standing earned ${left} more this quarter, this one included.`;
}

/** Where an open flight stands, in one sentence. */
export function flightStatusNote(flight: ListingPromotionFlight, where: string): string {
	if (flight.state === "queued") {
		return "Waiting for room. It starts by itself when there are enough searches in this category for another promotion.";
	}
	if (flight.state === "paused") {
		return flight.pausedReason === "budget"
			? "Paused, because the money set aside for it has been used elsewhere."
			: "Paused while we check an unusual number of clicks. Clicks we can't confirm don't count.";
	}
	return `Promoted in ${where.toLowerCase()} until ${promotionEndLabel(flight.endsAt)}${
		flight.clicksQuota === null ? "" : ", or sooner once its clicks are delivered"
	}.`;
}

/** A flight's figures: its clicks against what it was given, then what came of them. */
export function flightFigures(flight: ListingPromotionFlight): string[] {
	const figures = [
		flight.clicksQuota === null
			? plural(flight.clicksDelivered, "click")
			: `${figure(flight.clicksDelivered)} of ${plural(flight.clicksQuota, "click")}`,
		plural(flight.views, "view"),
	];
	if (flight.orders > 0 || flight.allocation === "sale_share") {
		figures.push(plural(flight.orders, "sale"));
	}
	if (flight.spendMinor > 0) {
		figures.push(`${formatMoney(flight.spendMinor, flight.currency)} spent`);
	}
	return figures;
}

/** The plan a seller needs, named by whose slot it is. */
export function promotionPlanName(subject: ListingPromotion["subject"]): string {
	return subject === "team" ? "Pro Team" : "Pro";
}

/**
 * Whether this seller has any way to promote a listing at all: a plan that includes promotion, a
 * Standing that earns some each quarter, clicks for sale or a sale-share offer, or a flight already
 * open (which must stay stoppable). Without one the inspector shows no Promotion section (Decision
 * #777). Asked of the listing as published, so a draft does not hide the section from a seller who
 * will be able to promote it.
 */
export function canEverPromote(view: ListingPromotion): boolean {
	return view.live !== null || view.entitled || view.earned.perQuarter > 0 ||
		view.paid !== null || view.saleShare !== null;
}

/** Whether an offer needs a chooser at all: one option is stated, not asked. */
export function offersChoice(options: readonly unknown[]): boolean {
	return options.length > 1;
}

/** The refusals that mean the answer on screen is out of date. */
const STALE: ReadonlySet<unknown> = new Set([
	"price_changed",
	"promotion_live",
	"promotion_not_live",
	"plan_wait",
	"earned_used",
	"cooldown",
	"surface_off",
	"funding_off",
]);

/** Whether a refusal means what is free, or its price, has changed, so the answer is read again. */
export function isStaleOffer(reason: unknown): boolean {
	return STALE.has(reason);
}

/** Whether the last flight is worth showing: one that ran, under anything but an open one. */
export function showsLastFlight(view: ListingPromotion, state: PromotionState): boolean {
	return state.kind !== "running" && view.last !== null && view.last.views > 0;
}
// #endregion
