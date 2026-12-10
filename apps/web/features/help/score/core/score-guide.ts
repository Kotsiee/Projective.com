import {
	DISCOVERY_FACTORS,
	DISCOVERY_JOURNEY,
	DISCOVERY_RAIL_MIN_SCORE_DEFAULT,
	DISCOVERY_SCORE_MAX,
	DISCOVERY_SETUP_POINTS,
	DISCOVERY_STEP_STAGES,
	DISCOVERY_TIER_FLOOR,
	DISCOVERY_TIER_LABEL,
	type DiscoveryFactorId,
	type DiscoveryJourneyPhase,
	type DiscoverySubjectType,
	type DiscoveryTier,
	type DiscoveryWeight,
	FREELANCER_PROFILE_PARTS,
	FREELANCER_SETUP_STEPS,
	FREELANCER_STEP_GROUPS,
	TEAM_PROFILE_PARTS,
	TEAM_SETUP_STEPS,
} from "@projective/types/explore";
import {
	type BusinessReadinessPartKey,
	type BusinessReadinessStepKey,
	READINESS_PHASE_LABEL,
} from "@projective/types/workspace";
import type { IconName } from "@ui/icons/core/paths.tsx";
import {
	FACTOR_TITLES,
	FREELANCER_PROFILE_PART_COPY,
	FREELANCER_STEP_COPY,
	phaseName,
	ptsLabel,
	signalCopy,
	TEAM_PROFILE_PART_COPY,
	TEAM_STEP_COPY,
} from "@features/discovery/core/score-model.ts";
import { SCORE_HELP_ANCHOR } from "@features/discovery/core/score-help.ts";
import { stepIcon } from "@features/discovery/core/step-icons.ts";

/**
 * score-guide — `/help/discovery-score`'s whole model (Decision #716): the four phases, then every
 * step's points for a person's Discovery Score, a team's and a business's Readiness Score, all read
 * from the same constants the scores and their modals use. The page cannot quote a number the score
 * does not award.
 *
 * - A person's and a team's steps and factors come from `@projective/types/explore` (pinned to
 *   `search.fn_compute_*_discovery_score` by its contract test), titled with the modal's own copy.
 * - A business's steps are {@link BUSINESS_READINESS_GUIDE}, which `score-guide.test.ts` pins to
 *   `org.fn_compute_business_setup_score` row by row.
 *
 * Pure: no DOM, no signals.
 */

// #region Copy
/** The page's title, as its h1, its `<title>` and the modals' footer link say it. */
export const SCORE_GUIDE_TITLE = "How scoring & optimization work";

/** The trail's last crumb and the eyebrow. */
export const SCORE_GUIDE_EYEBROW = "Discovery & Readiness Scores";

/** The page's lead, and its meta description. */
export const SCORE_GUIDE_LEAD =
	"How Projective's Discovery Score and Readiness Score are earned: the four phases, every step's points for people, teams and businesses, and the habits that keep a score high.";
// #endregion

// #region Shape
/** One step, part or signal as the guide lists it. */
export interface GuideStep {
	id: string;
	title: string;
	/** Whole points. */
	points: number;
	/** `+10 pts`. */
	pointsLabel: string;
	/** The glyph the step wears in the score modal. */
	icon: IconName;
	/** A composite step's parts (the profile's five), else empty. */
	parts: GuideStep[];
	/** A short qualifier in the meta register (`Any one completes setup`), or `null`. */
	note: string | null;
}

/** One phase: its number, name and total, then its steps. */
export interface GuidePhase {
	id: string;
	/** `Phase 2`. */
	phase: string;
	label: string;
	/** The phase's total, as the score caps it. */
	points: number;
	/** `+22 pts`, or `up to +60 pts` for Optimization. */
	pointsLabel: string;
	steps: GuideStep[];
}

/** One growth factor with its signals. */
export interface GuideFactor {
	id: DiscoveryFactorId;
	title: string;
	points: number;
	pointsLabel: string;
	signals: GuideStep[];
}

/** One score's breakdown. */
export interface GuideScore {
	/** The section's id: `personal`, `teams`, `businesses`. */
	anchor: string;
	title: string;
	/** Setup phases (Account → Go live, or Brand → Go live). */
	phases: GuidePhase[];
	/** Optimization's factors; empty for a business. */
	factors: GuideFactor[];
}

/** A tier of the 0–100 scale. */
export interface GuideTier {
	id: DiscoveryTier;
	label: string;
	/** `0–49`. */
	range: string;
}

/** One habit that keeps an optimised score, and the signals it earns. */
export interface GuideHabit {
	id: "showcase" | "availability" | "response" | "delivery";
	title: string;
	body: string;
	/** The signals the habit earns, summed: `up to +17 pts`. */
	pointsLabel: string;
	icon: IconName;
}

/** The four phases as the overview names them. */
export interface GuideJourneyPhase {
	id: DiscoveryJourneyPhase;
	/** `Phase 1`. */
	phase: string;
	label: string;
	/** What the phase asks for, in one sentence. */
	summary: string;
}

