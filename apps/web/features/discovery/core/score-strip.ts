import { DISCOVERY_SCORE_MAX } from "@projective/types/explore";
import type { ScoreCardModel, ScoreRow } from "./score-model.ts";

/**
 * score-strip — the Discovery Score as Home's one-line strip (Decision #677): the ring's fill, the
 * figure, the facts, and the single next action. Pure, so the choice of that action is unit-tested.
 * The full card (`DiscoveryScoreCard`) is the strip's breakdown, opened in a drawer; this module only
 * reads the card's own model, so the two can never disagree.
 */

/** The one step the strip offers, as `ProgressStrip`'s `next`. */
export interface ScoreStripNext {
	label: string;
	href: string;
	/** `+2 pts`, or `null` for a gate condition, which earns nothing itself but opens Explore. */
	meta: string | null;
}

/** Everything the strip draws. */
export interface ScoreStripModel {
	/** The ring's fill, `0`–`100`. */
	percent: number;
	/** `38 / 100`. */
	figure: string;
	/** The tier, then the week's change when there is one. */
	meta: string[];
	/** The highest-impact next action, or `null` when nothing is left to do. */
	next: ScoreStripNext | null;
}

/**
 * The single highest-impact next action, in this order:
 *  1. the open setup step that unlocks Explore — until it is done the seller is on no rail at all;
 *  2. the gate's own way forward (availability, a public profile), for the same reason;
 *  3. the first open row — the setup steps in their designed order, or the growth actions, which the
 *     card already ranks by what they would add.
 * A row's own control (`Verify identity`) is where the step is done, so its link wins over the row's.
 * A composite step offers its first open atomic part instead (Decision #687): `Add a profile photo
 * · +2 pts`, one action with one editor, never the five-part step.
 */
export function stripNext(model: ScoreCardModel): ScoreStripNext | null {
	const open = model.rows.filter((row) => !row.done);
	const unlocking = model.phase === "setup" ? open.find((row) => row.unlocks !== null) : undefined;
	if (unlocking) return rowNext(unlocking);
	if (model.gate?.cta) {
		return { label: model.gate.cta.label, href: model.gate.cta.href, meta: null };
	}
	const first = open[0];
	return first ? rowNext(first) : null;
}

/** A row as the strip's next step: its first open part, else its own control or link. */
export function rowNext(row: ScoreRow): ScoreStripNext {
	const part = row.parts.find((p) => !p.done);
	if (part) return { label: part.title, href: part.href, meta: part.points };
	return { label: row.title, href: row.action?.href ?? row.href, meta: row.points };
}

/** The strip's model from the card's. */
export function scoreStrip(model: ScoreCardModel): ScoreStripModel {
	return {
		percent: Math.round(
			(Math.min(Math.max(model.score, 0), DISCOVERY_SCORE_MAX) / DISCOVERY_SCORE_MAX) * 100,
		),
		figure: model.figure,
		meta: [model.tierName, model.delta].filter((m): m is string => typeof m === "string"),
		next: stripNext(model),
	};
}
