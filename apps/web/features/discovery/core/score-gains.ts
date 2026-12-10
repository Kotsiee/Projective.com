import {
	type DiscoveryScore,
	discoveryStageComplete,
	type DiscoverySubjectType,
} from "@projective/types/explore";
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
	/**
	 * Whether every Profile & trust step was complete (Decision #690). Absent from a snapshot kept
	 * before the field existed; {@link trustDoneOf} then reads it from the old step ids.
	 */
	trustDone?: boolean;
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
		trustDone: discoveryStageComplete("trust", s.checklist),
	};
}

/**
 * Whether a kept snapshot had Profile & trust complete: its own `trustDone`, else — a freelancer's
 * snapshot from before the identity and payout step was split — the old 12-point `setup_payouts` and
 * 10-point `setup_profile` both full. `null` when it cannot be told, so nothing is celebrated on a
 * guess.
 */
export function trustDoneOf(snap: ScoreSnapshot): boolean | null {
	if (typeof snap.trustDone === "boolean") return snap.trustDone;
	const payouts = snap.steps.setup_payouts;
	const profile = snap.steps.setup_profile;
	if (typeof payouts !== "number" || typeof profile !== "number") return null;
	return payouts >= 12 && profile >= 10;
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
	setup_identity: "Identity verified",
	setup_payout: "Payout account added",
	setup_profile: "Profile complete",
	setup_first_offer: "First offer is live",
	setup_first_service: "First service is live",
	setup_first_product: "First product is live",
	setup_first_proposal: "First proposal sent",
	setup_team_profile: "Team profile complete",
	setup_roster: "Two verified members seated",
	setup_team_payout: "Payout split agreed",
	setup_team_publish: "Team published",
};

/** The milestones that get their own words. */
export type ScoreMilestone = "trust_complete" | "setup_complete" | "explore_rails";

/** Each milestone's toast. */
export const MILESTONE_COPY: Readonly<Record<ScoreMilestone, { summary: string; detail: string }>> =
	{
		trust_complete: {
			summary: "Phase 2 complete",
			detail: "Phase 3 is unlocked: publish your first offer.",
		},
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
	/** The milestone crossed, the furthest first: the rails, then setup, then Phase 2. */
	milestone: ScoreMilestone | null;
	/**
	 * Whether THIS reading is the one that finished Profile & trust (Decision #690) — the moment the
	 * Phase 2 modal opens, whatever else was crossed with it. Only a freelancer's: a team has no
	 * profile visibility to choose.
	 */
	trustComplete: boolean;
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

	const trustComplete = now.subjectType === "freelancer" && trustDoneOf(prev) === false &&
		now.trustDone === true;
	const milestone: ScoreMilestone | null = !prev.railEligible && now.railEligible
		? "explore_rails"
		: prev.phase === "setup" && now.phase === "growth"
		? "setup_complete"
		: trustComplete
		? "trust_complete"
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
	return { gains, milestone, trustComplete, delta, summary, detail };
}
// #endregion
