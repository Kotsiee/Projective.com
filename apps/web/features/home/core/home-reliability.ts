import type { HomeReliability, HomeStandingTerm } from "@projective/types/home";
import { STANDING_MIN_DELIVERY_HISTORY } from "@projective/types/org";

/**
 * home-reliability — the words of the header's Reliability Index ring and its breakdown (Decision #767).
 * Pure and client-safe: every figure is the server's, read off the wallet's own breakdown. Nothing here
 * scores anything.
 */

// #region The ring
/** What the ring and its button say. */
export interface ReliabilityRingView {
	/** The arc, 0–100. */
	percent: number;
	/** The figure beside the ring: "87%", or "New" before anything has been scored. */
	figure: string;
	/** The button's accessible name. */
	label: string;
}

/**
 * A seller with nothing of their own to score yet: no completed stage, and the on-time term still at its
 * starting figure. Their number would only be the platform's typical figures, so the ring says "New".
 * Overdue work enough to be measured shows the number, completed stages or not.
 */
export function isUnscored(reliability: HomeReliability): boolean {
	return reliability.stagesCompleted === 0 &&
		reliability.terms.every((t) => t.key !== "on_time" || t.baseline);
}

/**
 * The ring's reading. The percentage rounds down, so a score a fraction short of a rung never reads as
 * having reached it.
 */
export function ringView(reliability: HomeReliability): ReliabilityRingView {
	if (isUnscored(reliability)) {
		return {
			percent: 0,
			figure: "New",
			label: "Reliability Index: new, nothing scored yet. Show the breakdown",
		};
	}
	const percent = Math.floor(reliability.score);
	return {
		percent,
		figure: `${percent}%`,
		label: `Reliability Index: ${percent}%. Show the breakdown`,
	};
}
// #endregion

// #region The breakdown
/** One bar of the breakdown. */
export interface ReliabilityBar {
	key: string;
	label: string;
	/** The bar, 0–100, whole. */
	percent: number;
	/** The figure beside it: "73%", or "None yet" for a part with nothing to score. */
	figure: string;
	/** The facts under the bar: how much it counts, and why it is a starting figure or still empty. */
	facts: string[];
}

/** When a part with nothing to score yet starts adding points. */
const STARTS: Readonly<Partial<Record<string, string>>> = {
	completion: "Adds points from your first delivered ticket",
	reviews: "Adds points from your first client review",
	dispute_free: "Adds points once a client funds your work",
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The breakdown's bars, in scoring order, each with its share of the index. */
export function reliabilityBars(terms: readonly HomeStandingTerm[]): ReliabilityBar[] {
	const total = terms.reduce((sum, t) => sum + t.weight, 0);
	return terms.filter((t) => t.weight > 0).map((t) => ({
		key: t.key,
		label: t.label,
		percent: Math.round(t.score),
		figure: t.empty ? "None yet" : `${Math.round(t.score)}%`,
		facts: [
			`Counts for ${Math.round((t.weight / total) * 100)}%`,
			...(t.baseline
				? [`Starting figure until you have ${STANDING_MIN_DELIVERY_HISTORY} deliveries`]
				: []),
			...(t.empty && STARTS[t.key] ? [STARTS[t.key]!] : []),
		],
	}));
}

/** What stands between the seller and the next rung; `null` at the top or with nothing left to say. */
export function nextRungLine(reliability: HomeReliability): string | null {
	const { nextLabel, scoreToNext, stagesToNext } = reliability;
	if (!nextLabel) return null;
	const needs = [
		// Rounded up: "0 more points" beside a rung not yet reached would be untrue.
		...(scoreToNext > 0 ? [plural(Math.ceil(scoreToNext), "more point", "more points")] : []),
		...(stagesToNext > 0 ? [plural(stagesToNext, "more stage", "more stages")] : []),
	];
	return needs.length > 0 ? `${needs.join(" and ")} to ${nextLabel}` : null;
}

/** An active penalty's line; `null` without one. */
export function penaltyLine(reliability: HomeReliability): string | null {
	const points = Math.round(reliability.penaltyPoints * 10) / 10;
	return points > 0
		? `A penalty is taking ${points} ${points === 1 ? "point" : "points"} off`
		: null;
}
// #endregion
