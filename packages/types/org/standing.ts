import { z } from "zod";

/**
 * `org` Standing & progression shapes — the EARNED ladder.
 *
 * Mirrors `org.standing_levels` / `entity_standing` / `standing_events` / `create_mastery` /
 * `achievements` / `entity_achievements` / `quality_streaks` and their resolver functions
 * (migration `20260724111000_standing_reputation.sql`). The migration, this SSOT, and
 * `documentation/database/org/*` land together (root CLAUDE.md §1).
 *
 * Standing is the DISCRETISED rung of the continuous Reliability Index ($R_i$) already specified in
 * `PRODUCT_SPEC.md` §Reputation & Discovery — {@link EntityStandingSchema.score} is the composite and
 * `level` is the ladder derived from it. It does not fork or replace $R_i$.
 *
 * ⚠️ **Standing can never be purchased.** No subscription plan, entitlement grant or payment writes to
 * any shape in this file. The paid ladder (`@projective/types/finance/plans.ts`) accelerates
 * *capacity*; only delivery moves a rung. Keeping the two ladders strictly separate is what makes the
 * rung a trustworthy signal to a client.
 */

// #region Vocabulary
/**
 * Standing applies to the three EARNING subjects. Clients/businesses/enterprises carry the separate
 * Client Trust Score (`PRODUCT_SPEC.md` §Reciprocal Reviews) and are deliberately not ranked here.
 */
export const StandingSubject = z.enum(["user", "freelancer", "team"]);
export type StandingSubject = z.infer<typeof StandingSubject>;

/** `org.create_category` — the CREATE framework (`PRODUCT_SPEC.md` §The CREATE Framework). */
export const CreateCategory = z.enum(["create", "run", "educate", "advise", "test", "empower"]);
export type CreateCategory = z.infer<typeof CreateCategory>;

/**
 * `org.streak_kind` — QUALITY streaks only. There is deliberately no login/attendance member: a
 * streak must celebrate good work, never mere presence.
 */
export const StreakKind = z.enum([
	"on_time_delivery",
	"fast_response",
	"dispute_free",
	"client_repeat",
]);
export type StreakKind = z.infer<typeof StreakKind>;

/** `org.achievement_tier`. `designation` carries real capability (e.g. "Architect"). */
export const AchievementTier = z.enum(["milestone", "bronze", "silver", "gold", "designation"]);
export type AchievementTier = z.infer<typeof AchievementTier>;

/** The five rungs, 1 (New) → 5 (Elite). */
export const StandingLevelValue = z.number().int().min(1).max(5);
export type StandingLevelValue = z.infer<typeof StandingLevelValue>;
// #endregion

// #region Trust signals — verification stamps
/**
 * The strongest verification authority behind a profile (Decision #155). A person's is stored on
 * `org.entity_standing.verification_stamp`; a business's or enterprise's `corporate_verified` is
 * derived from its own KYB by `org.get_profile_view`.
 */
export const VerificationStampSchema = z.enum([
	"none",
	"id_verified",
	"vault_verified",
	"corporate_verified",
]);
export type VerificationStamp = z.infer<typeof VerificationStampSchema>;

/** A stamp that renders a crest. */
export type EarnedVerificationStamp = Exclude<VerificationStamp, "none">;

/** The crest glyph each authority renders as (`@projective/ui/icons`). */
export type VerificationCrestGlyph = "seal-check" | "shield-check" | "keystone-check";

/** How one verification authority is shown and explained. */
export interface VerificationStampMeta {
	glyph: VerificationCrestGlyph;
	/** The claim, in sentence case ("Identity verified"). */
	label: string;
	/** Who checked what — the tooltip's explanation. */
	authority: string;
}

/** Every crest, keyed by stamp. The one place a stamp becomes words and a glyph. */
export const VERIFICATION_STAMP_META: Readonly<Record<EarnedVerificationStamp, VerificationStampMeta>> = {
	id_verified: {
		glyph: "seal-check",
		label: "Identity verified",
		authority: "Government ID checked by Stripe Identity.",
	},
	vault_verified: {
		glyph: "shield-check",
		label: "Payout verified",
		authority: "Identity checked and a verified payout account on file, so escrow can always be released to them.",
	},
	corporate_verified: {
		glyph: "keystone-check",
		label: "Corporate verified",
		authority: "Registered business details verified (KYB) through Stripe.",
	},
};

