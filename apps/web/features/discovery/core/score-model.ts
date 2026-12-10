import {
	DISCOVERY_FACTORS,
	DISCOVERY_JOURNEY,
	DISCOVERY_RAIL_MIN_SCORE_DEFAULT,
	DISCOVERY_SCORE_ANCHOR,
	DISCOVERY_SCORE_HREF,
	DISCOVERY_SCORE_MAX,
	DISCOVERY_SETUP_POINTS,
	DISCOVERY_STEP_STAGES,
	DISCOVERY_TIER_LABEL,
	type DiscoveryAction,
	type DiscoveryBlocker,
	type DiscoveryChecklistItem,
	type DiscoveryFactor,
	type DiscoveryFactorId,
	type DiscoveryJourneyPhase,
	discoveryJourneyPhase,
	type DiscoveryPhase,
	type DiscoveryScore,
	discoverySetupComplete,
	type DiscoveryStage,
	discoveryStageComplete,
	discoveryStageOf,
	discoveryStageUnlocked,
	type DiscoveryStepPart,
	discoveryStepRequired,
	type DiscoverySubjectType,
	type DiscoveryTier,
	discoveryTierOf,
	FREELANCER_PROFILE_PARTS,
	FREELANCER_SETUP_STEPS,
	FREELANCER_STEP_GROUPS,
	growthActions,
	TEAM_PROFILE_PARTS,
	TEAM_SETUP_STEPS,
} from "@projective/types/explore";
import type { IconName } from "@ui/icons/core/paths.tsx";
import type { DevDiscoveryScore } from "@web/utils/dev-seam.ts";
import { scoreHelpHref } from "./score-help.ts";
import { stepIcon } from "./step-icons.ts";

export { DISCOVERY_SCORE_ANCHOR, DISCOVERY_SCORE_HREF };

/**
 * score-model — the Discovery Score card's whole model (Decision #675), pure so every phase and tier
 * is unit-tested: the headline figures, the two-segment bar, the checklist rows with their points,
 * the gate's one line, the growth actions, and the score the Dev Context Switcher substitutes.
 *
 * The rule itself lives in SQL (`search.fn_compute_*_discovery_score`); nothing here scores a real
 * seller. The simulation only rebuilds the SQL's result for a chosen position, in the SQL's own words
 * (`score-model.test.ts` pins every title to 00001400).
 */

// #region Copy
/** The section's heading, and the account popover row's label. */
export const DISCOVERY_SCORE_TITLE = "Discovery Score";

/** The growth view's sub-heading over the actions. */
export const INSIGHTS_TITLE = "Momentum & score insights";

/** The one quiet line when every signal earns in full. */
export const SCORE_COMPLETE_LINE = "Every signal is earning in full. Keep delivering to hold it.";

/** The divider over the steps already done (Decision #689). */
export const COMPLETED_LABEL = "Completed";

/** The divider over a set of alternative steps still open: any one of them finishes setup. */
export const CHOICE_LABEL = "Any one of these takes you live";

/** The divider over alternatives left open once another of their set finished setup. */
export const EXTRA_LABEL = "Extra points";

/** What each gate condition no setup step covers asks for. */
const UNCOVERED_CLAUSE: Partial<Record<DiscoveryBlocker, string>> = {
	availability: "turn your availability back on",
	visibility: "make your profile public",
};
// #endregion

// #region Figures
/** `17 / 100`. */
export function scoreFigure(score: number): string {
	return `${score} / ${DISCOVERY_SCORE_MAX}`;
}

/** The tier as the product says it. */
export function tierLabel(tier: DiscoveryTier): string {
	return DISCOVERY_TIER_LABEL[tier];
}

/** `3 pts`, `1 pt`: a count of points, singular at one. */
export function ptsLabel(points: number): string {
	return `${points} ${Math.abs(points) === 1 ? "pt" : "pts"}`;
}

/** The week's change as meta: `+3 pts this week`, `−1 pt this week`; `null` with no history. */
export function weekDeltaLabel(delta: number | null): string | null {
	if (delta === null) return null;
	if (delta === 0) return "No change this week";
	return delta > 0 ? `+${ptsLabel(delta)} this week` : `−${ptsLabel(Math.abs(delta))} this week`;
}

/** `+12 pts` for points still open on a step or signal; the full points once it is done. */
export function pointsLabel(points: number, earned: number, done: boolean): string {
	return `+${ptsLabel(done ? points : Math.max(0, points - earned))}`;
}

/** The bar's two segments, each `0`–`100`: setup (0–40) and growth (40–100). */
export interface ScoreBar {
	setup: number;
	growth: number;
}

/**
 * How full each segment is, from each phase's own points — not from the score, because a seller who
 * finished setup on one of the first offers (Decision #689) is in growth with fewer than 40 setup
 * points. Growth is drawn only once setup is complete, as the score counts it.
 */
