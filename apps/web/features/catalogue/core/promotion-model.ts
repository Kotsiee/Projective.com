import type { ListingPromotion, PromotionState } from "@projective/types/catalogue";

/**
 * promotion-model — the pure rules behind the listing workspace's Promote control (Decision #454):
 * the Dev Context Switcher's `promotionState` simulation over the server's answer, and the words a
 * flight's end date is stated in. No DOM, no dev seam, so it is tested without a browser.
 */

// #region Simulation
/** The `promotionState` dev axis, restated here so this model never imports the dev seam. */
export type PromotionSimulation =
	| "auto"
	| "not_entitled"
	| "available"
	| "earned"
	| "earned_used"
	| "live"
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
	const none = { ...real.earned, perQuarter: 0, used: 0 };
	const base = {
		...real,
		published: true,
		allocation: null,
		earned: none,
		live: null,
		elsewhere: null,
	};
	const ends = new Date(now.getTime() + real.flightDays * DAY_MS).toISOString();
	switch (sim) {
		case "auto":
			return real;
		case "not_entitled":
			return { ...base, entitled: false };
		case "available":
			return { ...base, entitled: true, allocation: "plan" };
		case "earned":
			return {
				...base,
				entitled: false,
				allocation: "earned",
				earned: { ...none, perQuarter: 3, used: 1 },
			};
		case "earned_used":
			return { ...base, entitled: false, earned: { ...none, perQuarter: 3, used: 3 } };
		case "live":
			return {
				...base,
				entitled: true,
				live: real.live ?? {
					placementId: SIMULATED_PLACEMENT,
					surface: "explore_home",
					startsAt: now.toISOString(),
					endsAt: ends,
					allocation: "plan",
				},
			};
		case "elsewhere":
			return {
				...base,
				entitled: true,
				elsewhere: real.elsewhere ?? { slug: "", title: "another listing", endsAt: ends },
			};
	}
}
// #endregion

// #region Words
/** A flight's last day as the control states it ("25 Nov"), in the reader's own calendar. */
export function promotionEndLabel(iso: string): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return "";
	return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(date);
}

/** Where the next flight comes from and what it costs, e.g. "One of 2 you have left this quarter." */
export function promotionSourceNote(
	state: Extract<PromotionState, { kind: "available" }>,
): string {
	const runs = `Runs for ${state.flightDays} ${state.flightDays === 1 ? "day" : "days"}`;
	if (state.allocation === "plan") return `${runs}, included with your plan.`;
	return state.earnedLeft === 1
		? `${runs}. It's the last one your Standing earned this quarter.`
		: `${runs}. Your Standing earned ${state.earnedLeft} more this quarter, this one included.`;
}

/** The plan a seller needs, named by whose slot it is. */
export function promotionPlanName(subject: ListingPromotion["subject"]): string {
	return subject === "team" ? "Pro Team" : "Pro";
}
// #endregion