const STAMP_RANK: Readonly<Record<VerificationStamp, number>> = {
	none: 0,
	id_verified: 1,
	vault_verified: 2,
	corporate_verified: 3,
};

/** Orders stamps by strength: `none` < identity < payout < corporate. */
export function stampRank(stamp: VerificationStamp): number {
	return STAMP_RANK[stamp];
}

/**
 * The crest a surface draws when it knows only that an owner is verified and what kind it is — an
 * explore card, a review author, a listing's seller line. A business's or enterprise's check is its
 * KYB; anyone else's is an identity check. It never claims the payout stamp, which only the profile
 * read (`org.get_profile_view`) can see.
 */
export function stampForVerifiedOwner(verified: boolean | undefined, kind: string): VerificationStamp {
	if (!verified) return "none";
	return kind === "business" || kind === "enterprise" ? "corporate_verified" : "id_verified";
}

/** The verification facts any owner attribution carries (an explore owner, a review author, a seller line). */
export interface VerifiableOwner {
	verified?: boolean;
	kind: string;
	verificationStamp?: VerificationStamp;
}

/**
 * The ONE crest an owner attribution renders: its projected stamp when the producer read one (the
 * same authority the owner's profile hero draws), else {@link stampForVerifiedOwner}. Every crest
 * beside an owner's name resolves through here, so the profile and the discovery surfaces cannot
 * disagree about the same person.
 */
export function ownerVerificationStamp(owner: VerifiableOwner): VerificationStamp {
	return owner.verificationStamp ?? stampForVerifiedOwner(owner.verified, owner.kind);
}
// #endregion

// #region Trust signals — adornments
/** The six dimensions an adornment is earned on. A profile holds at most one per dimension. */
export const AdornmentDimension = z.enum([
	"communication",
	"turnaround",
	"integrity",
	"retention",
	"sentiment",
	"mastery",
]);
export type AdornmentDimension = z.infer<typeof AdornmentDimension>;

/**
 * The registered trust signals — six dimensions of three tiers. Mirrors
 * `ck_entity_standing_active_adornments`; the thresholds live in `org.fn_refresh_active_adornments`.
 */
export const AdornmentSlugSchema = z.enum([
	"quick_replies",
	"fast_replies",
	"instant_dispatch",
	"on_schedule",
	"rapid_turnaround",
	"same_day_delivery",
	"first_pass_approved",
	"dispute_free",
	"flawless_execution",
	"repeat_favorite",
	"high_retention",
	"retained_partner",
	"rated_4_8",
	"top_reviews",
	"100_percent_recommended",
	"create_specialist",
	"squad_verified",
	"architect_tier",
]);
export type AdornmentSlug = z.infer<typeof AdornmentSlugSchema>;

/** The registry glyph a dimension's signals render with — one per dimension, never per signal. */
export type AdornmentGlyph = "message" | "clock" | "success" | "repeat" | "star" | "stages";

/** How one trust signal is shown and explained. */
export interface AdornmentMeta {
	dimension: AdornmentDimension;
	/** 1 → 3 within the dimension. */
	tier: 1 | 2 | 3;
	glyph: AdornmentGlyph;
	/** The inline claim ("Fast replies"). */
	label: string;
	/** What earned it — the tooltip's explanation. */
	description: string;
}

const DIMENSION_GLYPH: Readonly<Record<AdornmentDimension, AdornmentGlyph>> = {
	communication: "message",
	turnaround: "clock",
	integrity: "success",
	retention: "repeat",
	sentiment: "star",
	mastery: "stages",
};

function adornment(
	dimension: AdornmentDimension,
	tier: 1 | 2 | 3,
	label: string,
	description: string,
): AdornmentMeta {
	return { dimension, tier, glyph: DIMENSION_GLYPH[dimension], label, description };
}