export function scoreBar(
	s: Pick<DiscoveryScore, "phase" | "setupPoints" | "growthPoints">,
): ScoreBar {
	const setup = Math.min(Math.max(s.setupPoints, 0), DISCOVERY_SETUP_POINTS);
	const growthMax = DISCOVERY_SCORE_MAX - DISCOVERY_SETUP_POINTS;
	const growth = s.phase === "growth" ? Math.min(Math.max(s.growthPoints, 0), growthMax) : 0;
	return {
		setup: Math.round((setup / DISCOVERY_SETUP_POINTS) * 100),
		growth: Math.round((growth / growthMax) * 100),
	};
}

/** The bar's spoken value: `17 of 100, Foundation`. */
export function scoreValueText(score: number, tier: DiscoveryTier): string {
	return `${score} of ${DISCOVERY_SCORE_MAX}, ${tierLabel(tier)}`;
}
// #endregion

// #region Rows
/** A labelled way forward: the gate line's one control. */
export interface ScoreRowAction {
	label: string;
	href: string;
}

/**
 * One atomic part of a composite step, as the accordion draws it (Decision #687): `Upload a profile
 * photo`, `+2 pts`, done or not, and the address that opens its one editor.
 */
export interface ScorePartRow {
	id: string;
	title: string;
	done: boolean;
	href: string;
	/** The part's points, as `+2 pts`. */
	points: string;
	/** The same, as a number — the celebration toast and the empty blocks' hints read it. */
	value: number;
	/** The glyph in the part's icon well (`image` for the photo, Decision #716). */
	icon: IconName;
}

/**
 * One checklist or growth row, ready for `DiscoveryChecklistRow`. The whole row is its one control:
 * no step carries a second control inside it (Decision #689 retired the gate step's nested
 * `Verify identity` button — the row's own link goes to the same place).
 */
export interface ScoreRow {
	id: string;
	title: string;
	subtitle: string | null;
	done: boolean;
	href: string;
	/** `+12 pts`. */
	points: string;
	/** `Unlocks Explore` on the open step that opens the gate. */
	unlocks: string | null;
	/**
	 * Whether setup still needs this row: open, and not an alternative whose set another step already
	 * finished (that one is extra points). Always `false` once done; `true` for a growth action.
	 */
	required: boolean;
	/** The set of alternatives the step belongs to (`first_offer`), or `null`. */
	group: string | null;
	/** The journey phase the row belongs to (Decision #690); a growth action's is `growth`. */
	stage: DiscoveryJourneyPhase;
	/** A composite step's atomic parts (the accordion's rows); empty for a single-action row. */
	parts: ScorePartRow[];
	/** `2 of 5` over the parts; `null` for a single-action row. */
	partsDone: string | null;
	/** The glyph in the row's icon well (Decision #716). */
	icon: IconName;
}

/**
 * What a checklist row and a step group draw (Decision #719): a Discovery Score's `ScoreRow`, or a
 * business's Readiness step (`readinessCard`) — so a person, a team and a business share the house
 * row, the accordion and the phase popover. A `null` href is a step the viewer may not take: listed,
 * never linked.
 */
export interface StepRowView {
	id: string;
	title: string;
	subtitle: string | null;
	done: boolean;
	href: string | null;
	/** `+12 pts`. */
	points: string;
	/** `Unlocks Explore`, or `null`. */
	unlocks: string | null;
	parts: readonly StepPartView[];
	/** `2 of 5` over the parts; `null` for a single-action row. */
	partsDone: string | null;
	icon: IconName;
}

/** One part of a step, as the accordion draws it; a `null` href is listed, never linked. */
export interface StepPartView {
	id: string;
	title: string;
	done: boolean;
	href: string | null;
	/** `+2 pts`. */
	points: string;
	icon: IconName;
}

/**
 * One labelled run of rows in the setup list (Decision #689): the steps setup still needs, a set of
 * alternatives any one of which finishes it, alternatives left over as extra points, and the steps
 * already done — always last, under `Completed`.
 */
export interface ScoreRowSection {
	id: "open" | "choice" | "extra" | "done";
	/** The muted divider over the run; `null` for the first, unlabelled run. */
	label: string | null;
	rows: ScoreRow[];
}

/** A part of a step as a row. */
export function partRow(part: DiscoveryStepPart): ScorePartRow {
	return {
		id: part.id,
		title: part.title,
		done: part.done,
		href: part.href,
		points: `+${ptsLabel(part.points)}`,
		value: part.points,
		icon: stepIcon(part.id),
	};
}

/**
 * A Phase 1 step as a row. `checklist` is the whole list, so an alternative whose set is already
 * finished reads as extra points rather than as setup; without it every open step is required.
 */
