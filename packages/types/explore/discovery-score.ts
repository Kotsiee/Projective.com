import { z } from "zod";

/**
 * The Discovery Score (Decisions #670, #675) — a seller's one earned 0–1000 score, for a solo
 * freelancer or a team (PRODUCT_SPEC §Reputation & Discovery 2, "Discovery Score"; every weight, tier
 * and threshold is in finance-model.md §16.7). For a seller it is the only setup and discovery number
 * the app shows: Home's Overview, the account popover, the own profile and a team console all draw
 * this score. A buyer-only account has none and keeps the setup checklist (Decision #155).
 *
 * The SQL is the source of truth: `search.fn_compute_freelancer_discovery_score` and
 * `search.fn_compute_team_discovery_score` (00001400) compute it, `search.discovery_readiness`
 * (00000018) caches it beside a daily history, and `search.get_discovery_readiness` is the owner's
 * door. These schemas parse those shapes 1:1, and `discovery-score.contract.test.ts` pins every step,
 * factor, signal and weight below to the SQL.
 *
 * Two phases. Phase 1 (setup, 0–400) is four checklist steps; Phase 2 (growth, +600) is four factors
 * of signals, and counts only once every step is complete, so a score under 400 always means setup
 * is unfinished. Beside the score sits the binary eligibility gate (`isMarketplaceEligible`, its unmet
 * conditions in `blockers`). The score is earned only: no plan, entitlement, subscription or promotion
 * is read, and neither the score nor the gate moves the ranking — together they decide only whether
 * Explore's curated people rails may show the seller.
 */

// #region Vocabulary
/** Whose score it is. */
export const DiscoverySubjectType = z.enum(["freelancer", "team"]);
export type DiscoverySubjectType = z.infer<typeof DiscoverySubjectType>;

/**
 * An unmet condition of the eligibility gate, in the order the SQL checks them. A freelancer's:
 * `identity` (KYC), `payout` (a verified payout account), `availability` (switched off), `visibility`
 * (the profile is not public). A team's: `inactive` (draft or archived), `visibility` (not public),
 * `members` (fewer than two active members through the earning gate).
 */
export const DiscoveryBlocker = z.enum([
	"identity",
	"payout",
	"availability",
	"visibility",
	"inactive",
	"members",
]);
export type DiscoveryBlocker = z.infer<typeof DiscoveryBlocker>;

/** The four tiers, lowest first. */
export const DiscoveryTier = z.enum(["getting_started", "emerging", "established", "top_tier"]);
export type DiscoveryTier = z.infer<typeof DiscoveryTier>;

/** `setup` until every Phase 1 step is complete, then `growth`. */
export const DiscoveryPhase = z.enum(["setup", "growth"]);
export type DiscoveryPhase = z.infer<typeof DiscoveryPhase>;

/** The four Phase 2 factors. */
export const DiscoveryFactorId = z.enum(["catalog", "ratings", "standing", "search"]);
export type DiscoveryFactorId = z.infer<typeof DiscoveryFactorId>;

/** The top of the scale. */
export const DISCOVERY_SCORE_MAX = 1000;

/** Phase 1's points: the setup threshold the progress bar marks. */
export const DISCOVERY_SETUP_POINTS = 400;

/** Where each tier starts (`search.fn_discovery_tier`). */
export const DISCOVERY_TIER_FLOOR: Readonly<Record<DiscoveryTier, number>> = {
	getting_started: 0,
	emerging: 400,
	established: 600,
	top_tier: 800,
};

/** Each tier's name as the product says it. */
export const DISCOVERY_TIER_LABEL: Readonly<Record<DiscoveryTier, string>> = {
	getting_started: "Getting Started",
	emerging: "Emerging",
	established: "Established",
	top_tier: "Top Tier",
};

/** The tier a score sits in — the same cut-offs as `search.fn_discovery_tier`. */
export function discoveryTierOf(score: number): DiscoveryTier {
	if (score >= DISCOVERY_TIER_FLOOR.top_tier) return "top_tier";
	if (score >= DISCOVERY_TIER_FLOOR.established) return "established";
	if (score >= DISCOVERY_TIER_FLOOR.emerging) return "emerging";
	return "getting_started";
}