/** Every trust signal, keyed by slug. */
export const ADORNMENT_META: Readonly<Record<AdornmentSlug, AdornmentMeta>> = {
	quick_replies: adornment("communication", 1, "Quick replies", "Usually answers a new message within 4 hours."),
	fast_replies: adornment("communication", 2, "Fast replies", "Usually answers a new message within an hour."),
	instant_dispatch: adornment(
		"communication",
		3,
		"Replies in minutes",
		"Usually answers a new message within 15 minutes.",
	),
	on_schedule: adornment("turnaround", 1, "On schedule", "Delivered the last 10 tickets on or before their due date."),
	rapid_turnaround: adornment(
		"turnaround",
		2,
		"Rapid turnaround",
		"Accepted work arrives within 48 hours of starting, on average.",
	),
	same_day_delivery: adornment(
		"turnaround",
		3,
		"Same-day delivery",
		"Accepted work arrives within 24 hours of starting, on average.",
	),
	first_pass_approved: adornment(
		"integrity",
		1,
		"First-pass approvals",
		"10 stages approved without a revision round.",
	),
	dispute_free: adornment("integrity", 2, "Dispute-free", "20 deliveries in a row without a dispute."),
	flawless_execution: adornment("integrity", 3, "Flawless record", "50 stages delivered and none disputed."),
	repeat_favorite: adornment("retention", 1, "Hired again", "A client came back for a second engagement."),
	high_retention: adornment(
		"retention",
		2,
		"High retention",
		"More than 40% of engagements come from returning clients.",
	),
	retained_partner: adornment(
		"retention",
		3,
		"Long-term partner",
		"Still delivering on a pipeline first joined more than six months ago.",
	),
	rated_4_8: adornment("sentiment", 1, "Rated 4.8+", "Averages 4.8 stars or more across at least 5 client reviews."),
	top_reviews: adornment(
		"sentiment",
		2,
		"Top reviews",
		"Averages 4.95 stars or more across at least 10 client reviews.",
	),
	"100_percent_recommended": adornment(
		"sentiment",
		3,
		"100% recommended",
		"50 stages delivered and every review five stars.",
	),
	create_specialist: adornment(
		"mastery",
		1,
		"Specialist",
		"Over 60% of delivered work falls in one CREATE category.",
	),
	squad_verified: adornment(
		"mastery",
		2,
		"Proven squad",
		"A team with 10 or more delivered stages and an agreed payout split.",
	),
	architect_tier: adornment(
		"mastery",
		3,
		"Architect",
		"Leads multi-person stages and authors Marketplace stage templates.",
	),
};

/** How many trust signals a public surface shows. */
export const PUBLIC_ADORNMENT_LIMIT = 3;

const DIMENSION_PRIORITY: readonly AdornmentDimension[] = [
	"sentiment",
	"integrity",
	"turnaround",
	"communication",
	"retention",
	"mastery",
];

/**
 * The ranking rule for public display: unknown slugs dropped, one per dimension (its highest tier),
 * then highest tier first, ties broken by what a client weighs most — reviews, integrity, turnaround,
 * responsiveness, retention, mastery. Pure and total.
 */
export function rankAdornments(
	slugs: readonly string[],
	limit: number = PUBLIC_ADORNMENT_LIMIT,
): AdornmentSlug[] {
	const best = new Map<AdornmentDimension, AdornmentSlug>();
	for (const raw of slugs) {
		const parsed = AdornmentSlugSchema.safeParse(raw);
		if (!parsed.success) continue;
		const meta = ADORNMENT_META[parsed.data];
		const held = best.get(meta.dimension);
		if (!held || ADORNMENT_META[held].tier < meta.tier) best.set(meta.dimension, parsed.data);
	}
	return [...best.values()]
		.sort((a, b) => {
			const ma = ADORNMENT_META[a];
			const mb = ADORNMENT_META[b];
			if (ma.tier !== mb.tier) return mb.tier - ma.tier;
			return DIMENSION_PRIORITY.indexOf(ma.dimension) - DIMENSION_PRIORITY.indexOf(mb.dimension);
		})
		.slice(0, Math.max(0, limit));
}
// #endregion