/** Everything `/help/discovery-score` renders. */
export interface ScoreGuide {
	journey: GuideJourneyPhase[];
	tiers: GuideTier[];
	/** Explore's curated rails open at this score (`discovery_rail_min_score`, default 50). */
	railMin: number;
	setupMax: number;
	growthMax: number;
	personal: GuideScore;
	team: GuideScore;
	business: GuideScore;
	habits: GuideHabit[];
}
// #endregion

// #region A business's Readiness Score
/** One business step as `org.fn_compute_business_setup_score` scores it. */
export interface BusinessGuideStep {
	key: BusinessReadinessStepKey;
	label: string;
	points: number;
	/** 1 Profile & trust · 2 Team · 3 Money · 4 Go live. */
	phase: number;
}

/**
 * A business's six steps in the SQL's order, with its labels and points (25 · 30 · 15 · 15 · 5 · 10 =
 * 100; Decision #719). Pinned to `00001020_functions_org_entities.sql` by `score-guide.test.ts`.
 */
export const BUSINESS_READINESS_GUIDE: readonly BusinessGuideStep[] = [
	{ key: "profile", label: "Complete the business profile", points: 25, phase: 1 },
	{ key: "kyb", label: "Verify the business", points: 30, phase: 1 },
	{ key: "invite_colleague", label: "Invite a first colleague", points: 15, phase: 2 },
	{ key: "fund_wallet", label: "Fund the business wallet", points: 15, phase: 3 },
	{ key: "spend_rules", label: "Set spend rules and an approval threshold", points: 5, phase: 3 },
	{ key: "publish", label: "Publish the business", points: 10, phase: 4 },
];

/** One part of the business profile, as the SQL scores it. */
export interface BusinessGuidePart {
	key: BusinessReadinessPartKey;
	label: string;
	points: number;
}

/** The business profile's parts in the SQL's order (10 · 5 · 5 · 5 = 25), pinned like the steps. */
export const BUSINESS_PROFILE_PARTS_GUIDE: readonly BusinessGuidePart[] = [
	{ key: "brand_mark", label: "Upload the brand mark", points: 10 },
	{ key: "headline", label: "Write a headline", points: 5 },
	{ key: "description", label: "Describe the company", points: 5 },
	{ key: "location", label: "Add the location", points: 5 },
];

/** The qualifier a business step carries on the page. */
const BUSINESS_NOTE: Partial<Record<BusinessReadinessStepKey, string>> = {
	kyb: "The owner's step",
	spend_rules: "Business Pro; included where the plan does not offer it",
};
// #endregion

// #region Builders
/** `+10 pts`. */
function plus(points: number): string {
	return `+${ptsLabel(points)}`;
}

function step(id: string, title: string, points: number, extra?: Partial<GuideStep>): GuideStep {
	return {
		id,
		title,
		points,
		pointsLabel: plus(points),
		icon: stepIcon(id),
		parts: [],
		note: null,
		...extra,
	};
}

/** A person's or a team's setup steps, grouped by journey phase in the journey's order. */
function setupPhases(
	weights: readonly DiscoveryWeight[],
	title: (id: string) => string,
	subject: DiscoverySubjectType,
): GuidePhase[] {
	return DISCOVERY_JOURNEY.flatMap((p): GuidePhase[] => {
		if (p.id === "growth") return [];
		const steps = weights
			.filter((w) => DISCOVERY_STEP_STAGES[w.id] === p.id)
			.map((w) =>
				step(w.id, title(w.id), w.points, {
					parts: w.id === "setup_profile"
						? FREELANCER_PROFILE_PARTS.map((part) =>
							step(part.id, FREELANCER_PROFILE_PART_COPY[part.id].title, part.points)
						)
						: w.id === "setup_team_profile"
						? TEAM_PROFILE_PARTS.map((part) =>
							step(part.id, TEAM_PROFILE_PART_COPY[part.id].title, part.points)
						)
						: [],
					note: subject === "freelancer" && FREELANCER_STEP_GROUPS[w.id]
						? "Any one of these completes setup"
						: null,
				})
			);
		if (steps.length === 0) return [];
		const points = steps.reduce((sum, s) => sum + s.points, 0);
		return [{
			id: p.id,
			phase: phaseName(p.n),
			label: p.label,
			points,
			pointsLabel: plus(points),
			steps,
		}];
	});
}

/** Optimization's four factors with their signals, titled for the subject. */
function factors(subject: DiscoverySubjectType): GuideFactor[] {
	const copy = signalCopy(subject, "");
	return DISCOVERY_FACTORS.map((f) => ({
		id: f.id,
		title: FACTOR_TITLES[f.id],
		points: f.points,
		pointsLabel: `up to ${plus(f.points)}`,
		signals: f.signals.map((s) => step(s.id, copy[s.id]?.title ?? s.id, s.points)),
	}));
}

