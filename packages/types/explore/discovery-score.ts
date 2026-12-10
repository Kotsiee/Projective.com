import { z } from "zod";

/**
 * The Discovery Score (Decisions #670, #675) — a seller's one earned 0–100 score, for a solo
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
 * Two counting phases. Setup (0–40) is the checklist steps; growth (+60) is four factors of signals,
 * and counts only once setup is complete. Some steps are ALTERNATIVES (a `group`, Decision #689): a
 * freelancer's first service, first product and first proposal each earn their own points, and setup
 * needs any one of them — so a seller in growth may hold fewer than 40 setup points, and the ones they
 * skipped stay open as extra points.
 *
 * Four journey phases (Decision #690) are how the owner MEETS those points, in order: every setup step
 * carries a `stage` — Phase 1 Account (`account`), Phase 2 Profile & trust (`trust`), Phase 3 Go live
 * (`go_live`) — and growth is Phase 4 Optimization. Go live's steps stay out of sight until every
 * Profile & trust step is complete ({@link discoveryStageUnlocked}); a stage never changes what a step
 * earns, so a service published early still counts. Beside the score sits the binary eligibility gate (`isMarketplaceEligible`, its unmet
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
export const DiscoveryTier = z.enum(["foundation", "emerging", "established", "top_tier"]);
export type DiscoveryTier = z.infer<typeof DiscoveryTier>;

/** `setup` until every Phase 1 step is complete, then `growth`. */
export const DiscoveryPhase = z.enum(["setup", "growth"]);
export type DiscoveryPhase = z.infer<typeof DiscoveryPhase>;

/**
 * The journey phase a setup step belongs to (Decision #690), as the SQL emits it on every step
 * (`search.fn_discovery_step`'s `stage`): `account` (Phase 1), `trust` (Phase 2, Profile & trust),
 * `go_live` (Phase 3). Phase 4 is growth, which has factors, not steps.
 */
export const DiscoveryStage = z.enum(["account", "trust", "go_live"]);
export type DiscoveryStage = z.infer<typeof DiscoveryStage>;

/** A journey phase: a setup stage, or `growth` (Phase 4). */
export type DiscoveryJourneyPhase = DiscoveryStage | "growth";

/** The four journey phases in the order the owner meets them, each with its number and its name. */
export const DISCOVERY_JOURNEY: readonly {
	id: DiscoveryJourneyPhase;
	n: 1 | 2 | 3 | 4;
	label: string;
}[] = [
	{ id: "account", n: 1, label: "Account" },
	{ id: "trust", n: 2, label: "Profile & trust" },
	{ id: "go_live", n: 3, label: "Go live" },
	{ id: "growth", n: 4, label: "Optimization" },
];

/** The four Phase 2 factors. */
export const DiscoveryFactorId = z.enum(["catalog", "ratings", "standing", "search"]);
export type DiscoveryFactorId = z.infer<typeof DiscoveryFactorId>;

/** The top of the scale. */
export const DISCOVERY_SCORE_MAX = 100;

/** Phase 1's points: the setup threshold the progress bar marks. */
export const DISCOVERY_SETUP_POINTS = 40;

/** Where each tier starts (`search.fn_discovery_tier`). */
export const DISCOVERY_TIER_FLOOR: Readonly<Record<DiscoveryTier, number>> = {
	foundation: 0,
	emerging: 50,
	established: 75,
	top_tier: 90,
};

/** Each tier's name as the product says it. */
export const DISCOVERY_TIER_LABEL: Readonly<Record<DiscoveryTier, string>> = {
	foundation: "Foundation",
	emerging: "Emerging",
	established: "Established",
	top_tier: "Top Tier",
};

/** The tier a score sits in — the same cut-offs as `search.fn_discovery_tier`. */
export function discoveryTierOf(score: number): DiscoveryTier {
	if (score >= DISCOVERY_TIER_FLOOR.top_tier) return "top_tier";
	if (score >= DISCOVERY_TIER_FLOOR.established) return "established";
	if (score >= DISCOVERY_TIER_FLOOR.emerging) return "emerging";
	return "foundation";
}

