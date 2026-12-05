import type { DiscoveryScore, DiscoverySubjectType } from "@projective/types/explore";
import { ptsLabel, scoreFigure } from "./score-model.ts";

/**
 * score-gains — what changed between two readings of the same Discovery Score, as the celebration
 * toast says it (Decision #687). Pure, so every transition is unit-tested.
 *
 * A reading is compared as a {@link ScoreSnapshot} — the earned points per step, part and signal —
 * so the baseline can be kept between visits (the live store keeps it per device) and a completion
 * made anywhere (a settings page, another tab) is celebrated the next time the score is seen. Only a
 * RISE is celebrated: a part that comes undone, or a signal that slips, is not news to cheer.
 */

// #region Snapshot
/** The facts a celebration compares, small enough to keep in `localStorage`. */
export interface ScoreSnapshot {
	subjectType: DiscoverySubjectType;
	handle: string;
	score: number;
	phase: DiscoveryScore["phase"];
	railEligible: boolean;
	/** Earned points per Phase 1 step. */
	steps: Record<string, number>;
	/** Done per atomic part, keyed `step/part`. */
	parts: Record<string, boolean>;
	/** Earned points per Phase 2 signal. */
	signals: Record<string, number>;
}

/** A score's snapshot. */
export function snapshotOf(s: DiscoveryScore): ScoreSnapshot {
	const steps: Record<string, number> = {};
	const parts: Record<string, boolean> = {};
	for (const item of s.checklist) {
		steps[item.id] = item.earned;
		for (const part of item.parts ?? []) parts[`${item.id}/${part.id}`] = part.done;
	}
	const signals: Record<string, number> = {};
	for (const factor of s.factors) {
		for (const signal of factor.signals) signals[signal.id] = signal.earned;
	}
	return {
		subjectType: s.subjectType,
		handle: s.handle.replace(/^@+/, ""),
		score: s.score,
		phase: s.phase,
		railEligible: s.railEligible,
		steps,
		parts,
		signals,
	};
}

/** Whether a stored value is a snapshot this build can compare (a corrupt or old one is dropped). */
export function isSnapshot(value: unknown): value is ScoreSnapshot {
	if (!value || typeof value !== "object") return false;
	const v = value as Record<string, unknown>;
	return typeof v.score === "number" && typeof v.handle === "string" &&
		typeof v.subjectType === "string" && typeof v.steps === "object" && v.steps !== null &&
		typeof v.parts === "object" && v.parts !== null && typeof v.signals === "object" &&
		v.signals !== null;
}
// #endregion

// #region Copy
/** What a finished part is called once it is in. */
const PART_DONE: Readonly<Record<string, string>> = {
	photo: "Profile photo added",
	headline: "Headline written",
	bio: "Story added",
	skills: "Skills added",
	hours: "Working hours published",
};

/** What a finished step is called once it is complete. */
const STEP_DONE: Readonly<Record<string, string>> = {
	setup_account: "Account details complete",
	setup_payouts: "Identity and payouts verified",
	setup_profile: "Profile complete",
	setup_first_offer: "First offer is live",
	setup_first_service: "First service is live",
	setup_first_product: "First product is live",
	setup_first_proposal: "First proposal sent",
	setup_team_profile: "Team introduced and public",
	setup_roster: "Two verified members seated",
	setup_team_identity: "Team identity complete",
};

/** The two milestones that get their own toast. */
export type ScoreMilestone = "setup_complete" | "explore_rails";

/** Each milestone's toast. */
export const MILESTONE_COPY: Readonly<Record<ScoreMilestone, { summary: string; detail: string }>> =
	{
		setup_complete: {
			summary: "Setup complete",
			detail: "Every growth point now counts toward your score.",
		},
		explore_rails: {
			summary: "You're on Explore",
			detail: "Your profile can now appear on Explore's discovery rails.",
		},
	};
// #endregion

// #region Gains
/** One thing that earned points since the last reading. */
export interface ScoreGain {
	/** `setup_profile/photo`, `setup_account`, `catalog_listings`. */
	id: string;
	points: number;
	/** `Profile photo added`. */
	label: string;
}

/** Everything one rise says. */
export interface ScoreCelebration {
	gains: ScoreGain[];
	/** The milestone crossed, the rails first when both were. */
	milestone: ScoreMilestone | null;
	/** The score's own change (`+2`), which can differ from the gains' sum once Phase 2 counts. */
	delta: number;
	/** The toast's first line: `+2 pts · Profile photo added`. */
	summary: string;
	/** The toast's second line: the new figure, or the milestone's sentence. */
	detail: string;
}

/**
 * What rose between `prev` and `next`, or `null` when nothing is worth celebrating (a different
 * subject, no rise, a fall). A composite step is reported part by part; a step without parts by its
 * own points; a growth signal by its title.
 */
export function scoreCelebration(
	prev: ScoreSnapshot,
	next: DiscoveryScore,
): ScoreCelebration | null {
	const now = snapshotOf(next);
	if (prev.subjectType !== now.subjectType || prev.handle !== now.handle) return null;

	const gains: ScoreGain[] = [];
	for (const item of next.checklist) {
		const parts = item.parts ?? [];
		if (parts.length > 0) {
			for (const part of parts) {
				const key = `${item.id}/${part.id}`;
				if (part.done && prev.parts[key] === false) {
					gains.push({ id: key, points: part.points, label: PART_DONE[part.id] ?? part.title });
				}
			}
			continue;
		}
		const before = prev.steps[item.id];
		if (before === undefined || item.earned <= before) continue;
		gains.push({
			id: item.id,
			points: item.earned - before,
			label: item.completed ? STEP_DONE[item.id] ?? item.title : item.title,
		});
	}
	for (const factor of next.factors) {
		for (const signal of factor.signals) {
			const before = prev.signals[signal.id];
			if (before === undefined || signal.earned <= before) continue;
			gains.push({ id: signal.id, points: signal.earned - before, label: signal.title });
		}
	}

	const milestone: ScoreMilestone | null = !prev.railEligible && now.railEligible
		? "explore_rails"
		: prev.phase === "setup" && now.phase === "growth"
		? "setup_complete"
		: null;
	const delta = now.score - prev.score;
	if (gains.length === 0 && milestone === null) return null;
	if (delta < 0 && milestone === null) return null;

	const earned = gains.reduce((sum, g) => sum + g.points, 0);
	const shown = delta > 0 ? delta : earned;
	const what = gains.length === 1
		? gains[0].label
		: gains.length > 1
		? `${gains.length} steps complete`
		: null;
	const lead = shown > 0 ? `+${ptsLabel(shown)}` : null;
	const summary = milestone
		? MILESTONE_COPY[milestone].summary
		: [lead, what].filter((t): t is string => !!t).join(" · ");
	const detail = milestone
		? [lead, MILESTONE_COPY[milestone].detail].filter((t): t is string => !!t).join(" · ")
		: `Discovery Score ${scoreFigure(now.score)}`;
	return { gains, milestone, delta, summary, detail };
}
// #endregion