/** The sum of the named signals' points: what a habit can earn. */
function signalPoints(ids: readonly string[]): number {
	return DISCOVERY_FACTORS
		.flatMap((f) => f.signals)
		.filter((s) => ids.includes(s.id))
		.reduce((sum, s) => sum + s.points, 0);
}

/** The scale's tiers, each with its range: `0–49 Foundation`. */
function tiers(): GuideTier[] {
	const order: DiscoveryTier[] = ["foundation", "emerging", "established", "top_tier"];
	return order.map((id, i) => {
		const next = order[i + 1];
		const top = next ? DISCOVERY_TIER_FLOOR[next] - 1 : DISCOVERY_SCORE_MAX;
		return { id, label: DISCOVERY_TIER_LABEL[id], range: `${DISCOVERY_TIER_FLOOR[id]}–${top}` };
	});
}

/** What each journey phase asks for. */
const JOURNEY_SUMMARY: Readonly<Record<DiscoveryJourneyPhase, string>> = {
	account: "Confirm your email and your account details. Sign-up normally completes it.",
	trust:
		"Complete your profile, verify your identity and add a payout account: the facts a client checks before hiring.",
	go_live:
		"Put your first offer in front of buyers: a service, a digital product or a proposal. Any one completes setup.",
	growth:
		"Grow past setup with your catalogue, reviews, Standing and responsiveness. These points count once setup is complete.",
};
// #endregion

// #region The guide
/** The whole page's model, from the scores' own constants. */
export function scoreGuide(railMin: number = DISCOVERY_RAIL_MIN_SCORE_DEFAULT): ScoreGuide {
	const growthMax = DISCOVERY_SCORE_MAX - DISCOVERY_SETUP_POINTS;
	const businessPhases = [1, 2, 3, 4].map((n): GuidePhase => {
		const steps = BUSINESS_READINESS_GUIDE
			.filter((s) => s.phase === n)
			.map((s) =>
				step(s.key, s.label, s.points, {
					note: BUSINESS_NOTE[s.key] ?? null,
					parts: s.key === "profile"
						? BUSINESS_PROFILE_PARTS_GUIDE.map((p) => step(p.key, p.label, p.points))
						: [],
				})
			);
		const points = steps.reduce((sum, s) => sum + s.points, 0);
		return {
			id: `business-${n}`,
			phase: phaseName(n),
			label: READINESS_PHASE_LABEL[n] ?? phaseName(n),
			points,
			pointsLabel: plus(points),
			steps,
		};
	});
	return {
		journey: DISCOVERY_JOURNEY.map((p) => ({
			id: p.id,
			phase: phaseName(p.n),
			label: p.label,
			summary: JOURNEY_SUMMARY[p.id],
		})),
		tiers: tiers(),
		railMin,
		setupMax: DISCOVERY_SETUP_POINTS,
		growthMax,
		personal: {
			anchor: SCORE_HELP_ANCHOR.freelancer,
			title: "Personal Discovery Score",
			phases: setupPhases(
				FREELANCER_SETUP_STEPS,
				(id) => FREELANCER_STEP_COPY[id]?.title ?? id,
				"freelancer",
			),
			factors: factors("freelancer"),
		},
		team: {
			anchor: SCORE_HELP_ANCHOR.team,
			title: "Team Discovery Score",
			phases: setupPhases(TEAM_SETUP_STEPS, (id) => TEAM_STEP_COPY[id]?.title ?? id, "team"),
			factors: factors("team"),
		},
		business: {
			anchor: SCORE_HELP_ANCHOR.business,
			title: "Business Readiness Score",
			phases: businessPhases,
			factors: [],
		},
		habits: [
			{
				id: "showcase",
				title: "Keep your showcase complete",
				body:
					"Four live listings, three pieces of shown work and a cover image on every listing. Buyers judge a catalogue by its weakest listing.",
				pointsLabel: `up to ${
					plus(signalPoints(["catalog_listings", "catalog_portfolio", "catalog_media"]))
				}`,
				icon: "catalogue",
			},
			{
				id: "availability",
				title: "Keep your availability accurate",
				body:
					"Publish the working hours you keep and switch to unavailable when you are full. A seller who shows as available but cannot start loses the client and the review.",
				pointsLabel: `up to ${plus(signalPoints(["search_available"]))}`,
				icon: "calendar",
			},
			{
				id: "response",
				title: "Reply within a day",
				body:
					"Answer new messages inside 24 hours. A quick first reply is the strongest signal a buyer has before any work starts.",
				pointsLabel: `up to ${plus(signalPoints(["search_response"]))}`,
				icon: "message",
			},
			{
				id: "delivery",
				title: "Deliver every stage cleanly",
				body:
					"Hit the dates and estimates you agree, and close each stage with its evidence. Standing rewards accuracy and completed stages, and good reviews follow it.",
				pointsLabel: `up to ${
					plus(signalPoints(["standing_score", "standing_delivery", "standing_stages"]))
				}`,
				icon: "stages",
			},
		],
	};
}
// #endregion