export function checklistRow(
	item: DiscoveryChecklistItem,
	checklist: readonly DiscoveryChecklistItem[] = [item],
): ScoreRow {
	const parts = (item.parts ?? []).map(partRow);
	const group = item.group ?? null;
	return {
		id: item.id,
		title: item.title,
		subtitle: item.subtitle || null,
		done: item.completed,
		href: item.href,
		points: pointsLabel(item.points, item.earned, item.completed),
		unlocks: !item.completed && item.unlocks === "explore" ? "Unlocks Explore" : null,
		required: discoveryStepRequired(
			{ completed: item.completed, group },
			checklist.map((c) => ({
				completed: c.completed,
				group: c.group ?? null,
			})),
		),
		group,
		stage: discoveryStageOf(item),
		parts,
		partsDone: parts.length > 0 ? `${parts.filter((p) => p.done).length} of ${parts.length}` : null,
		icon: stepIcon(item.id),
	};
}

/** A growth action as a row. */
export function actionRow(action: DiscoveryAction): ScoreRow {
	return {
		id: action.id,
		title: action.title,
		subtitle: null,
		done: false,
		href: action.href,
		points: `+${ptsLabel(action.gain)}`,
		unlocks: null,
		required: true,
		group: null,
		stage: "growth",
		parts: [],
		partsDone: null,
		icon: stepIcon(action.id, action.factor),
	};
}

/**
 * The setup list's runs (Decision #689), each in the steps' designed order: what setup still needs
 * first, then any open set of alternatives under {@link CHOICE_LABEL}, then alternatives left over
 * as {@link EXTRA_LABEL}, and the steps already done last under {@link COMPLETED_LABEL}. Empty runs
 * are dropped.
 */
export function setupSections(rows: readonly ScoreRow[]): ScoreRowSection[] {
	const sections: ScoreRowSection[] = [
		{ id: "open", label: null, rows: rows.filter((r) => !r.done && r.required && !r.group) },
		{
			id: "choice",
			label: CHOICE_LABEL,
			rows: rows.filter((r) => !r.done && r.required && !!r.group),
		},
		{ id: "extra", label: EXTRA_LABEL, rows: rows.filter((r) => !r.done && !r.required) },
		{ id: "done", label: COMPLETED_LABEL, rows: rows.filter((r) => r.done) },
	];
	return sections.filter((s) => s.rows.length > 0);
}
// #endregion

// #region The gate's one line
/** A gate condition no open setup step already asks for, and its one way forward. */
export interface ScoreGate {
	text: string;
	cta: ScoreRowAction | null;
}

/** `a`, `a and b`. */
function joinClauses(clauses: readonly string[]): string {
	if (clauses.length <= 1) return clauses[0] ?? "";
	return `${clauses.slice(0, -1).join(", ")} and ${clauses[clauses.length - 1]}`;
}

/**
 * The gate line, only for conditions the checklist does not carry: a freelancer's availability and
 * public profile (Decision #675 ruling (c)). Identity and payout are the payouts step; a team's
 * status, visibility and members are its profile and roster steps.
 */
export function scoreGate(score: DiscoveryScore): ScoreGate | null {
	if (score.subjectType !== "freelancer") return null;
	const open = score.blockers.filter((b) => UNCOVERED_CLAUSE[b] !== undefined);
	if (open.length === 0) return null;
	const clauses = open.map((b) => UNCOVERED_CLAUSE[b] as string);
	const handle = score.handle.replace(/^@+/, "");
	const first = open[0];
	return {
		text: `Explore's people rails show only sellers who can be hired. To appear there, ${
			joinClauses(clauses)
		}.`,
		cta: first === "availability"
			? { label: "Turn on availability", href: `/@${handle}#availability` }
			: { label: "Make profile public", href: "/settings/profile#visibility" },
	};
}
// #endregion

// #region The journey (Decision #690)
/**
 * One phase of the journey as the full view's phase list draws it: `Phase 2 · Profile & trust`, its
 * state, and one meta fact. `done` — every step set complete; `current` — the phase the owner stands
 * in; `open` — unlocked and unfinished but not current (Profile & trust while an Account step is
 * still open); `locked` — out of sight until an earlier phase finishes (Go live behind Profile &
 * trust, Optimization behind setup).
 */
export interface JourneyStep {
	id: DiscoveryJourneyPhase;
	n: number;
	label: string;
	/** `Phase 2`. */
	phase: string;
	state: "done" | "current" | "open" | "locked";
	/** `2 of 3 done`, `Opens after Phase 2`, `12 / 60 pts`. */
	note: string;
}

/**
 * A phase as any score's phase list draws it (Decision #716): a Discovery Score's journey step, or a
 * business's Readiness phase (`Phase 3 · Trust & money`), whose ids are its own.
 */
export type JourneyEntry = Omit<JourneyStep, "id" | "n"> & { id: string };

/** One phase's segment of a phase bar: its share of the scale (its points) and how full it is. */
export interface PhaseSegment {
	id: string;
	/** The phase's points: the segment's width relative to the others. */
	weight: number;
	/** How much of the phase is earned, `0`–`100`. */
	fill: number;
}