/**
 * The score a ready seller needs to stand on a curated rail — the default of the
 * `discovery_rail_min_score` platform param (Phase 1 complete, Decision #675 ruling (b)). The door
 * returns the live value (`railMinScore`); this is for fixtures and the dev switcher only.
 */
export const DISCOVERY_RAIL_MIN_SCORE_DEFAULT = 400;

/** How many growth actions the momentum strip offers at most. */
export const DISCOVERY_GROWTH_ACTIONS = 3;

/** The section id every surface's score card carries, so `#discovery-score` deep-links to it. */
export const DISCOVERY_SCORE_ANCHOR = "discovery-score";

/**
 * Where the full view is from anywhere in the app — Home's Overview, which follows the active context
 * (a freelancer's personal home, a team's home), so the link always lands on the score it names.
 */
export const DISCOVERY_SCORE_HREF = `/home#${DISCOVERY_SCORE_ANCHOR}`;
// #endregion

// #region Weights (pinned to the SQL by the contract test)
/** One scored step or signal: its id and its points. */
export interface DiscoveryWeight {
	id: string;
	points: number;
}

/** A freelancer's Phase 1 steps, in order (50 · 120 · 100 · 130 = 400). */
export const FREELANCER_SETUP_STEPS: readonly DiscoveryWeight[] = [
	{ id: "setup_account", points: 50 },
	{ id: "setup_payouts", points: 120 },
	{ id: "setup_profile", points: 100 },
	{ id: "setup_first_offer", points: 130 },
];

/** A team's Phase 1 steps, in order (50 · 120 · 100 · 130 = 400). */
export const TEAM_SETUP_STEPS: readonly DiscoveryWeight[] = [
	{ id: "setup_team_profile", points: 50 },
	{ id: "setup_roster", points: 120 },
	{ id: "setup_team_identity", points: 100 },
	{ id: "setup_first_offer", points: 130 },
];

/** One Phase 2 factor's weight and its signals'. */
export interface DiscoveryFactorWeight {
	id: DiscoveryFactorId;
	points: number;
	signals: readonly DiscoveryWeight[];
}

/** The Phase 2 factors, the same for a freelancer and a team (200 · 180 · 140 · 80 = 600). */
export const DISCOVERY_FACTORS: readonly DiscoveryFactorWeight[] = [
	{
		id: "catalog",
		points: 200,
		signals: [
			{ id: "catalog_listings", points: 80 },
			{ id: "catalog_portfolio", points: 50 },
			{ id: "catalog_media", points: 40 },
			{ id: "catalog_rated", points: 30 },
		],
	},
	{
		id: "ratings",
		points: 180,
		signals: [
			{ id: "ratings_average", points: 90 },
			{ id: "ratings_volume", points: 50 },
			{ id: "ratings_repeat", points: 40 },
		],
	},
	{
		id: "standing",
		points: 140,
		signals: [
			{ id: "standing_score", points: 60 },
			{ id: "standing_delivery", points: 50 },
			{ id: "standing_stages", points: 30 },
		],
	},
	{
		id: "search",
		points: 80,
		signals: [
			{ id: "search_skills", points: 30 },
			{ id: "search_available", points: 20 },
			{ id: "search_response", points: 30 },
		],
	},
];
// #endregion

// #region Wire shapes
/** An internal path the owner opens to act (a settings section, a profile block, a console module). */
const internalHref = z.string().max(300).regex(/^\/(?!\/)/, "an internal path");

/** One Phase 1 step as the SQL emits it (`search.fn_discovery_step`). */
export const DiscoveryChecklistItemSchema = z.object({
	id: z.string().min(1).max(40),
	title: z.string().min(1).max(120),
	subtitle: z.string().max(200),
	points: z.number().int().min(1).max(DISCOVERY_SETUP_POINTS),
	earned: z.number().int().min(0).max(DISCOVERY_SETUP_POINTS),
	completed: z.boolean(),
	/** Where the step is done, or once done, where it lives. */
	href: internalHref,
	/** What completing it opens: `explore` on the step that opens the eligibility gate. */
	unlocks: z.enum(["explore"]).nullable(),
}).refine((item) => item.earned <= item.points, {
	message: "earned exceeds points",
	path: ["earned"],
});
export type DiscoveryChecklistItem = z.infer<typeof DiscoveryChecklistItemSchema>;

