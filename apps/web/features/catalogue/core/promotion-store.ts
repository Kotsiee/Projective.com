import { computed, signal } from "@preact/signals";
import {
	type ListingPromotion,
	type PromotionFunding,
	type PromotionState,
	promotionStateOf,
	type PromotionSurface,
} from "@projective/types/catalogue";
import { readDevSeam, subscribeDevSeam } from "@web/utils/dev-seam.ts";
import { CatalogueService } from "./CatalogueService.ts";
import {
	chosenOf,
	clicksToBuy,
	isStaleOffer,
	type PromotionSimulation,
	simulatePromotion,
} from "./promotion-model.ts";

/**
 * promotion-store — the listing workspace's Promote control state (Decision #454), shared by the
 * inspector's docked and drawer bodies so one listing is read once and a promote in either shows in
 * both. The server's answer is the record; the `promotionState` dev axis only redraws it.
 */

// #region State
/** The server's answer for {@link promotionSlug}, or `null` before it lands. */
export const promotionServer = signal<ListingPromotion | null>(null);
/** The listing the answer is for. */
export const promotionSlug = signal<string | null>(null);
/** The surface the seller chose for their next flight; `null` until they choose. */
export const promotionSurface = signal<PromotionSurface | null>(null);
/** How they chose to pay for it; `null` until they choose. */
export const promotionFunding = signal<PromotionFunding | null>(null);
/** How many clicks they asked to buy; `null` until they choose. */
export const promotionClicks = signal<number | null>(null);
/** A promote or stop in flight. */
export const promotionBusy = signal(false);
/** The last read's or write's refusal, in words. */
export const promotionError = signal<string | null>(null);
/** The `promotionState` dev axis; `auto` in production, where nothing writes the seam. */
export const promotionSim = signal<PromotionSimulation>("auto");

/** What the control draws: the server's answer under the dev simulation. */
export const promotionView = computed<ListingPromotion | null>(() => {
	const real = promotionServer.value;
	return real ? simulatePromotion(real, promotionSim.value, new Date()) : null;
});

/** The one state the control renders, or `null` while loading. */
export const promotionState = computed<PromotionState | null>(() => {
	const view = promotionView.value;
	return view ? promotionStateOf(view) : null;
});
// #endregion

// #region Actions
/**
 * Read the listing's promotion once per slug: a second mount of the same listing reuses the answer or
 * the read in flight, and only a failed read is retried.
 */
export async function loadPromotion(slug: string): Promise<void> {
	if (promotionSlug.peek() === slug && promotionError.peek() === null) return;
	promotionSlug.value = slug;
	promotionServer.value = null;
	promotionError.value = null;
	promotionSurface.value = null;
	promotionFunding.value = null;
	promotionClicks.value = null;
	const res = await CatalogueService.promotion(slug);
	if (promotionSlug.peek() !== slug) return;
	if (res.ok && res.data) promotionServer.value = res.data.promotion;
	else promotionError.value = res.message ?? "Promotion isn't available right now.";
}

async function write(
	slug: string,
	run: () => ReturnType<typeof CatalogueService.promotion>,
): Promise<void> {
	if (promotionBusy.peek()) return;
	promotionBusy.value = true;
	promotionError.value = null;
	try {
		const res = await run();
		if (res.ok && res.data) {
			promotionServer.value = res.data.promotion;
			return;
		}
		promotionError.value = res.message ?? "That didn't go through. Try again.";
		// What is free, or what a click costs, has moved on: show it beside the reason.
		if (isStaleOffer(res.details?.reason)) {
			const fresh = await CatalogueService.promotion(slug);
			if (fresh.ok && fresh.data && promotionSlug.peek() === slug) {
				promotionServer.value = fresh.data.promotion;
			}
		}
	} finally {
		promotionBusy.value = false;
	}
}

/** Start a flight for the listing as the seller chose, at the price they were shown. */
export async function startPromotion(slug: string): Promise<void> {
	const view = promotionView.peek();
	const state = promotionState.peek();
	if (!view || state?.kind !== "available") return;
	const funding = chosenOf(state.funding, promotionFunding.peek());
	const buying = funding === "paid" ? view.paid : null;
	await write(slug, () =>
		CatalogueService.promote({
			id: slug,
			surface: chosenOf(view.surfaces, promotionSurface.peek()),
			funding,
			...(buying
				? { clicks: clicksToBuy(buying, promotionClicks.peek()), priceMinor: buying.priceMinor }
				: {}),
		}));
}

/** Stop the listing's queued, live or paused flight now. */
export function endPromotion(slug: string): Promise<void> {
	return write(slug, () => CatalogueService.stopPromotion(slug));
}

/**
 * Follow the dev seam into {@link promotionSim}. Call from a mount effect (never during render);
 * returns the unsubscribe.
 */
export function watchPromotionSim(): () => void {
	promotionSim.value = readDevSeam()?.promotionState ?? "auto";
	return subscribeDevSeam((seam) => {
		promotionSim.value = seam?.promotionState ?? "auto";
	});
}
// #endregion
