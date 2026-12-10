import type { IconName } from "@ui/icons/core/paths.tsx";
import {
	COMPLETED_LABEL,
	type JourneyEntry,
	phaseName,
	type PhaseSegment,
	pointsLabel,
	type StepPartView,
	type StepRowView,
} from "@features/discovery/core/score-model.ts";
import { scoreHelpHref } from "@features/discovery/core/score-help.ts";
import { stepIcon } from "@features/discovery/core/step-icons.ts";
import type { BusinessReadinessPartKey } from "@projective/types/workspace";
import type { ReadinessRow, ReadinessStripModel } from "./readiness-model.ts";

/**
 * readiness-card — a business's Readiness Score as its popover and full modal draw it (Decisions #716,
 * #719): the same layout as the Discovery Score's (Decisions #687, #690) — the figure, a phase bar
 * that fills in order, the phase list, the open steps first and the done ones last under `Completed`,
 * every step with its glyph in a 28px icon well and the profile as its accordion of parts — read from
 * the split pill's own model (`readinessStrip`, Decision #715), so the pill, the popover and the modal
 * can never disagree.
 *
 * A business's phases are never locked: every step is visible from the start, so a phase is `done`,
 * `current` (the first with an open step) or `open`. A step the viewer may not take stays in the list,
 * static and unlinked, with who may take it as its subtitle.
 *
 * Pure: no signals, no DOM.
 */

// #region Shape
/** One step as the popover's and the modal's rows draw it: the house row, or the profile's accordion. */
export interface ReadinessCardRow extends StepRowView {
	id: ReadinessRow["key"];
	/** `Included on your plan`, `The owner verifies the business`, or `null`. */
	subtitle: string | null;
	/** Where the step is done; `null` once done or when the viewer may not take it. */
	href: string | null;
	/** `+15 pts`; an open profile's points still to earn (`+15 pts` of 25). */
	points: string;
	icon: IconName;
}

/** A run of rows: the open steps, then `Completed`. */
export interface ReadinessCardRun {
	id: "open" | "done";
	label: string | null;
	rows: ReadinessCardRow[];
}

/** The phase the business stands in, as the pill's popover names it. */
export interface ReadinessCardCurrent {
	/** `Phase 1`. */
	phase: string;
	/** `Profile & trust`. */
	label: string;
	/** `0 of 2 done`. */
	note: string;
}

/** Everything the business's popover and modal render. */
export interface ReadinessCardModel {
	score: number;
	max: number;
	/** `Profile & trust`: the phase reached, or `Ready` once every step is done. */
	phase: string;
	/** The meter's spoken value: `70 of 100, Profile & trust`. */
	valueText: string;
	segments: PhaseSegment[];
	journey: JourneyEntry[];
	runs: ReadinessCardRun[];
	/** The active phase, or `null` once every step is done. */
	current: ReadinessCardCurrent | null;
	/** The active phase's open steps: what the popover lists. */
	activeRows: ReadinessCardRow[];
	/** The pill's next step: the popover opens the group holding it. */
	nextHref: string | null;
	/** Every step is done. */
	complete: boolean;
	/** `/help/discovery-score#businesses`. */
	helpHref: string;
}
// #endregion

// #region Copy
/** The line once every step is done. */
export const READINESS_COMPLETE_LINE =
	"Every step is done. The business is ready to commission work.";

/** The popover's expand control. */
export const READINESS_EXPAND_LABEL = "Open the full Readiness Score";

/** What a muted step says instead of a link: whose step it is. */
function mutedLine(row: ReadinessRow): string {
	return row.key === "kyb"
		? "The owner verifies the business"
		: "Ask a member who can take this step";
}

/** What each part adds, as the open profile's subtitle names it. */
const PART_NOUN: Readonly<Record<BusinessReadinessPartKey, string>> = {
	brand_mark: "brand mark",
	headline: "headline",
	description: "description",
	location: "location",
};