// #region Ladder configuration
/**
 * A row of `org.standing_levels` — the tunable ladder. Money perks live in finance
 * (`StandingCommissionTierSchema`); this shape carries only the non-money rungs.
 */
export const StandingLevelSchema = z.object({
	level: StandingLevelValue,
	code: z.string().min(1).max(40),
	label: z.string().min(1).max(60),
	minScore: z.number().min(0).max(100),
	/** Volume floor — a flawless single engagement must not vault a subject to the top. */
	minCompletedStages: z.number().int().min(0),
	/** Published-listing allowance a FREE subject enjoys at this rung (Pro multiplies it). */
	listingBase: z.number().int().min(0),
	/** Extra weekly proposals on top of the plan's base allowance. */
	proposalBonus: z.number().int().min(0),
	/** Discovery ranking multiplier in basis points (10000 = 1.0x). */
	discoveryWeightBp: z.number().int().min(0),
	/**
	 * Days until money the client released by their own Approve clears, at this rung (7 · 7 · 5 · 4 · 3).
	 * Every other release, an automatic approval included, clears in `pending_release_days`.
	 */
	clearingDays: z.number().int().min(0).max(60),
	/** Promoted placements this rung earns each calendar quarter (0 · 0 · 1 · 2 · 3). */
	earnedPlacements: z.number().int().min(0).max(50),
	description: z.string().nullable(),
});
export type StandingLevel = z.infer<typeof StandingLevelSchema>;
// #endregion

// #region Per-subject standing
/**
 * A row of `org.entity_standing` — the cached composite and its inputs.
 *
 * Every input is CLIENT-VALUED. Raw earnings and raw proposal counts are deliberately absent: ranking
 * by spend or by volume is exactly the pay-to-win trap this ladder exists to avoid.
 */
export const EntityStandingSchema = z.object({
	id: z.string(),
	subjectType: StandingSubject,
	subjectId: z.string(),
	level: StandingLevelValue,
	score: z.number().min(0).max(100),
	/**
	 * Completed stages the subject held a seat on. A person's include the ones they delivered work on
	 * through a team, each once; the team's disputes, escrows and reviews stay the team's (Decision #772).
	 */
	stagesCompleted: z.number().int().min(0),
	completionRate: z.number().min(0).max(1),
	/** The plain share sent by the end of the due day, which a profile shows. */
	onTimeRate: z.number().min(0).max(1),
	/** The same work graded by how late ({@link latenessCredit}) and how recent it was, which the index scores. */
	onTimeScore: z.number().min(0).max(1),
	/** Dual-track reviews: what clients say… */
	clientRatingAvg: z.number().min(0).max(5),
	/** …and what collaborating peers say. */
	peerRatingAvg: z.number().min(0).max(5),
	disputeRate: z.number().min(0).max(1),
	tenureDays: z.number().int().min(0),
	/** Active `security.penalties` severity, subtracted at recompute. */
	penaltySeverity: z.number(),
	/**
	 * Stages of tickets delivered (Decision #767), which the efficiency terms read. Below the minimum
	 * history ({@link STANDING_MIN_DELIVERY_HISTORY}) each efficiency term reads the platform median instead.
	 */
	deliverySamples: z.number().int().min(0),
	/** Deliveries that had a due day, plus the work overdue now: the on-time figures' denominator. */
	onTimeSamples: z.number().int().min(0),
	/** The claim estimate against the first sent submission; `null` until a delivery carried one. */
	estimateAccuracy: z.number().min(0).max(1).nullable(),
	/** Delivery pace across concurrent projects against one; `null` until both kinds exist. */
	loadResilience: z.number().min(0).max(1).nullable(),
	/**
	 * The efficiency composite search ranks on (COMMS SR4, Decision #587): on time, estimate accuracy
	 * and load resilience at their Standing weights, each at the subject's figure or the baseline.
	 */
	reliabilityEfficiency: z.number().min(0).max(1),
	/**
	 * When the work they hold and have not sent should be finished, at their own pace; `null` with none in
	 * hand. Search predicts a delivery date from it and the two figures below (`predictedDeliveryDays`,
	 * @projective/types/explore, Decision #769). It is never a limit on how much work anyone takes.
	 */
	busyUntil: z.string().nullable(),
	/** Promised days they deliver in one day of work: above 1 carries jobs side by side on time. */
	deliveryPace: z.number().positive(),
	/** How long a job takes them beside what they promised; 1 is exactly as promised. */
	deliveryRatio: z.number().positive(),
	/** When the subject's delivery record was last read (`org.fn_refresh_delivery_inputs`). */
	deliveryRefreshedAt: z.string().nullable(),
	/** Per-component contribution, for the "why am I this rung" surface. */
	components: z.record(z.string(), z.number()),
	/** The earned trust signals, at most one per dimension (`org.fn_refresh_active_adornments`). */
	activeAdornments: z.array(AdornmentSlugSchema),
	/** The strongest verification authority behind a person (`org.fn_verification_stamp`). */
	verificationStamp: VerificationStampSchema,
	levelChangedAt: z.string().nullable(),
	computedAt: z.string(),
	createdAt: z.string(),
});
export type EntityStanding = z.infer<typeof EntityStandingSchema>;