/**
 * The score a ready seller needs to stand on a curated rail — the default of the
 * `discovery_rail_min_score` platform param: the Emerging floor, so Phase 1's 40 and ten growth
 * points (Decision #675, re-ruled 2026-12-03). The door returns the live value (`railMinScore`); this
 * is for fixtures and the dev switcher only.
 */
export const DISCOVERY_RAIL_MIN_SCORE_DEFAULT = 50;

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

/**
 * A freelancer's setup steps, in the journey's order (5 · 10 · 6 · 6 · 5 · 4 · 4 = 40): the account
 * (Phase 1); the profile, the identity check and the payout account (Phase 2, Decision #690 split the
 * one 12-point identity-and-payout step in two); and the `first_offer` alternatives (Phase 3,
 * Decision #689): a service, a digital product, a proposal.
 */
export const FREELANCER_SETUP_STEPS: readonly DiscoveryWeight[] = [
	{ id: "setup_account", points: 5 },
	{ id: "setup_profile", points: 10 },
	{ id: "setup_identity", points: 6 },
	{ id: "setup_payout", points: 6 },
	{ id: "setup_first_service", points: 5 },
	{ id: "setup_first_product", points: 4 },
	{ id: "setup_first_proposal", points: 4 },
];

/** Each setup step's journey phase, by id (pinned to the SQL by the contract test). */
export const DISCOVERY_STEP_STAGES: Readonly<Record<string, DiscoveryStage>> = {
	setup_account: "account",
	setup_profile: "trust",
	setup_identity: "trust",
	setup_payout: "trust",
	setup_first_service: "go_live",
	setup_first_product: "go_live",
	setup_first_proposal: "go_live",
	setup_team_profile: "trust",
	setup_roster: "trust",
	setup_team_payout: "trust",
	setup_team_publish: "go_live",
	setup_first_offer: "go_live",
};

/** The group a freelancer's three first-offer steps share; any one completes it. */
export const DISCOVERY_FIRST_OFFER_GROUP = "first_offer";

/** Which freelancer steps are alternatives, by group (pinned to the SQL by the contract test). */
export const FREELANCER_STEP_GROUPS: Readonly<Record<string, string>> = {
	setup_first_service: DISCOVERY_FIRST_OFFER_GROUP,
	setup_first_product: DISCOVERY_FIRST_OFFER_GROUP,
	setup_first_proposal: DISCOVERY_FIRST_OFFER_GROUP,
};

/**
 * A team's Phase 1 steps, in personal onboarding's order (Decision #719): the profile (photo, headline,
 * story, two showcase pieces; 2 each), the roster, the payout split, publishing, the first offer
 * (8 · 12 · 4 · 3 · 13 = 40).
 */
export const TEAM_SETUP_STEPS: readonly DiscoveryWeight[] = [
	{ id: "setup_team_profile", points: 8 },
	{ id: "setup_roster", points: 12 },
	{ id: "setup_team_payout", points: 4 },
	{ id: "setup_team_publish", points: 3 },
	{ id: "setup_first_offer", points: 13 },
];

/** One Phase 2 factor's weight and its signals'. */
export interface DiscoveryFactorWeight {
	id: DiscoveryFactorId;
	points: number;
	signals: readonly DiscoveryWeight[];
}

/** The Phase 2 factors, the same for a freelancer and a team (20 · 18 · 14 · 8 = 60). */
export const DISCOVERY_FACTORS: readonly DiscoveryFactorWeight[] = [
	{
		id: "catalog",
		points: 20,
		signals: [
			{ id: "catalog_listings", points: 8 },
			{ id: "catalog_portfolio", points: 5 },
			{ id: "catalog_media", points: 4 },
			{ id: "catalog_rated", points: 3 },
		],
	},
	{
		id: "ratings",
		points: 18,
		signals: [
			{ id: "ratings_average", points: 9 },
			{ id: "ratings_volume", points: 5 },
			{ id: "ratings_repeat", points: 4 },
		],
	},
	{
		id: "standing",
		points: 14,
		signals: [
			{ id: "standing_score", points: 6 },
			{ id: "standing_delivery", points: 5 },
			{ id: "standing_stages", points: 3 },
		],
	},
	{
		id: "search",
		points: 8,
		signals: [
			{ id: "search_skills", points: 3 },
			{ id: "search_available", points: 2 },
			{ id: "search_response", points: 3 },
		],
	},
];
// #endregion