/** The active phase as the strip and the popover name it. */
export interface JourneyCurrent {
	id: DiscoveryJourneyPhase;
	/** `Phase 2`. */
	phase: string;
	label: string;
}

/** `Phase 2`. */
export function phaseName(n: number): string {
	return `Phase ${n}`;
}

const JOURNEY_BY_ID = Object.fromEntries(DISCOVERY_JOURNEY.map((p) => [p.id, p])) as Record<
	DiscoveryJourneyPhase,
	(typeof DISCOVERY_JOURNEY)[number]
>;

/** The step sets of a stage that are done, over the sets it has (the setup rule's sets). */
function stageProgress(
	stage: DiscoveryStage,
	checklist: readonly DiscoveryChecklistItem[],
): { done: number; total: number } {
	const sets = new Map<string, boolean>();
	for (const item of checklist) {
		if (discoveryStageOf(item) !== stage) continue;
		const key = item.group ?? `step:${item.id}`;
		sets.set(key, (sets.get(key) ?? false) || item.completed);
	}
	return { done: [...sets.values()].filter(Boolean).length, total: sets.size };
}

/**
 * The journey's phases for a score (Decision #690). A setup stage with no steps (a team has no
 * Account step) is left out; the phases keep their numbers, so a team reads Phase 2 → 3 → 4.
 */
export function journeySteps(s: DiscoveryScore): JourneyStep[] {
	const current = discoveryJourneyPhase(s.checklist, s.phase);
	const setupDone = s.phase === "growth";
	return DISCOVERY_JOURNEY.flatMap((p): JourneyStep[] => {
		const base = { id: p.id, n: p.n, label: p.label, phase: phaseName(p.n) };
		if (p.id === "growth") {
			const growthMax = DISCOVERY_SCORE_MAX - DISCOVERY_SETUP_POINTS;
			return [{
				...base,
				state: setupDone ? "current" : "locked",
				note: setupDone
					? `${s.growthPoints} / ${growthMax} pts`
					: `Opens after ${phaseName(JOURNEY_BY_ID.go_live.n)}`,
			}];
		}
		const { done, total } = stageProgress(p.id, s.checklist);
		if (total === 0) return [];
		const complete = discoveryStageComplete(p.id, s.checklist);
		const unlocked = discoveryStageUnlocked(p.id, s.checklist);
		const state: JourneyStep["state"] = complete
			? "done"
			: !unlocked
			? "locked"
			: p.id === current
			? "current"
			: "open";
		const note = state === "done"
			? "Complete"
			: state === "locked"
			? `Opens after ${phaseName(JOURNEY_BY_ID.trust.n)}`
			: p.id === "go_live"
			? "Any one takes you live"
			: `${done} of ${total} done`;
		return [{ ...base, state, note }];
	});
}

/** The phase the owner stands in, as the strip and the popover name it. */
export function journeyCurrent(s: Pick<DiscoveryScore, "checklist" | "phase">): JourneyCurrent {
	const id = discoveryJourneyPhase(s.checklist, s.phase);
	const p = JOURNEY_BY_ID[id];
	return { id, phase: phaseName(p.n), label: p.label };
}
// #endregion

// #region The card's model
/** Everything the card renders. */
export interface ScoreCardModel {
	phase: DiscoveryPhase;
	score: number;
	tier: DiscoveryTier;
	/** `17 / 100`. */
	figure: string;
	tierName: string;
	/** `+3 pts this week`, or `null`. */
	delta: string | null;
	/** `Shown in Explore` once the seller stands on the rails. */
	rail: string | null;
	bar: ScoreBar;
	valueText: string;
	gate: ScoreGate | null;
	/**
	 * Setup: every step of an unlocked phase, in the journey's order — a locked phase's steps are not
	 * here at all (Decision #690: Go live stays out of sight until Profile & trust is complete).
	 * Growth: the first offers still open (extra points, Decision #689), then the top actions.
	 */
	rows: ScoreRow[];
	/** Setup: the rows as the list draws them — open first, done last ({@link setupSections}). */
	sections: ScoreRowSection[];
	/** Growth with nothing left to act on. */
	complete: boolean;
	/** What the next threshold opens, in one sentence; `null` once the seller is on the rails. */
	unlock: string | null;
	/** The phase the owner stands in (Decision #690). */
	current: JourneyCurrent;
	/** The four phases, each with its state. */
	journey: JourneyStep[];
	/**
	 * The active phase's open rows, as the strip's popover lists them: setup — the current phase's
	 * open steps (a set of alternatives whole); growth — the rows.
	 */
	activeRows: ScoreRow[];
	/** The active phase's progress as meta (`1 of 3 done`). */
	activeNote: string;
	/**
	 * The footer link's address (Decision #716): the help page that explains every score, at this
	 * subject's own section (`/help/discovery-score`, `…#teams`).
	 */
	helpHref: string;
}