/** A row of `org.standing_events` — the append-only progression audit (private to the subject). */
export const StandingEventSchema = z.object({
	id: z.string(),
	subjectType: StandingSubject,
	subjectId: z.string(),
	eventType: z.enum(["recomputed", "promoted", "demoted", "penalty_applied", "manual_review"]),
	fromLevel: StandingLevelValue.nullable(),
	toLevel: StandingLevelValue.nullable(),
	score: z.number().nullable(),
	components: z.record(z.string(), z.number()),
	note: z.string().nullable(),
	createdAt: z.string(),
});
export type StandingEvent = z.infer<typeof StandingEventSchema>;
// #endregion

// #region Mastery
/**
 * A row of `org.create_mastery` — specialisation DERIVED from delivered work, never self-declared.
 * Because every stage is typed C/R/E/A/T/E, `shareBp` is a real matching signal that routes
 * Create-heavy stages to proven Create specialists. No other marketplace can compute this.
 */
export const CreateMasterySchema = z.object({
	id: z.string(),
	subjectType: StandingSubject,
	subjectId: z.string(),
	category: CreateCategory,
	stagesCompleted: z.number().int().min(0),
	/** Tickets delivered on those stages, which the share is weighed by. */
	ticketsDelivered: z.number().int().min(0),
	onTimeRate: z.number().min(0).max(1),
	/** This category's share of the subject's delivered tickets, in basis points. */
	shareBp: z.number().int().min(0).max(10000),
	masteryLevel: z.number().int().min(0).max(5),
	updatedAt: z.string(),
});
export type CreateMastery = z.infer<typeof CreateMasterySchema>;
// #endregion

// #region Achievements & streaks
/** A row of `org.achievements` — the catalogue. */
export const AchievementSchema = z.object({
	code: z.string().min(1).max(60),
	label: z.string().min(1).max(80),
	description: z.string().min(1),
	tier: AchievementTier,
	category: CreateCategory.nullable(),
	/** A reward a client would not respect must not be shown on a public profile. */
	isPublic: z.boolean(),
	isActive: z.boolean(),
});
export type Achievement = z.infer<typeof AchievementSchema>;

/** A row of `org.entity_achievements` — an award. Idempotent: one per (subject, code). */
export const EntityAchievementSchema = z.object({
	id: z.string(),
	subjectType: StandingSubject,
	subjectId: z.string(),
	achievementCode: z.string().min(1).max(60),
	awardedAt: z.string(),
	sourceRef: z.string().nullable(),
});
export type EntityAchievement = z.infer<typeof EntityAchievementSchema>;