// #region Wire shapes
/** An internal path the owner opens to act (a settings section, a profile block, a console module). */
const internalHref = z.string().max(300).regex(/^\/(?!\/)/, "an internal path");

/**
 * One atomic part of a composite Phase 1 step as the SQL emits it (`search.fn_discovery_part`,
 * Decision #687): a single thing to do — `Add a profile photo` — with the points it earns on its
 * own and the address that opens its one editor. Only a step scored part by part carries any (a
 * freelancer's `setup_profile`: photo, headline, bio, skills, working hours, 2 points each).
 */
export const DiscoveryStepPartSchema = z.object({
	id: z.string().min(1).max(40),
	title: z.string().min(1).max(120),
	points: z.number().int().min(1).max(DISCOVERY_SETUP_POINTS),
	done: z.boolean(),
	/** Where this one part is done (`/@handle#skills` opens the skills editor in place). */
	href: internalHref,
});
export type DiscoveryStepPart = z.infer<typeof DiscoveryStepPartSchema>;

/**
 * A freelancer's `setup_profile` parts, in order (2 · 2 · 2 · 2 · 2 = the step's 10). Pinned to the
 * SQL by the contract test.
 */
export const FREELANCER_PROFILE_PARTS: readonly DiscoveryWeight[] = [
	{ id: "photo", points: 2 },
	{ id: "headline", points: 2 },
	{ id: "bio", points: 2 },
	{ id: "skills", points: 2 },
	{ id: "hours", points: 2 },
];

/** A team's `setup_team_profile` parts, in the SQL's order (Decision #719): 2 each, 8 in all. */
export const TEAM_PROFILE_PARTS: readonly DiscoveryWeight[] = [
	{ id: "photo", points: 2 },
	{ id: "headline", points: 2 },
	{ id: "bio", points: 2 },
	{ id: "showcase", points: 2 },
];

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
	/** The step's atomic parts when it is scored part by part; empty for a single-action step. */
	parts: z.array(DiscoveryStepPartSchema).max(8).default([]),
	/**
	 * The set of ALTERNATIVE steps this one belongs to (Decision #689), or `null` for a step setup
	 * always needs. Each step of a group earns its own points; setup needs any one of the group.
	 */
	group: z.string().min(1).max(40).nullable().default(null),
	/**
	 * The journey phase the step belongs to (Decision #690). Nullable with a `null` default, so a
	 * document cached before the field existed still parses; {@link discoveryStageOf} then reads it
	 * from {@link DISCOVERY_STEP_STAGES}.
	 */
	stage: DiscoveryStage.nullable().default(null),
}).refine((item) => item.earned <= item.points, {
	message: "earned exceeds points",
	path: ["earned"],
});
export type DiscoveryChecklistItem = z.infer<typeof DiscoveryChecklistItemSchema>;

type StagedStep = Pick<DiscoveryChecklistItem, "id" | "completed" | "group"> & {
	stage?: DiscoveryStage | null;
};

/**
 * A step's journey phase: its own `stage`, else the id's ({@link DISCOVERY_STEP_STAGES}), else
 * `trust` — a step the table does not know is profile work, never hidden behind Go live.
 */
export function discoveryStageOf(item: Pick<StagedStep, "id" | "stage">): DiscoveryStage {
	return item.stage ?? DISCOVERY_STEP_STAGES[item.id] ?? "trust";
}

/**
 * Whether every step SET of a stage is complete — the same set rule as setup
 * ({@link discoverySetupComplete}): a step with no group is its own set, a group is done once any of
 * its steps is. A stage with no steps (a team has no Account step) is complete.
 */