/**
 * What the score's next threshold opens (Decision #687), from the score's own facts: finishing setup
 * starts the growth points, and Explore's curated rails open at `railMinScore` once the gate is
 * clear. Setup is finished by its steps, not by a figure — a freelancer finishes it on any one first
 * offer (Decision #689) — so the line names no number for it.
 */
export function unlockLine(s: DiscoveryScore): string | null {
	if (s.railEligible) return null;
	const rails = `Explore's discovery rails open at ${s.railMinScore}`;
	if (s.phase === "setup") {
		const gate = s.subjectType === "team"
			? "two verified members are seated"
			: "your identity and payouts are verified";
		const growth = phaseName(JOURNEY_BY_ID.growth.n);
		return `Finish setup to start ${growth}'s growth points. ${rails} once ${gate}.`;
	}
	return s.isMarketplaceEligible
		? `${rails}: ${ptsLabel(Math.max(0, s.railMinScore - s.score))} to go.`
		: `${rails} once your profile can be hired.`;
}

/** The card's model from the owner's score. */
export function scoreCardModel(s: DiscoveryScore): ScoreCardModel {
	const growth = s.phase === "growth";
	const actions = growth ? growthActions(s.factors) : [];
	// A locked phase's steps are left out whole, done or not (Decision #690).
	const steps = s.checklist
		.filter((item) => discoveryStageUnlocked(discoveryStageOf(item), s.checklist))
		.map((item) => checklistRow(item, s.checklist));
	// A first offer skipped on the way through setup stays open as extra points (Decision #689).
	const extras = growth ? steps.filter((row) => !row.done) : [];
	const rows = growth ? [...extras, ...actions.map(actionRow)] : steps;
	const current = journeyCurrent(s);
	const journey = journeySteps(s);
	const activeRows = growth
		? rows
		: rows.filter((row) => !row.done && row.stage === current.id && (row.required || !!row.group));
	return {
		phase: s.phase,
		score: s.score,
		tier: s.tier,
		figure: scoreFigure(s.score),
		tierName: tierLabel(s.tier),
		delta: weekDeltaLabel(s.weekDelta),
		rail: s.railEligible ? "Shown in Explore" : null,
		bar: scoreBar(s),
		valueText: scoreValueText(s.score, s.tier),
		gate: scoreGate(s),
		rows,
		sections: growth ? [] : setupSections(steps),
		complete: growth && rows.length === 0,
		unlock: unlockLine(s),
		current,
		journey,
		activeRows,
		activeNote: journey.find((p) => p.id === current.id)?.note ?? "",
		helpHref: scoreHelpHref(s.subjectType),
	};
}
// #endregion

// #region Dev simulation
/** The SQL's step copy, by subject and step id (`score-model.test.ts` pins the titles to 00001400). */
interface StepCopy {
	title: string;
	/** The subtitle and href while open, then once done. */
	open: { subtitle: string; href: (base: string) => string };
	done: { subtitle: string; href: (base: string) => string };
	/** The subtitle and href when partly earned. */
	partial?: { subtitle: string; href: (base: string) => string };
}

/** A freelancer's steps; `base` is the profile path (`/@handle`). */
export const FREELANCER_STEP_COPY: Readonly<Record<string, StepCopy>> = {
	setup_account: {
		title: "Verify email & account details",
		open: {
			subtitle: "Confirm your email, then add your name and date of birth",
			href: () => "/settings/account#emails",
		},
		partial: {
			subtitle: "Add your full name and date of birth",
			href: (base) => `${base}#basics`,
		},
		done: {
			subtitle: "Email confirmed and account details complete",
			href: () => "/settings/account",
		},
	},
	setup_profile: {
		title: "Complete your profile",
		open: {
			subtitle: "Still to add: photo, headline, story, skills, working hours",
			href: (base) => `${base}#photo`,
		},
		partial: {
			subtitle: "Still to add: skills, working hours",
			href: (base) => `${base}#skills`,
		},
		done: {
			subtitle: "Photo, headline, story, skills and hours are all in",
			href: (base) => base,
		},
	},
	// The gate as two steps (Decision #690): identity, then payout.
	setup_identity: {
		title: "Verify your identity",
		open: {
			subtitle: "A quick ID check, so clients can hire you",
			href: () => "/settings/verification#identity-check",
		},
		done: { subtitle: "Identity verified", href: () => "/settings/verification" },
	},
	setup_payout: {
		title: "Add a payout account",
		open: {
			subtitle: "The account escrow pays your earnings into",
			href: () => "/settings/verification#payouts",
		},
		done: { subtitle: "Payouts ready", href: () => "/settings/verification" },
	},
	// The first offers (Decision #689): three alternatives, any one of which finishes setup.
	setup_first_service: {
		title: "Publish a service",
		open: {
			subtitle: "A live service lets clients hire you straight from your profile",
			href: () => "/catalogue?create=service",
		},
		done: {
			subtitle: "Your first service is live in the catalogue",
			href: () => "/catalogue?type=service",
		},
	},
	setup_first_product: {
		title: "Publish a digital product",
		open: {
			subtitle: "A template, asset or guide clients can buy and download",
			href: () => "/catalogue?create=product",
		},
		done: {
			subtitle: "Your first product is live in the catalogue",
			href: () => "/catalogue?type=product",
		},
	},
	setup_first_proposal: {
		title: "Send a proposal",
		open: {
			subtitle: "Pitch an open project that fits your skills",
			href: () => "/explore?category=projects",
		},
		done: { subtitle: "Your first proposal is out", href: () => "/explore?category=projects" },
	},
};