/** A row of `org.quality_streaks` — consecutive good outcomes. */
export const QualityStreakSchema = z.object({
	id: z.string(),
	subjectType: StandingSubject,
	subjectId: z.string(),
	kind: StreakKind,
	currentCount: z.number().int().min(0),
	bestCount: z.number().int().min(0),
	lastEventAt: z.string().nullable(),
	brokenAt: z.string().nullable(),
});
export type QualityStreak = z.infer<typeof QualityStreakSchema>;
// #endregion

// #region Read projection
/** The public progression bundle a profile surface renders. */
export const StandingProfileSchema = z.object({
	standing: EntityStandingSchema,
	level: StandingLevelSchema,
	mastery: z.array(CreateMasterySchema),
	achievements: z.array(EntityAchievementSchema),
	streaks: z.array(QualityStreakSchema),
});
export type StandingProfile = z.infer<typeof StandingProfileSchema>;

/**
 * The pure rung resolver — mirrors `org.fn_level_for_score` exactly so the client can preview a rung
 * without a round trip. Both the score threshold AND the volume floor must be met.
 */
export function levelForScore(
	score: number,
	stagesCompleted: number,
	ladder: readonly StandingLevel[],
): StandingLevelValue {
	let resolved = 1;
	for (const rung of ladder) {
		if (score >= rung.minScore && stagesCompleted >= rung.minCompletedStages) {
			resolved = Math.max(resolved, rung.level);
		}
	}
	return resolved as StandingLevelValue;
}
// #endregion

// #region Reliability Index terms (PM-WP5b, Decisions #597 (C), #609)
/** The terms `org.fn_recompute_standing` scores, keyed as `org.entity_standing.components` is. */
export const StandingTermKey = z.enum([
	"completion",
	"on_time",
	"reviews",
	"dispute_free",
	"tenure",
	"estimate_accuracy",
	"load_resilience",
]);
export type StandingTermKey = z.infer<typeof StandingTermKey>;

/** One Standing term: its label and its weight dial (`security.platform_params`) with the seeded value. */
export interface StandingTerm {
	key: StandingTermKey;
	label: string;
	dial: `standing_weight_${StandingTermKey}`;
	defaultWeight: number;
}

/**
 * Every Standing term in scoring order, with its dial and the weight `00005001` seeds. Estimate accuracy and
 * load resilience weigh 0 until the owner raises them (#597 (C)). A term's points are its weight's share of
 * the weights' total, times 100 ({@link standingTermPoints}, #597 flag (c)).
 */
export const STANDING_TERMS: readonly StandingTerm[] = [
	{
		key: "completion",
		label: "Stage completion",
		dial: "standing_weight_completion",
		defaultWeight: 25,
	},
	{ key: "on_time", label: "On-time delivery", dial: "standing_weight_on_time", defaultWeight: 35 },
	{ key: "reviews", label: "Review scores", dial: "standing_weight_reviews", defaultWeight: 20 },
	{
		key: "dispute_free",
		label: "Dispute-free rate",
		dial: "standing_weight_dispute_free",
		defaultWeight: 15,
	},
	{ key: "tenure", label: "Tenure", dial: "standing_weight_tenure", defaultWeight: 5 },
	{
		key: "estimate_accuracy",
		label: "Estimate accuracy",
		dial: "standing_weight_estimate_accuracy",
		defaultWeight: 0,
	},
	{
		key: "load_resilience",
		label: "Load resilience",
		dial: "standing_weight_load_resilience",
		defaultWeight: 0,
	},
];

/** The efficiency terms: each reads the baseline below the minimum history, and together they make the composite. */
export const EFFICIENCY_TERMS = ["on_time", "estimate_accuracy", "load_resilience"] as const;
export type EfficiencyTerm = (typeof EFFICIENCY_TERMS)[number];

