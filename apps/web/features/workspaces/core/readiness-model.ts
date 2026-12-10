import {
	type BusinessReadiness,
	type BusinessReadinessPart,
	type BusinessReadinessPartKey,
	type BusinessReadinessStep,
	type BusinessReadinessStepKey,
	mayTakeReadinessStep,
	READINESS_PHASE_LABEL,
	type WorkspaceDetail,
	workspaceHref,
} from "@projective/types/workspace";
import { addMoneyHrefFor } from "./overview-model.ts";
import { settingsSectionHref } from "./console-settings.ts";

/**
 * readiness-model — a business's Readiness Score as the split pill draws it (Decision #715): the
 * measure ("Readiness Score · 70 / 100"), the phase reached, the steps grouped by phase for the left
 * segment's popover and modal (`readinessCard`, Decisions #716, #719), and the one next step for the
 * right segment. The profile is one step scored part by part, as a person's is (Decision #719): its
 * next step is its first open part.
 *
 * Every step leads to where it is done, in place where the console can open it in place: the profile's
 * own block editors (`#photo`, `#headline`, `#story`, `#location`), the Members invite dialog
 * (`?invite=1`), the wallet's top-up intent, the Spend editor and Settings' sections. A step the viewer may not take (the capability the
 * score names, or the owner's seat) is muted: it is listed, never linked, and the pill names it with no
 * arrow.
 *
 * Pure: no signals, no DOM — `deno test` loads it directly.
 */

// #region Shape
/** One part of the profile step (Decision #719). */
export interface ReadinessPartRow {
	key: BusinessReadinessPartKey;
	label: string;
	/** "+5 pts". */
	points: string;
	value: number;
	completed: boolean;
	/** The part's own editor; `null` when the viewer may not take the step. */
	href: string | null;
}

/** One step as the pill and its modal draw it. */
export interface ReadinessRow {
	key: BusinessReadinessStepKey;
	label: string;
	/** "+15 pts". */
	points: string;
	/** The step's weight in points (15), which the modal's phase bar and "+15 pts" read. */
	value: number;
	/** What the step has earned: its points once done, or its done parts' points. */
	earned: number;
	completed: boolean;
	/** Done by the plan rather than by anybody ("Included on your plan"). */
	autoCredited: boolean;
	/** Where the step is done (a step with parts: its first open part); `null` when the viewer may not take it. */
	href: string | null;
	/** The profile's parts, in order; empty for a single-action step. */
	parts: ReadinessPartRow[];
}

/** One phase of steps. */
export interface ReadinessGroup {
	phase: number;
	label: string;
	rows: ReadinessRow[];
}

/** The pill's model. */
export interface ReadinessStripModel {
	/** 0–100, the ring's value. */
	percent: number;
	/** "70 / 100". */
	figure: string;
	/** "Trust & money", the phase reached. */
	phase: string;
	groups: ReadinessGroup[];
	/**
	 * The first open step: linked when the viewer may take it, else muted (`href: null`); `null` once
	 * every step is done. For the profile, the step names its first open part (`Write a headline`).
	 */
	next: ReadinessRow | null;
}

/** The score's name, wherever it is drawn. */
export const READINESS_TITLE = "Readiness Score";
// #endregion

// #region Links
/** Where a step is done, in one business's console. */
export function readinessStepHref(
	ws: Pick<WorkspaceDetail, "id" | "handle">,
	key: BusinessReadinessStepKey,
): string {
	switch (key) {
		case "profile":
			return workspaceHref("business", ws.handle, "profile");
		case "invite_colleague":
			return `${workspaceHref("business", ws.handle, "members")}?invite=1`;
		case "kyb":
			return settingsSectionHref("business", ws.handle, "verification");
		case "fund_wallet":
			return addMoneyHrefFor(ws.id, ws.handle);
		case "spend_rules":
			return workspaceHref("business", ws.handle, "spend");
		case "publish":
			return settingsSectionHref("business", ws.handle, "general");
	}
}

/** The editor one part of the profile opens on the console's Profile. */
export function readinessPartHref(
	ws: Pick<WorkspaceDetail, "handle">,
	key: BusinessReadinessPartKey,
): string {
	const profile = workspaceHref("business", ws.handle, "profile");
	switch (key) {
		case "brand_mark":
			return `${profile}#photo`;
		case "headline":
			return `${profile}#headline`;
		case "description":
			return `${profile}#story`;
		case "location":
			return `${profile}#location`;
	}
}
// #endregion

// #region Model
/** The pill for one viewer of one business. */
export function readinessStrip(
	readiness: BusinessReadiness,
	ws: Pick<WorkspaceDetail, "id" | "handle" | "viewerCapabilities" | "members">,
): ReadinessStripModel {
	const isOwner = ws.members.find((m) => m.isSelf)?.rolePreset === "owner";
	const viewer = { capabilities: ws.viewerCapabilities, isOwner };
	const row = (step: BusinessReadinessStep): ReadinessRow => {
		const may = mayTakeReadinessStep(step, viewer);
		const parts = step.parts.map((part: BusinessReadinessPart): ReadinessPartRow => ({
			key: part.key,
			label: part.label,
			points: `+${part.points} pts`,
			value: part.points,
			completed: part.completed,
			href: may ? readinessPartHref(ws, part.key) : null,
		}));
		const firstOpen = parts.find((p) => !p.completed);
		return {
			key: step.key,
			label: step.label,
			points: `+${step.points} pts`,
			value: step.points,
			earned: step.earned,
			completed: step.completed,
			autoCredited: step.autoCredited,
			href: !may ? null : firstOpen?.href ?? readinessStepHref(ws, step.key),
			parts,
		};
	};
	const rows = readiness.steps.map(row);
	const groups: ReadinessGroup[] = [];
	readiness.steps.forEach((step, i) => {
		const last = groups.at(-1);
		if (last && last.phase === step.phase) last.rows.push(rows[i]);
		else {
			groups.push({
				phase: step.phase,
				label: READINESS_PHASE_LABEL[step.phase] ?? `Phase ${step.phase}`,
				rows: [rows[i]],
			});
		}
	});
	return {
		percent: Math.max(0, Math.min(100, readiness.score)),
		figure: `${readiness.score} / ${readiness.maxScore}`,
		phase: READINESS_PHASE_LABEL[readiness.phase] ?? `Phase ${readiness.phase}`,
		groups,
		next: nextOf(rows.find((r) => !r.completed) ?? null),
	};
}

/**
 * The right segment's step: the first open step — for one with parts, named for its first open part
 * at that part's points (`Write a headline · +5 pts`), so the pill always offers one action.
 */
function nextOf(row: ReadinessRow | null): ReadinessRow | null {
	const part = row?.parts.find((p) => !p.completed);
	if (!row || !part) return row;
	return {
		...row,
		label: part.label,
		points: part.points,
		value: part.value,
		earned: 0,
		href: part.href,
		parts: [],
	};
}
// #endregion
