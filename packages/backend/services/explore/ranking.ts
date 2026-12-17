import type { ExploreItem, RankingWeightRow } from "@projective/types/explore";

/**
 * ranking — the discovery quality score (PRODUCT_SPEC §Reputation & Discovery).
 *
 * One number per item that every "recommended" ordering reads: the order the catalogue is assembled
 * in, the Home feed's ranked lists and a `?sort=recommended` search. PURE over what it is handed —
 * the catalogue loader (`./live-catalog.ts`) gathers each item's {@link RankSignals} and the live
 * `search.search_weights` coefficients — so the same inputs always rank the same way, on the server
 * and in a test.
 *
 * ```
 * total = standing × (sentiment + volume + efficiency + boost + starter) + penalty + clientTrust
 * ```
 *
 * - **Sentiment, with a cold-start prior.** An item's rating is shrunk toward the corpus mean by
 *   {@link PRIOR_REVIEWS} pseudo-reviews, so a newcomer with no reviews starts at the marketplace's
 *   average instead of at zero, and one five-star review cannot outrank fifty 4.9s.
 * - **Volume.** Review count, saturating logarithmically at {@link VOLUME_SATURATION}: the first
 *   reviews matter most, and a long-established record stops compounding — the entrenchment the spec's
 *   Discovery Loop exists to prevent.
 * - **Delivery efficiency.** The Reliability Index's efficiency composite (0–1,
 *   `org.entity_standing.reliability_efficiency`): on-time delivery, estimate accuracy and load
 *   resilience at their Standing weights. Standing computes it, baseline included, so a seller without
 *   enough history arrives at the platform median and ranks mid-field, never last; this module only
 *   weighs it (Decision #587). How much work a seller holds is not a term: it counts only when the
 *   client gives a date, through `./deadline.ts` (Decision #769).
 * - **Discovery Boost.** The "fighting chance": new or first-rung talent with a clean (even if short)
 *   record — {@link earnsDiscoveryBoost}.
 * - **Starter boost.** On top of the Discovery Boost, for a newcomer with a verified portfolio
 *   ({@link earnsStarterBoost}). It fades with their first reviews and is dealt in turns: every few hours
 *   each of them gets between none and twice of it ({@link discoveryTurn}), the same on average, so the
 *   first screen is shared between them. The Discovery Boost itself never takes turns (Decision #772).
 * - **Standing.** The rung's discovery multiplier (`org.standing_levels.discovery_weight_bp`) scales
 *   the positive terms. Verification is never a term of its own: it only opens the starter boost, which
 *   ends with the first reviews (§Reputation & Discovery 5, Decision #772), and nothing here can be bought.
 * - **Trust penalty.** Active discovery-rank penalties (`search.profiles_index.discovery_penalty`)
 *   subtract, unscaled by Standing, so a rung never shields a penalised owner. The catalogue reads that
 *   cache with the service role: no guest or other user can read a person's penalty (G15, #629).
 *
 * A typed search's default "Best match" order adds one term to that score, in the same units:
 *
 * ```
 * best match = total + text_relevance × lexical
 * ```
 *
 * where `lexical` (0–1, `./lexical.ts`) is how well the item matches the words typed. The quality
 * score itself never reads the query, so "recommended" means the same thing with or without one. When the
 * client says when they need the work, either order then keeps `deadlineFit` of each late item's score.
 */

// #region Weights

/** The `search.search_weights` keys this module reads. */
export const RANKING_WEIGHT_KEYS = [
	"review_sentiment",
	"review_count",
	"deadline_fit",
	"reliability_efficiency",
	"discovery_boost",
	"starter_boost",
	"penalty",
	"interest_history",
	"text_relevance",
	"client_trust",
	"context_affinity",
] as const;

/** One coefficient the score reads. */
export type RankingWeightKey = typeof RANKING_WEIGHT_KEYS[number];

/** The resolved coefficients — one per key, `0` for a factor that is switched off or absent. */
export type RankingWeights = Readonly<Record<RankingWeightKey, number>>;