/** One Phase 2 signal (`search.fn_discovery_signal`). */
export const DiscoverySignalSchema = z.object({
	id: z.string().min(1).max(40),
	title: z.string().min(1).max(120),
	points: z.number().int().min(1).max(200),
	earned: z.number().int().min(0).max(200),
	/** `null`: earned only by doing the work (reviews, Standing) — never offered as an action. */
	href: internalHref.nullable(),
}).refine((s) => s.earned <= s.points, { message: "earned exceeds points", path: ["earned"] });
export type DiscoverySignal = z.infer<typeof DiscoverySignalSchema>;

/** One Phase 2 factor (`search.fn_discovery_factor`). */
export const DiscoveryFactorSchema = z.object({
	id: DiscoveryFactorId,
	title: z.string().min(1).max(80),
	points: z.number().int().min(1).max(600),
	earned: z.number().int().min(0).max(600),
	signals: z.array(DiscoverySignalSchema),
});
export type DiscoveryFactor = z.infer<typeof DiscoveryFactorSchema>;

const score = z.number().int().min(0).max(DISCOVERY_SCORE_MAX);

/** What `search.get_discovery_readiness` answers (`null` for a person who is not a freelancer). */
export const DiscoveryScoreDocSchema = z.object({
	subject_type: DiscoverySubjectType,
	subject_id: z.uuid(),
	/** The person's username, or the team's slug. */
	handle: z.string().min(1).max(80),
	score,
	tier: DiscoveryTier,
	phase: DiscoveryPhase,
	setup_points: z.number().int().min(0).max(DISCOVERY_SETUP_POINTS),
	growth_points: z.number().int().min(0).max(DISCOVERY_SCORE_MAX - DISCOVERY_SETUP_POINTS),
	is_marketplace_eligible: z.boolean(),
	blockers: z.array(DiscoveryBlocker),
	checklist: z.array(DiscoveryChecklistItemSchema),
	factors: z.array(DiscoveryFactorSchema),
	rail_min_score: score,
	rail_eligible: z.boolean(),
	/** The score now against a week ago; `null` with no history to compare. */
	week_delta: z.number().int().min(-DISCOVERY_SCORE_MAX).max(DISCOVERY_SCORE_MAX).nullable(),
});
export type DiscoveryScoreDoc = z.infer<typeof DiscoveryScoreDocSchema>;

/**
 * `search.discovery_readiness.discovery_breakdown` — the cached document without its subject keys
 * and without the door's additions (`rail_*`, `week_delta`).
 */
export const DiscoveryBreakdownSchema = DiscoveryScoreDocSchema.omit({
	subject_type: true,
	subject_id: true,
	handle: true,
	rail_min_score: true,
	rail_eligible: true,
	week_delta: true,
});
export type DiscoveryBreakdown = z.infer<typeof DiscoveryBreakdownSchema>;

/** A row of `search.discovery_readiness` (00000018), column for column. */
export const DiscoveryScoreRowSchema = z.object({
	subject_type: DiscoverySubjectType,
	subject_id: z.uuid(),
	discovery_score: score,
	discovery_breakdown: DiscoveryBreakdownSchema,
	is_marketplace_eligible: z.boolean(),
	rail_eligible: z.boolean(),
	computed_at: z.string(),
});
export type DiscoveryScoreRow = z.infer<typeof DiscoveryScoreRowSchema>;

/** A row of `search.discovery_score_history` (00000018). */
export const DiscoveryScoreHistoryRowSchema = z.object({
	subject_type: DiscoverySubjectType,
	subject_id: z.uuid(),
	day: z.iso.date(),
	score,
	recorded_at: z.string(),
});
export type DiscoveryScoreHistoryRow = z.infer<typeof DiscoveryScoreHistoryRowSchema>;
// #endregion

