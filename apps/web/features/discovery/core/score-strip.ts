import { DISCOVERY_SCORE_MAX } from "@projective/types/explore";
import type { ScoreCardModel, ScorePartRow, ScoreRow } from "./score-model.ts";

/**
 * score-strip — the Discovery Score as one split strip (Decisions #677, #690): segment A is the ring,
 * the figure and the phase the owner stands in, and opens the active phase's popover; segment B is
 * the single next step for the PAGE it sits on. Pure, so the choice of that step is unit-tested. It
 * only reads the card's own model, so the strip, the popover and the full view can never disagree.
 */

/** The one step the strip offers, as `ProgressStrip`'s `next`. */
export interface ScoreStripNext {
	label: string;
	href: string;
	/** `+2 pts`, or `null` for a gate condition, which earns nothing itself but opens Explore. */
	meta: string | null;
}

/**
 * Which page the strip sits on, so segment B offers the step done THERE (Decision #690): on the
 * owner's own `/[handle]` the next profile part, on `/settings/*` the next verification or payout
 * step, anywhere else the top step of the active phase.
 */
export type StripContext = "profile" | "settings" | "default";

/** Everything the strip draws. */
export interface ScoreStripModel {
	/** The ring's fill, `0`–`100`. */
	percent: number;
	/** `38 / 100`. */
	figure: string;
	/** `Phase 2`. */
	phase: string;
	/** The tier, then the week's change when there is one. */
	meta: string[];
	/** The next step for the page, or `null` when nothing is left to do. */
	next: ScoreStripNext | null;
}

/** Where a page's own steps live: a profile part's `/@handle#…`, a settings section's `/settings…`. */
const CONTEXT_PREFIX: Readonly<Record<Exclude<StripContext, "default">, string>> = {
	profile: "/@",
	settings: "/settings",
};

/** The first open step done on this page, part before row, in the rows' order. */
function contextNext(rows: readonly ScoreRow[], prefix: string): ScoreStripNext | null {
	for (const row of rows) {
		if (row.done) continue;
		const part = row.parts.find((p) => !p.done && p.href.startsWith(prefix));
		if (part) return partNext(part);
		if (row.parts.length === 0 && row.href.startsWith(prefix)) return rowNext(row);
	}
	return null;
}

/**
 * The single next step, in this order:
 *  1. on a page that owns steps (`profile`, `settings`), the first open one done there — `Next: Set
 *     working hours · +2 pts` on `/[handle]`, `Next: Verify your identity · +6 pts` on settings;
 *  2. during setup, the active phase's first open step in the journey's order (Decision #690);
 *  3. the gate's own way forward (availability, a public profile), which no step carries;
 *  4. the first open row still required — growth's top action — before an alternative left over as
 *     extra points (Decision #689).
 * A composite step offers its first open atomic part instead (Decision #687): `Add a profile photo
 * · +2 pts`, one action with one editor, never the five-part step.
 */
export function stripNext(
	model: ScoreCardModel,
	context: StripContext = "default",
): ScoreStripNext | null {
	const open = model.rows.filter((row) => !row.done);
	if (context !== "default") {
		const here = contextNext(open, CONTEXT_PREFIX[context]);
		if (here) return here;
	}
	if (model.phase === "setup") {
		const active = model.activeRows[0];
		if (active) return rowNext(active);
	}
	if (model.gate?.cta) {
		return { label: model.gate.cta.label, href: model.gate.cta.href, meta: null };
	}
	const first = open.find((row) => row.required) ?? open[0];
	return first ? rowNext(first) : null;
}

/** A part as the strip's next step. */
export function partNext(part: ScorePartRow): ScoreStripNext {
	return { label: part.title, href: part.href, meta: part.points };
}

/** A row as the strip's next step: its first open part, else the row's own link. */
export function rowNext(row: ScoreRow): ScoreStripNext {
	const part = row.parts.find((p) => !p.done);
	if (part) return partNext(part);
	return { label: row.title, href: row.href, meta: row.points };
}

/** The strip's model from the card's. */
export function scoreStrip(
	model: ScoreCardModel,
	context: StripContext = "default",
): ScoreStripModel {
	return {
		percent: Math.round(
			(Math.min(Math.max(model.score, 0), DISCOVERY_SCORE_MAX) / DISCOVERY_SCORE_MAX) * 100,
		),
		figure: model.figure,
		phase: model.current.phase,
		meta: [model.tierName, model.delta].filter((m): m is string => typeof m === "string"),
		next: stripNext(model, context),
	};
}