/** A team's steps; `base` is the console path (`/teams/slug`). */
export const TEAM_STEP_COPY: Readonly<Record<string, StepCopy>> = {
	setup_team_profile: {
		title: "Complete the team profile",
		open: {
			subtitle: "Still to add: photo, headline, story, showcase",
			href: (base) => `${base}/profile#photo`,
		},
		partial: {
			subtitle: "Still to add: story, showcase",
			href: (base) => `${base}/profile#story`,
		},
		done: {
			subtitle: "Photo, headline, story and showcase are all in",
			href: (base) => `${base}/profile`,
		},
	},
	setup_roster: {
		title: "Seat two verified members in different roles",
		open: {
			subtitle: "Members count once their identity and payout account are verified",
			href: (base) => `${base}/members`,
		},
		partial: {
			subtitle: "One verified member seated; one more to go",
			href: (base) => `${base}/members`,
		},
		done: {
			subtitle: "Two verified members in different roles",
			href: (base) => `${base}/members`,
		},
	},
	setup_team_payout: {
		title: "Agree the payout split",
		open: {
			subtitle: "Set how the team's earnings divide between its members",
			href: (base) => `${base}/payouts`,
		},
		done: {
			subtitle: "Every member knows their share of a payout",
			href: (base) => `${base}/payouts`,
		},
	},
	setup_team_publish: {
		title: "Publish the team",
		open: {
			subtitle: "Publish the team and make it public",
			href: (base) => `${base}/settings`,
		},
		done: { subtitle: "The team is live and public", href: (base) => `${base}/settings` },
	},
	setup_first_offer: {
		title: "Publish a team service or product, or send a team proposal",
		open: {
			subtitle: "A live listing or a proposal puts the team in front of buyers",
			href: (base) => `${base}/catalogue?create=service`,
		},
		done: {
			subtitle: "The team has a live listing in the catalogue",
			href: (base) => `${base}/catalogue`,
		},
	},
};

/**
 * The SQL's `setup_profile` parts (Decision #687): each part's title and the anchor on the owner's
 * page that opens its editor (`score-model.test.ts` pins the titles to 00001400).
 */
export const FREELANCER_PROFILE_PART_COPY: Readonly<
	Record<string, { title: string; anchor: string }>
> = {
	photo: { title: "Add a profile photo", anchor: "photo" },
	headline: { title: "Write a headline", anchor: "headline" },
	bio: { title: "Write your story", anchor: "story" },
	skills: { title: "Add skills", anchor: "skills" },
	hours: { title: "Set working hours", anchor: "availability" },
};

/**
 * The SQL's `setup_team_profile` parts (Decision #719), each opening its editor on the console's
 * Profile (`score-model.test.ts` pins the titles to 00001400).
 */
export const TEAM_PROFILE_PART_COPY: Readonly<Record<string, { title: string; anchor: string }>> = {
	photo: { title: "Add the team photo", anchor: "photo" },
	headline: { title: "Write a headline", anchor: "headline" },
	bio: { title: "Write the team's story", anchor: "story" },
	showcase: { title: "Show two pieces of work", anchor: "showcase" },
};

/**
 * A profile step's parts for `earned` points: the SQL's order, the first ones done. `page` is the page
 * whose anchors open the editors (`/@ren`, a team's `/teams/slug/profile`).
 */
function simulatedParts(
	subjectType: DiscoverySubjectType,
	page: string,
	earned: number,
): DiscoveryStepPart[] {
	const team = subjectType === "team";
	const weights = team ? TEAM_PROFILE_PARTS : FREELANCER_PROFILE_PARTS;
	const copies = team ? TEAM_PROFILE_PART_COPY : FREELANCER_PROFILE_PART_COPY;
	let left = earned;
	return weights.map((w) => {
		const done = left >= w.points;
		if (done) left -= w.points;
		const copy = copies[w.id];
		return {
			id: w.id,
			title: copy.title,
			points: w.points,
			done,
			href: `${page}#${copy.anchor}`,
		};
	});
}

/** The SQL's factor titles. */
export const FACTOR_TITLES: Readonly<Record<DiscoveryFactorId, string>> = {
	catalog: "Catalogue & offerings",
	ratings: "Ratings & buyer reviews",
	standing: "Standing & delivery",
	search: "Search & responsiveness",
};