export function discoveryStageComplete(
	stage: DiscoveryStage,
	checklist: readonly StagedStep[],
): boolean {
	const steps = checklist.filter((item) => discoveryStageOf(item) === stage);
	if (steps.length === 0) return true;
	const sets = new Map<string, boolean>();
	for (const item of steps) {
		const key = item.group ?? `step:${item.id}`;
		sets.set(key, (sets.get(key) ?? false) || item.completed);
	}
	return [...sets.values()].every(Boolean);
}

/**
 * Whether a stage's steps are shown (Decision #690): Account and Profile & trust always; Go live only
 * once every Profile & trust step is complete. A stage being hidden never changes what its steps earn.
 */
export function discoveryStageUnlocked(
	stage: DiscoveryStage,
	checklist: readonly StagedStep[],
): boolean {
	return stage !== "go_live" || discoveryStageComplete("trust", checklist);
}

/**
 * The journey phase the owner stands in (Decision #690): `growth` once setup counts as complete
 * (`phase`), else the first stage, in journey order, with a set still open. Setup complete before its
 * stages read complete cannot happen (the stages partition the checklist), so `go_live` is the floor.
 */
export function discoveryJourneyPhase(
	checklist: readonly StagedStep[],
	phase: DiscoveryPhase,
): DiscoveryJourneyPhase {
	if (phase === "growth") return "growth";
	for (const stage of DiscoveryStage.options) {
		if (!discoveryStageComplete(stage, checklist)) return stage;
	}
	return "go_live";
}

/**
 * Whether setup is complete over a checklist — the SQL's rule (`search.fn_discovery_doc`): every
 * step with no group complete, and at least one step of each group. An empty checklist is not.
 */
export function discoverySetupComplete(
	checklist: readonly Pick<DiscoveryChecklistItem, "id" | "completed" | "group">[],
): boolean {
	if (checklist.length === 0) return false;
	const sets = new Map<string, boolean>();
	for (const item of checklist) {
		const key = item.group ?? `step:${item.id}`;
		sets.set(key, (sets.get(key) ?? false) || item.completed);
	}
	return [...sets.values()].every(Boolean);
}

/**
 * Whether a step still needs doing for setup: open, and not one whose group another step already
 * completed. An open alternative of a done group is extra points, not setup.
 */
export function discoveryStepRequired(
	item: Pick<DiscoveryChecklistItem, "completed" | "group">,
	checklist: readonly Pick<DiscoveryChecklistItem, "completed" | "group">[],
): boolean {
	if (item.completed) return false;
	if (item.group === null) return true;
	return !checklist.some((other) => other.group === item.group && other.completed);
}

/** One Phase 2 signal (`search.fn_discovery_signal`). */
export const DiscoverySignalSchema = z.object({
	id: z.string().min(1).max(40),
	title: z.string().min(1).max(120),
	points: z.number().int().min(1).max(DISCOVERY_SCORE_MAX - DISCOVERY_SETUP_POINTS),
	earned: z.number().int().min(0).max(DISCOVERY_SCORE_MAX - DISCOVERY_SETUP_POINTS),
	/** `null`: earned only by doing the work (reviews, Standing) — never offered as an action. */
	href: internalHref.nullable(),
}).refine((s) => s.earned <= s.points, { message: "earned exceeds points", path: ["earned"] });
export type DiscoverySignal = z.infer<typeof DiscoverySignalSchema>;

/** One Phase 2 factor (`search.fn_discovery_factor`). */
export const DiscoveryFactorSchema = z.object({
	id: DiscoveryFactorId,
	title: z.string().min(1).max(80),
	points: z.number().int().min(1).max(DISCOVERY_SCORE_MAX - DISCOVERY_SETUP_POINTS),
	earned: z.number().int().min(0).max(DISCOVERY_SCORE_MAX - DISCOVERY_SETUP_POINTS),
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
	weekDelta: z.number().int().min(-DISCOVERY_SCORE_MAX).max(DISCOVERY_SCORE_MAX).nullable(),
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