/** The coefficients, plus the keys the table does not hold at all. */
export interface ResolvedWeights {
	weights: RankingWeights;
	/**
	 * Keys with no row. They score as switched off — the table, not this module, decides every
	 * coefficient — and are reported so a database seeded before a factor existed is diagnosable
	 * instead of silently re-weighted.
	 */
	missing: RankingWeightKey[];
}

/**
 * Resolve the live weight rows into the coefficients the score reads. An inactive row scores `0`
 * (an admin switched the factor off) and a negative or non-numeric weight is clamped to `0`, the
 * same floor `search.fn_set_weight` applies.
 */
export function resolveWeights(rows: readonly RankingWeightRow[]): ResolvedWeights {
	const byKey = new Map(rows.map((row) => [row.key, row]));
	const weightOf = (key: RankingWeightKey): number => {
		const row = byKey.get(key);
		if (!row?.is_active) return 0;
		const value = Number(row.weight);
		return Number.isFinite(value) && value > 0 ? value : 0;
	};
	return {
		weights: {
			review_sentiment: weightOf("review_sentiment"),
			review_count: weightOf("review_count"),
			deadline_fit: weightOf("deadline_fit"),
			reliability_efficiency: weightOf("reliability_efficiency"),
			discovery_boost: weightOf("discovery_boost"),
			starter_boost: weightOf("starter_boost"),
			penalty: weightOf("penalty"),
			interest_history: weightOf("interest_history"),
			text_relevance: weightOf("text_relevance"),
			client_trust: weightOf("client_trust"),
			context_affinity: weightOf("context_affinity"),
		},
		missing: RANKING_WEIGHT_KEYS.filter((key) => !byKey.has(key)),
	};
}

/** Every factor switched off — what a catalogue built without weight rows scores with. */
export const NO_WEIGHTS: RankingWeights = resolveWeights([]).weights;

// #endregion

// #region Dials

/**
 * The cold-start prior's strength, in reviews: an item's own average carries `n / (n + 5)` of its
 * sentiment and the corpus mean the rest — half the story after five reviews, ~91% after fifty.
 */
export const PRIOR_REVIEWS = 5;

/** The review count at which volume stops adding (the curve is logarithmic up to it). */
export const VOLUME_SATURATION = 50;

/** The penalty severity at which the trust penalty bites in full; the score clamps to it. */
export const PENALTY_CAP = 10;

/**
 * The prior's mean when nothing in the corpus is rated yet. It cannot change an ordering then — every
 * item shares it — so any in-range value is correct; four is the marketplace's stated bar for "clean".
 */
export const FALLBACK_PRIOR_MEAN = 4;

/** The Discovery Boost's three tests (PRODUCT_SPEC §Reputation & Discovery 2, "The Fighting Chance"). */
export const DISCOVERY_BOOST = Object.freeze({
	/** "Newer": joined within this many days … */
	newcomerDays: 90,
	/** … or "less experienced": still on this Standing rung or below (1 = New). */
	newcomerMaxLevel: 1,
	/** "Clean (even if short)": no rating average below this once there is one. */
	cleanRating: 4,
});

/** What decides the starter boost besides its coefficient (`security.platform_params`, Decision #772). */
export interface StarterDials {
	/** Whether a newcomer needs a verified portfolio for it. */
	requiresVerified: boolean;
	/** The review count at which it has faded to nothing. */
	fadeReviews: number;
}

/** The dials a score reads when none are handed to it: the strict ones, so an omission grants nothing. */
export const STARTER_DIALS: Readonly<StarterDials> = Object.freeze({
	requiresVerified: true,
	fadeReviews: 5,
});

/** `discovery_weight_bp`'s unit: 10,000 basis points = 1.0×. */
export const BASIS_POINTS = 10_000;

// #endregion

// #region Signals

/** A reputation track: an average out of five and the number of reviews behind it. */
export interface RatingSignal {
	value: number;
	count: number;
}