/** The SQL's signal titles and hrefs by subject (`null`: earned only by doing the work). */
export function signalCopy(
	subjectType: DiscoverySubjectType,
	base: string,
): Readonly<Record<string, { title: string; href: string | null }>> {
	const team = subjectType === "team";
	const catalogue = team ? `${base}/catalogue` : "/catalogue";
	return {
		catalog_listings: {
			title: "Publish four services or digital products",
			href: `${catalogue}?create=1`,
		},
		catalog_portfolio: {
			title: "Show three pieces of work",
			href: team ? `${base}/profile` : `${base}#work`,
		},
		catalog_media: { title: "Give every listing a cover image", href: catalogue },
		catalog_rated: { title: "Earn a rating on every service", href: null },
		ratings_average: { title: "Hold a 4.8★ average", href: null },
		ratings_volume: { title: "Collect ten reviews", href: null },
		ratings_repeat: { title: "Win repeat buyers", href: null },
		standing_score: { title: "Raise your Standing", href: null },
		standing_delivery: { title: "Deliver on time and on estimate", href: null },
		standing_stages: { title: "Complete ten stages", href: null },
		search_skills: team
			? { title: "Cover six catalogue skills across the team", href: `${base}/catalogue` }
			: { title: "List six skills from the skills catalogue", href: `${base}#skills` },
		search_available: team
			? { title: "Keep a member available for work", href: `${base}/members` }
			: { title: "Show as available for work", href: `${base}#availability` },
		search_response: { title: "Reply to new messages within a day", href: "/messages" },
	};
}

type SimPosition = Exclude<DevDiscoveryScore, "auto">;

/** The steps whose completion opens the eligibility gate (`unlocks: 'explore'` in the SQL). */
const EXPLORE_STEPS: ReadonlySet<string> = new Set([
	"setup_identity",
	"setup_payout",
	"setup_roster",
]);

/** Each simulated position's step points, by subject and step id. */
const SIM_STEPS: Record<DiscoverySubjectType, Record<SimPosition, Record<string, number>>> = {
	freelancer: {
		// 7 (Phase 1): the email confirmed, no name or date of birth yet; two profile parts.
		account: { setup_account: 3, setup_profile: 4 },
		// 11 (Phase 2): email and details, three of the five profile parts.
		gated: { setup_account: 5, setup_profile: 6 },
		// 27 (Phase 3): everything but a first offer.
		setup: { setup_account: 5, setup_profile: 10, setup_identity: 6, setup_payout: 6 },
		// 36: setup finished on a service and a proposal; the product is still open as extra points.
		emerging: {
			setup_account: 5,
			setup_profile: 10,
			setup_identity: 6,
			setup_payout: 6,
			setup_first_service: 5,
			setup_first_proposal: 4,
		},
		established: {
			setup_account: 5,
			setup_profile: 10,
			setup_identity: 6,
			setup_payout: 6,
			setup_first_service: 5,
			setup_first_product: 4,
			setup_first_proposal: 4,
		},
		top_tier: {
			setup_account: 5,
			setup_profile: 10,
			setup_identity: 6,
			setup_payout: 6,
			setup_first_service: 5,
			setup_first_product: 4,
			setup_first_proposal: 4,
		},
	},
	team: {
		// A team has no Account step: its Phase 1 position is its gated one.
		account: { setup_team_profile: 4, setup_roster: 4 },
		// 8: two profile parts (the photo and the headline), one verified member.
		gated: { setup_team_profile: 4, setup_roster: 4 },
		// 27: everything but a first offer.
		setup: {
			setup_team_profile: 8,
			setup_roster: 12,
			setup_team_payout: 4,
			setup_team_publish: 3,
		},
		emerging: {
			setup_team_profile: 8,
			setup_roster: 12,
			setup_team_payout: 4,
			setup_team_publish: 3,
			setup_first_offer: 13,
		},
		established: {
			setup_team_profile: 8,
			setup_roster: 12,
			setup_team_payout: 4,
			setup_team_publish: 3,
			setup_first_offer: 13,
		},
		top_tier: {
			setup_team_profile: 8,
			setup_roster: 12,
			setup_team_payout: 4,
			setup_team_publish: 3,
			setup_first_offer: 13,
		},
	},
};

/**
 * Each simulated position's signal points (the same for both subjects), each one the SQL could
 * produce. The growth scores add the position's setup points (40 with every first offer in).
 */