/** Deliveries before the efficiency terms read a provider's own figures (`standing_min_delivery_history`). */
export const STANDING_MIN_DELIVERY_HISTORY = 5;
/** What a claim that lapsed before work started counts against completion (`standing_lapsed_claim_weight`). */
export const STANDING_LAPSED_CLAIM_WEIGHT = 0.25;
/** Days older than the latest delivery at which a past one counts half (`standing_recency_half_life_days`). */
export const STANDING_RECENCY_HALF_LIFE_DAYS = 180;
/** The least an old delivery ever counts beside the latest one (`standing_recency_floor`). */
export const STANDING_RECENCY_FLOOR = 0.25;
/** The efficiency terms' baseline while no provider has the minimum history (`standing_efficiency_baseline`). */
export const STANDING_EFFICIENCY_BASELINE = 0.5;

/** The parts of a Standing row an efficiency term's measured-or-baseline state depends on. */
export type EfficiencyRecord = Pick<
	EntityStanding,
	"deliverySamples" | "onTimeSamples" | "estimateAccuracy" | "loadResilience"
>;

/**
 * Whether an efficiency term reads the subject's own figure: from the minimum history on, and only when
 * the deliveries carry it (a deadline, an estimate, or both single and concurrent work). Work overdue now
 * counts toward the minimum, so never sending it keeps nobody on the baseline. Mirrors `org.fn_recompute_standing`.
 */
export function efficiencyTermMeasured(
	record: EfficiencyRecord,
	term: EfficiencyTerm,
	minHistory: number = STANDING_MIN_DELIVERY_HISTORY,
): boolean {
	if (Math.max(record.deliverySamples, record.onTimeSamples) < minHistory) return false;
	if (term === "on_time") return record.onTimeSamples > 0;
	if (term === "estimate_accuracy") return record.estimateAccuracy !== null;
	return record.loadResilience !== null;
}

/**
 * The credit one delivery earns for its timing, 0..1 (`org.fn_lateness_credit`, Decision #767): 1 when it
 * was sent by the end of its due day, else 1 ÷ (1 + days late ÷ √days promised), the promise counted as at
 * least a day. The on-time term is the mean of it, each delivery counting for its {@link recencyWeight}.
 */
export function latenessCredit(daysLate: number, daysPromised: number): number {
	if (daysLate <= 0) return 1;
	return 1 / (1 + daysLate / Math.sqrt(Math.max(1, daysPromised)));
}

/**
 * How much a past delivery counts beside the provider's latest one, 0..1 (`org.fn_recency_weight`, Decision
 * #767): 1 for the latest, halving for every half-life before it, never below the floor. Age runs from the
 * latest delivery rather than from today, so waiting changes nothing.
 */
export function recencyWeight(
	daysOlder: number,
	halfLife: number = STANDING_RECENCY_HALF_LIFE_DAYS,
	floor: number = STANDING_RECENCY_FLOOR,
): number {
	if (daysOlder <= 0 || halfLife <= 0) return 1;
	return Math.max(Math.min(1, Math.max(0, floor)), 0.5 ** (daysOlder / halfLife));
}

/**
 * A term's points: its weight's share of every weight's total, times 100, times its 0..1 figure (#597 flag
 * (c)). While the weights sum to 100 that is the weight itself; 0 when no weight is set. Rounded as the
 * database rounds them, to the cent.
 */
export function standingTermPoints(weight: number, totalWeight: number, figure: number): number {
	if (totalWeight <= 0 || weight <= 0) return 0;
	return Math.round(weight * (100 / totalWeight) * figure * 100) / 100;
}

/**
 * The efficiency composite (`reliability_efficiency`): the efficiency terms' figures weighted by their
 * Standing weights, or the on-time figure when every efficiency weight is 0.
 */
export function efficiencyComposite(
	weights: Readonly<Record<EfficiencyTerm, number>>,
	figures: Readonly<Record<EfficiencyTerm, number>>,
): number {
	const total = EFFICIENCY_TERMS.reduce((sum, t) => sum + Math.max(0, weights[t]), 0);
	if (total <= 0) return figures.on_time;
	const weighted = EFFICIENCY_TERMS.reduce(
		(sum, t) => sum + Math.max(0, weights[t]) * figures[t],
		0,
	);
	return Math.round((weighted / total) * 10000) / 10000;
}
// #endregion