/** Everything one item is scored on. Gathered by the catalogue loader; never fetched here. */
export interface RankSignals {
	/**
	 * The track that speaks for the item — a seller's delivery reviews for their profile and listings,
	 * a buyer's client reviews for theirs. Absent when it has none.
	 */
	rating?: RatingSignal;
	/** A seller's own profile, or one of their services: what the Discovery Boost is for. */
	talent?: boolean;
	/**
	 * The owner's delivery-efficiency composite, 0–1 (`org.entity_standing.reliability_efficiency`; a
	 * team's is its active members' mean), already at Standing's baseline below its minimum history.
	 * Present on {@link talent} only.
	 */
	efficiency?: number;
	/** The owner's earned Standing rung, 1 (New) to 5 (Elite); absent for a buyer. */
	standingLevel?: number;
	/** The rung's discovery multiplier in basis points; absent is 1.0×. */
	standingWeightBp?: number;
	/** Active discovery-rank penalty severity on the owner (`0` when clean). */
	penalty: number;
	/**
	 * The item's client party is warned: its Client Trust Score is below 3.00 from 3 reviews (Decision
	 * #486 (C)). Set only on a project opening; "their project posts are de-ranked".
	 */
	clientWarned?: boolean;
	/** Whole days since the owner joined. */
	tenureDays: number;
	/** The owner's identity is checked and their public portfolio shows enough pieces. */
	verifiedPortfolio?: boolean;
	/** Reviews the owner has had as a seller, on anything: a new listing starts with none of its own. */
	ownerReviews?: number;
	/** How much of the starter boost this turn deals the owner, 0 to 2; absent is 1, its average. */
	turn?: number;
}

/** What a score is computed against. */
export interface RankContext {
	weights: RankingWeights;
	/** The mean the cold-start prior shrinks this item's rating toward — {@link priorMeanOf} its track. */
	priorMean: number;
	/** The starter boost's dials; absent is {@link STARTER_DIALS}. */
	starter?: Readonly<StarterDials>;
}

/** One item's score, term by term. */
export interface ScoreBreakdown {
	sentiment: number;
	volume: number;
	/** `reliability_efficiency` × the owner's efficiency composite; zero where none is carried. */
	efficiency: number;
	boost: number;
	/** `starter_boost` × what is left of it after the owner's reviews × this turn's share. */
	starter: number;
	/** The Standing multiplier applied to the five terms above (1 = no effect). */
	standing: number;
	/** The weighted trust penalty — zero or negative, never scaled by Standing. */
	penalty: number;
	/** `−client_trust` for a warned client's opening, else zero; never scaled by Standing. */
	clientTrust: number;
	total: number;
}

// #endregion

// #region Score

const clamp = (value: number, min: number, max: number): number =>
	Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;

/**
 * The corpus mean a track's prior shrinks toward: the average over every review on that track (each
 * rated item weighted by its count), or {@link FALLBACK_PRIOR_MEAN} when no item is rated.
 */
export function priorMeanOf(ratings: Iterable<RatingSignal | undefined>): number {
	let sum = 0;
	let count = 0;
	for (const rating of ratings) {
		if (!rating || rating.count <= 0) continue;
		sum += clamp(rating.value, 0, 5) * rating.count;
		count += rating.count;
	}
	return count > 0 ? sum / count : FALLBACK_PRIOR_MEAN;
}

/**
 * Whether an item earns the newcomer Discovery Boost: it is a seller's profile or service, and its owner
 * carries no active penalty and no rating below {@link DISCOVERY_BOOST.cleanRating}, and is either newer
 * than {@link DISCOVERY_BOOST.newcomerDays} or still on the first rung.
 */
export function earnsDiscoveryBoost(signals: RankSignals): boolean {
	if (!signals.talent) return false;
	if (signals.penalty > 0) return false;
	const rating = signals.rating;
	if (rating && rating.count > 0 && rating.value < DISCOVERY_BOOST.cleanRating) return false;
	const newer = signals.tenureDays <= DISCOVERY_BOOST.newcomerDays;
	const lessExperienced = (signals.standingLevel ?? 1) <= DISCOVERY_BOOST.newcomerMaxLevel;
	return newer || lessExperienced;
}

/**
 * The reviews the starter boost fades over: the owner's, or the item's own if it has more. Counted on the
 * owner so that a seller with a record cannot start again with each new listing.
 */