/** An open step with parts names what is still to add, as a person's profile step does. */
function partsLine(row: ReadinessRow): string | null {
	const missing = row.parts.filter((p) => !p.completed).map((p) => PART_NOUN[p.key]);
	return missing.length > 0 ? `Still to add: ${missing.join(", ")}` : null;
}
// #endregion

// #region Model
/** One step as a row. */
function cardRow(row: ReadinessRow): ReadinessCardRow {
	const parts: StepPartView[] = row.parts.map((p) => ({
		id: p.key,
		title: p.label,
		done: p.completed,
		href: p.href,
		points: p.points,
		icon: stepIcon(p.key),
	}));
	const muted = !row.completed && !row.href;
	return {
		id: row.key,
		title: row.label,
		subtitle: row.autoCredited
			? "Included on your plan"
			: muted
			? mutedLine(row)
			: row.completed
			? null
			: partsLine(row),
		done: row.completed,
		href: row.completed ? null : row.href,
		points: pointsLabel(row.value, row.earned, row.completed),
		unlocks: null,
		parts,
		partsDone: parts.length > 0 ? `${parts.filter((p) => p.done).length} of ${parts.length}` : null,
		icon: stepIcon(row.key),
	};
}

/** The popover's and the modal's model from the pill's. */
export function readinessCard(model: ReadinessStripModel): ReadinessCardModel {
	const rows = model.groups.flatMap((g) => g.rows);
	const currentGroup = model.groups.find((g) => g.rows.some((r) => !r.completed)) ?? null;
	const progress = (g: (typeof model.groups)[number]) => {
		const done = g.rows.filter((r) => r.completed).length;
		return { done, note: `${done} of ${g.rows.length} done` };
	};
	const journey: JourneyEntry[] = model.groups.map((g) => {
		const { done, note } = progress(g);
		const state: JourneyEntry["state"] = done === g.rows.length
			? "done"
			: g.phase === currentGroup?.phase
			? "current"
			: "open";
		return {
			id: `phase-${g.phase}`,
			label: g.label,
			phase: phaseName(g.phase),
			state,
			note: state === "done" ? "Complete" : note,
		};
	});
	// The bar fills in order: the score pours into the segments left to right, so a step earned out of
	// turn (Spend rules credited by the plan) never lights a later phase while an earlier one is empty.
	let poured = Math.max(0, model.percent);
	const segments: PhaseSegment[] = model.groups.map((g) => {
		const weight = g.rows.reduce((sum, r) => sum + r.value, 0);
		const share = Math.min(poured, weight);
		poured -= share;
		return {
			id: `phase-${g.phase}`,
			weight,
			fill: weight > 0 ? Math.round((share / weight) * 100) : 0,
		};
	});
	const runs: ReadinessCardRun[] = [
		{ id: "open" as const, label: null, rows: rows.filter((r) => !r.completed).map(cardRow) },
		{
			id: "done" as const,
			label: COMPLETED_LABEL,
			rows: rows.filter((r) => r.completed).map(cardRow),
		},
	].filter((run) => run.rows.length > 0);
	const complete = rows.length > 0 && rows.every((r) => r.completed);
	// The pill's ring value is the score itself: a business's scale is 0–100 (`maxScore: 100`).
	const score = model.percent;
	const max = 100;
	const phase = complete ? "Ready" : model.phase;
	return {
		score,
		max,
		phase,
		valueText: `${score} of ${max}, ${phase}`,
		segments,
		journey,
		runs,
		current: currentGroup
			? {
				phase: phaseName(currentGroup.phase),
				label: currentGroup.label,
				note: progress(currentGroup).note,
			}
			: null,
		activeRows: currentGroup?.rows.filter((r) => !r.completed).map(cardRow) ?? [],
		nextHref: model.next?.href ?? null,
		complete,
		helpHref: scoreHelpHref("business"),
	};
}
// #endregion