const SIM_SIGNALS: Record<SimPosition, Record<string, number>> = {
	account: { search_available: 2, search_response: 3 },
	gated: { search_available: 2, search_response: 3 },
	setup: { search_skills: 1, search_available: 2, search_response: 3 },
	// +16: a first listing with a cover, one piece of work and three catalogue skills — 52 for a
	// freelancer one first offer short (Decision #689), 56 for a team.
	emerging: {
		catalog_listings: 2,
		catalog_portfolio: 2,
		catalog_media: 4,
		search_skills: 3,
		search_available: 2,
		search_response: 3,
	},
	// 77: three listings and three pieces of work, four five-star reviews, a healthy Standing.
	established: {
		catalog_listings: 6,
		catalog_portfolio: 5,
		catalog_media: 4,
		catalog_rated: 2,
		ratings_average: 6,
		ratings_volume: 2,
		standing_score: 4,
		standing_stages: 1,
		search_skills: 2,
		search_available: 2,
		search_response: 3,
	},
	// 91: near the top, room left on repeat buyers and delivery history.
	top_tier: {
		catalog_listings: 8,
		catalog_portfolio: 5,
		catalog_media: 4,
		catalog_rated: 3,
		ratings_average: 7,
		ratings_volume: 4,
		ratings_repeat: 1,
		standing_score: 5,
		standing_delivery: 4,
		standing_stages: 2,
		search_skills: 3,
		search_available: 2,
		search_response: 3,
	},
};

const SIM_WEEK_DELTA: Record<SimPosition, number | null> = {
	account: null,
	gated: null,
	setup: 12,
	emerging: 3,
	established: 2,
	top_tier: 1,
};

/**
 * The score the Dev Context Switcher substitutes for `position` (Decision #675): the SQL's steps,
 * factors, signals, titles and routes, with the points and blockers of that position. `null` for
 * `auto`.
 */
export function simulatedScore(
	position: DevDiscoveryScore,
	subjectType: DiscoverySubjectType,
	handle: string,
): DiscoveryScore | null {
	if (position === "auto") return null;
	const bare = handle.replace(/^@+/, "");
	const base = subjectType === "team" ? `/teams/${bare}` : `/@${bare}`;
	const steps = subjectType === "team" ? TEAM_SETUP_STEPS : FREELANCER_SETUP_STEPS;
	const copy = subjectType === "team" ? TEAM_STEP_COPY : FREELANCER_STEP_COPY;
	const earnedSteps = SIM_STEPS[subjectType][position];
	const checklist: DiscoveryChecklistItem[] = steps.map((w) => {
		const c = copy[w.id];
		const earned = earnedSteps[w.id] ?? 0;
		const completed = earned >= w.points;
		const branch = completed ? c.done : earned > 0 && c.partial ? c.partial : c.open;
		return {
			id: w.id,
			title: c.title,
			subtitle: branch.subtitle,
			points: w.points,
			earned,
			completed,
			href: branch.href(base),
			unlocks: EXPLORE_STEPS.has(w.id) ? "explore" : null,
			parts: w.id === "setup_profile"
				? simulatedParts(subjectType, base, earned)
				: w.id === "setup_team_profile"
				? simulatedParts(subjectType, `${base}/profile`, earned)
				: [],
			group: subjectType === "freelancer" ? FREELANCER_STEP_GROUPS[w.id] ?? null : null,
			stage: DISCOVERY_STEP_STAGES[w.id] ?? null,
		};
	});
	const signals = signalCopy(subjectType, base);
	const earnedSignals = SIM_SIGNALS[position];
	const factors: DiscoveryFactor[] = DISCOVERY_FACTORS.map((f) => {
		const list = f.signals.map((s) => ({
			id: s.id,
			title: signals[s.id].title,
			points: s.points,
			earned: Math.min(s.points, earnedSignals[s.id] ?? 0),
			href: signals[s.id].href,
		}));
		return {
			id: f.id,
			title: FACTOR_TITLES[f.id],
			points: f.points,
			earned: Math.min(f.points, list.reduce((sum, s) => sum + s.earned, 0)),
			signals: list,
		};
	});
	const setupPoints = checklist.reduce((sum, item) => sum + item.earned, 0);
	const growthPoints = factors.reduce((sum, f) => sum + f.earned, 0);
	const setupDone = discoverySetupComplete(checklist);
	const score = Math.min(DISCOVERY_SCORE_MAX, setupPoints + (setupDone ? growthPoints : 0));
	const blockers: DiscoveryBlocker[] = position !== "gated" && position !== "account"
		? []
		: subjectType === "team"
		? ["members"]
		: ["identity", "payout"];
	const isMarketplaceEligible = blockers.length === 0;
	return {
		subjectType,
		handle: bare,
		score,
		tier: discoveryTierOf(score),
		phase: setupDone ? "growth" : "setup",
		setupPoints,
		growthPoints,
		isMarketplaceEligible,
		blockers,
		checklist,
		factors,
		railMinScore: DISCOVERY_RAIL_MIN_SCORE_DEFAULT,
		railEligible: isMarketplaceEligible && score >= DISCOVERY_RAIL_MIN_SCORE_DEFAULT,
		weekDelta: SIM_WEEK_DELTA[position],
	};
}
// #endregion