function starterReviews(signals: RankSignals): number {
	return Math.max(0, signals.rating?.count ?? 0, signals.ownerReviews ?? 0);
}

/**
 * Whether an item earns the starter boost: it earns the Discovery Boost, its owner has fewer reviews than
 * the boost fades over, and their portfolio is verified (unless the dial asks for none).
 */
export function earnsStarterBoost(
	signals: RankSignals,
	dials: Readonly<StarterDials> = STARTER_DIALS,
): boolean {
	return (signals.verifiedPortfolio === true || !dials.requiresVerified) &&
		starterReviews(signals) < dials.fadeReviews && earnsDiscoveryBoost(signals);
}

/**
 * How much of the starter boost an owner gets in the turn running at `now`: 0 to 2, averaging 1 over
 * owners and over turns. It depends on the owner and the turn alone, so every server and every visitor
 * sees one order until the next turn. With no turns (`turnHours` 0) everyone gets 1.
 */
export function discoveryTurn(ownerId: string, now: number, turnHours: number): number {
	if (!(turnHours > 0)) return 1;
	// FNV-1a over the pair, then Murmur3's finaliser: neighbouring turns must not look alike.
	let hash = 0x811c9dc5;
	for (const char of `${ownerId}:${Math.floor(now / (turnHours * 3_600_000))}`) {
		hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193);
	}
	hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
	hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
	return ((hash ^ (hash >>> 16)) >>> 0) / 0xffffffff * 2;
}

/** Score one item. See the module header for the model. */
export function scoreItem(signals: RankSignals, context: RankContext): ScoreBreakdown {
	const w = context.weights;
	const count = Math.max(0, signals.rating?.count ?? 0);
	const own = clamp(signals.rating?.value ?? 0, 0, 5);
	const prior = clamp(context.priorMean, 0, 5);
	const shrunk = (PRIOR_REVIEWS * prior + count * own) / (PRIOR_REVIEWS + count);

	const sentiment = w.review_sentiment * (shrunk / 5);
	const volume = w.review_count * Math.min(1, Math.log1p(count) / Math.log1p(VOLUME_SATURATION));
	const efficiency = signals.efficiency === undefined
		? 0
		: w.reliability_efficiency * clamp(signals.efficiency, 0, 1);
	const boost = earnsDiscoveryBoost(signals) ? w.discovery_boost : 0;
	const dials = context.starter ?? STARTER_DIALS;
	const starter = earnsStarterBoost(signals, dials)
		? w.starter_boost * (1 - starterReviews(signals) / dials.fadeReviews) *
			clamp(signals.turn ?? 1, 0, 2)
		: 0;
	const standing = clamp(signals.standingWeightBp ?? BASIS_POINTS, 0, 10 * BASIS_POINTS) /
		BASIS_POINTS;
	const penalty = -(w.penalty * clamp(signals.penalty, 0, PENALTY_CAP)) / PENALTY_CAP || 0;
	const clientTrust = signals.clientWarned ? -w.client_trust : 0;

	return {
		sentiment,
		volume,
		efficiency,
		boost,
		starter,
		standing,
		penalty,
		clientTrust,
		total: standing * (sentiment + volume + efficiency + boost + starter) + penalty + clientTrust,
	};
}

/**
 * An item's Best match score: its quality score plus `text_relevance` × how well it matches the words
 * typed (`lexical`, clamped to 0–1). With the coefficient switched off it is the quality score.
 */
export function bestMatchScore(quality: number, lexical: number, weights: RankingWeights): number {
	return quality + weights.text_relevance * clamp(lexical, 0, 1);
}

/**
 * The deterministic "recommended" order over precomputed scores: best score first, then the newer
 * item, then the id — no two items ever tie, so a sort is the same on every render (SSR/resume-safe).
 * An item with no score ranks as zero.
 */
export function byScore(
	scores: ReadonlyMap<string, number>,
): (a: Pick<ExploreItem, "id" | "createdAt">, b: Pick<ExploreItem, "id" | "createdAt">) => number {
	return (a, b) =>
		(scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0) ||
		(a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0) ||
		(a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

// #endregion