// #region The model surfaces read
/** The owner's score as every surface reads it (camelCase; derived from {@link DiscoveryScoreDoc}). */
export const DiscoveryScoreSchema = z.object({
	subjectType: DiscoverySubjectType,
	handle: z.string().min(1).max(80),
	score,
	tier: DiscoveryTier,
	phase: DiscoveryPhase,
	setupPoints: z.number().int().min(0).max(DISCOVERY_SETUP_POINTS),
	growthPoints: z.number().int().min(0).max(DISCOVERY_SCORE_MAX - DISCOVERY_SETUP_POINTS),
	isMarketplaceEligible: z.boolean(),
	blockers: z.array(DiscoveryBlocker),
	checklist: z.array(DiscoveryChecklistItemSchema),
	factors: z.array(DiscoveryFactorSchema),
	railMinScore: score,
	railEligible: z.boolean(),
	weekDelta: z.number().int().nullable(),
});
export type DiscoveryScore = z.infer<typeof DiscoveryScoreSchema>;

/** The account popover's small read of a score (see {@link DiscoveryScoreSummarySchema}). */
export function discoveryScoreSummaryOf(
	s: Pick<DiscoveryScore, "subjectType" | "score" | "tier" | "phase">,
): DiscoveryScoreSummary {
	return {
		subjectType: s.subjectType,
		score: s.score,
		tier: s.tier,
		phase: s.phase,
		href: DISCOVERY_SCORE_HREF,
	};
}

/** The door's answer as the surfaces' model. */
export function discoveryScoreOf(doc: DiscoveryScoreDoc): DiscoveryScore {
	return {
		subjectType: doc.subject_type,
		handle: doc.handle,
		score: doc.score,
		tier: doc.tier,
		phase: doc.phase,
		setupPoints: doc.setup_points,
		growthPoints: doc.growth_points,
		isMarketplaceEligible: doc.is_marketplace_eligible,
		blockers: doc.blockers,
		checklist: doc.checklist,
		factors: doc.factors,
		railMinScore: doc.rail_min_score,
		railEligible: doc.rail_eligible,
		weekDelta: doc.week_delta,
	};
}

/**
 * The small read the account popover draws (`GET /api/user/setup`'s `discovery`): the number, its
 * tier and phase, and where the full view is.
 */
export const DiscoveryScoreSummarySchema = z.object({
	subjectType: DiscoverySubjectType,
	score,
	tier: DiscoveryTier,
	phase: DiscoveryPhase,
	/** Where the Discovery Score's full view is (`/home#discovery-score`). */
	href: internalHref,
});
export type DiscoveryScoreSummary = z.infer<typeof DiscoveryScoreSummarySchema>;

/** One offered growth step: what to do, how many points it would add, and where it is done. */
export interface DiscoveryAction {
	id: string;
	title: string;
	/** The points still open on the signal. */
	gain: number;
	href: string;
	factor: DiscoveryFactorId;
}

/**
 * The highest-impact growth actions: at most `limit` open signals the owner can act on (a signal with
 * no `href` is never offered), the most points still open first, the factors' own order breaking a
 * tie.
 */
export function growthActions(
	factors: readonly DiscoveryFactor[],
	limit: number = DISCOVERY_GROWTH_ACTIONS,
): DiscoveryAction[] {
	return factors
		.flatMap((factor) => factor.signals.map((signal) => ({ factor: factor.id, signal })))
		.map((x, index) => ({ ...x, index, gain: x.signal.points - x.signal.earned }))
		.filter((x) => x.gain > 0 && x.signal.href !== null)
		.sort((a, b) => b.gain - a.gain || a.index - b.index)
		.slice(0, Math.max(0, limit))
		.map(({ factor, signal, gain }) => ({
			id: signal.id,
			title: signal.title,
			gain,
			href: signal.href as string,
			factor,
		}));
}

/** The signals already earning, the most points first: what is driving the score. */
export function discoveryDrivers(factors: readonly DiscoveryFactor[]): DiscoverySignal[] {
	return factors
		.flatMap((factor) => factor.signals)
		.filter((signal) => signal.earned > 0)
		.sort((a, b) => b.earned - a.earned);
}
// #endregion
