import type {
	ExploreItem,
	ExploreParams,
	ProductItem,
	PromotionSlotOutcome,
	PromotionTier,
	ServiceItem,
	SponsoredPromo,
} from "@projective/types/explore";
import { type PlacementSurface, promotionNicheOf } from "@projective/types/catalogue";
import { matchesEveryWord } from "../explore/lexical.ts";
import { getResults, type QueryMoney } from "../explore/query.ts";
import type { SemanticSimilarity } from "../explore/semantic.ts";

/**
 * placement-engine — which promoted listing, if any, a slot shows (Decision #770).
 *
 * Organic ranking is never for sale: nothing here reorders a ranked list. Each rail (services, products)
 * has its own labelled slots, filled from the live flights in three steps. {@link searchOffers} and
 * {@link homeOffers} say which flights are RELEVANT, {@link fillSlots} drops what this viewer must not be
 * shown, and the rest share the slots by weighted draw: relevance, the seller's delivery record, and how
 * far the flight is behind on the clicks it is owed. What was paid is not an input.
 *
 * A slot with nothing relevant to show is not drawn at all. Pure, so the rules are tested without a
 * database.
 */

// #region What it chooses from
/** One flight that may show now (`marketplace.promotion_board`). */
export interface BoardFlight {
	id: string;
	entityId: string;
	surface: PlacementSurface;
	/** The seller, `user:<uuid>` or `team:<uuid>`. */
	owner: string;
	/** Their Reliability Index, 0 to 1. */
	reliability: number;
	/** How far behind it is on the clicks it is owed, 0.25 to 4; 1 is on time. */
	need: number;
	/** 0 goes first, 1 has had its share of the niche's clicks, 2 pays only when it sells. */
	turn: number;
	/** It has had today's clicks. */
	held: boolean;
}

/** The dials that choose between flights (`catalogue.economics_config`, `promo_*`). */
export interface PromotionDials {
	slotsPerRail: number;
	/** The similarity from which a listing answers the search without sharing its words. */
	matchMin: number;
	/** The least similarity, and the least share of the best organic result's, for a related listing. */
	relatedMin: number;
	relatedRelative: number;
	/** Whether Explore Home may follow what a viewer has looked at, and how near the top it must be. */
	personal: boolean;
	personalTopShare: number;
}

/** What one signed-in viewer must not be shown as promoted (`marketplace.promotion_viewer_state`). */
export interface PromotionViewer {
	/** They let Explore Home follow what they have looked at. */
	personal: boolean;
	/** Flights they have seen often enough for now. */
	capped: ReadonlySet<string>;
	/** Listings they clicked, hid, bought or hired. */
	muted: ReadonlySet<string>;
	/** Themselves and their teams. */
	owners: ReadonlySet<string>;
}

/** A listing a slot may show. */
export type PromotableItem = ServiceItem | ProductItem;

/** The rails a promoted slot can head. */
export type PromotedRail = SponsoredPromo["rail"];

/** One live flight and the published listing it promotes. */
export interface FlightListing {
	flight: BoardFlight;
	item: PromotableItem;
}

/** A flight relevant enough for one rail, and why. */
export interface Candidate extends FlightListing {
	tier: PromotionTier;
	/** How close it is to the search or the viewer; `null` when only words or filters matched it. */
	similarity: number | null;
}

/** What one rail could show before the viewer is considered. */
export interface RailOffer {
	rail: PromotedRail;
	/** The niche the slot is counted in: what the rail is mostly about. */
	niche: string;
	/** Nothing may be promoted beside this search at all. */
	suppressed: boolean;
	candidates: Candidate[];
}

const RAILS: readonly PromotedRail[] = ["services", "products"];

function nicheOf(rail: PromotedRail, category: string | undefined): string {
	return promotionNicheOf(rail === "services" ? "service" : "product", category);
}

/** Whether an item is a listing, the only thing a seller may promote. */
export function isPromotable(item: ExploreItem | undefined): item is PromotableItem {
	return item?.type === "services" || item?.type === "products";
}
// #endregion

// #region Relevance
/** What {@link searchOffers} reads. */
export interface SearchRelevance {
	/** The live flights on the search surface. */
	flights: readonly FlightListing[];
	params: ExploreParams;
	/** The organic results, in their served order. */
	results: readonly ExploreItem[];
	/** Each listing's similarity to the typed words; `null` when there is none to go by. */
	similarity: SemanticSimilarity | null;
	dials: PromotionDials;
	/** The viewer's display currency, which the money facets are read in. */
	money?: QueryMoney;
}

/** The closest of a rail's own organic results, or `null` when none of them has a similarity. */
function bestSimilarity(
	organic: readonly ExploreItem[],
	similarity: SemanticSimilarity | null,
): number | null {
	let best: number | null = null;
	for (const item of organic) {
		const score = similarity?.get(item.id);
		if (score !== undefined && (best === null || score > best)) best = score;
	}
	return best;
}

/**
 * What each rail of a search may promote. A listing MATCHES when it passes every filter and answers the
 * words, by holding all of them or by meaning; with no words typed, passing the filters is the match. It is
 * RELATED when it passes the filters, sells in a category the rail's own results are in, and is nearly as
 * close as the best of them. A rail with no organic result, or whose best one is not close, shows nothing.
 * When similarity is not available only the words count and nothing is related.
 */
export function searchOffers(input: SearchRelevance): RailOffer[] {
	const { params, dials } = input;
	const typed = params.q.trim() !== "";
	const listings = [...new Map(input.flights.map((f) => [f.item.id, f.item])).values()];
	const filtered = new Set(
		getResults(listings, { ...params, q: "" }, undefined, undefined, input.money)
			.map((item) => item.id),
	);
	const rails = params.category === "all" ? RAILS : RAILS.filter((r) => r === params.category);

	return rails.map((rail) => {
		const organic = input.results.filter((it): it is PromotableItem =>
			isPromotable(it) && it.type === rail
		);
		const niche = nicheOf(rail, organic[0]?.category ?? params.filters.cat?.[0]);
		const best = typed ? bestSimilarity(organic, input.similarity) : null;
		if (organic.length === 0 || (best !== null && best < dials.relatedMin)) {
			return { rail, niche, suppressed: true, candidates: [] };
		}
		const categories = new Set(organic.map((it) => it.category));
		const relatedFloor = best === null
			? Infinity
			: Math.max(dials.relatedMin, best * dials.relatedRelative);

		const candidates = input.flights.flatMap(({ flight, item }): Candidate[] => {
			if (item.type !== rail || !filtered.has(item.id)) return [];
			if (!typed) return [{ flight, item, tier: "match", similarity: null }];
			const similarity = best === null ? null : input.similarity?.get(item.id) ?? null;
			if (
				matchesEveryWord(item, params.q) ||
				(similarity !== null && similarity >= dials.matchMin)
			) {
				return [{ flight, item, tier: "match", similarity }];
			}
			if (similarity !== null && similarity >= relatedFloor && categories.has(item.category)) {
				return [{ flight, item, tier: "related", similarity }];
			}
			return [];
		});
		return { rail, niche, suppressed: false, candidates };
	});
}

/** What {@link homeOffers} reads. */
export interface HomeRelevance {
	/** The live flights on the Home surface. */
	flights: readonly FlightListing[];
	/** Every published item, for how many listings of each kind there are. */
	items: readonly ExploreItem[];
	byId: ReadonlyMap<string, ExploreItem>;
	/** The viewer's own nearest items, by what they have looked at (`context-ranking.ts`). */
	context: SemanticSimilarity;
	dials: PromotionDials;
}

/**
 * What each Home rail may promote: only a listing among the closest `personalTopShare` of its kind to what
 * the viewer has looked at. A viewer without enough history has no context, and no slot is on offer.
 */
export function homeOffers(input: HomeRelevance): RailOffer[] {
	if (input.context.size === 0) return [];
	return RAILS.flatMap((rail) => {
		const total = input.items.reduce((n, it) => n + (it.type === rail ? 1 : 0), 0);
		const nearest = [...input.context]
			.filter(([id]) => input.byId.get(id)?.type === rail)
			.sort((a, b) => b[1] - a[1]);
		if (nearest.length === 0) return [];
		const top = new Map(nearest.slice(0, Math.ceil(total * input.dials.personalTopShare)));
		const first = input.byId.get(nearest[0][0]);
		return [{
			rail,
			niche: nicheOf(rail, isPromotable(first) ? first.category : undefined),
			suppressed: false,
			candidates: input.flights.flatMap(({ flight, item }): Candidate[] => {
				const similarity = top.get(item.id);
				return item.type === rail && similarity !== undefined
					? [{ flight, item, tier: "personal", similarity }]
					: [];
			}),
		}];
	});
}
// #endregion

// #region Choosing
/** How much a tier weighs in the draw: a listing that answers the search goes well before a related one. */
export const TIER_WEIGHT: Readonly<Record<PromotionTier, number>> = Object.freeze({
	match: 1,
	personal: 1,
	related: 0.35,
});

/** What a seller with no delivery record still weighs, so a poor one is shown less and never erased. */
const RELIABILITY_BASE = 0.5;

/** A candidate's share of the draw. */
export function drawWeight(candidate: Candidate): number {
	const { reliability, need } = candidate.flight;
	return (RELIABILITY_BASE + reliability) * need * TIER_WEIGHT[candidate.tier];
}

/** One rail's slots: what each shows, in order, and what came of each. */
export interface FilledRail {
	rail: PromotedRail;
	niche: string;
	picks: Candidate[];
	outcomes: PromotionSlotOutcome[];
}

/**
 * Fill one rail's slots for one viewer (`null` for a guest). Flights that are held for today, and what the
 * viewer has seen enough of, muted, or sells themselves, are dropped. The rest are drawn without
 * replacement, each in proportion to {@link drawWeight}; a later `turn` takes only a slot no earlier one
 * wants, and a seller holds at most one slot in a rail.
 */
export function fillSlots(
	offer: RailOffer,
	viewer: PromotionViewer | null,
	slots: number,
	random: () => number = Math.random,
): FilledRail {
	const open = offer.candidates.filter(({ flight }) =>
		!flight.held && !viewer?.capped.has(flight.id) && !viewer?.muted.has(flight.entityId) &&
		!viewer?.owners.has(flight.owner)
	);
	// Efraimidis–Spirakis: sorting by random^(1/weight) is a weighted draw without replacement.
	const drawn = open
		.map((candidate) => ({ candidate, key: Math.pow(random(), 1 / drawWeight(candidate)) }))
		.sort((a, b) => a.candidate.flight.turn - b.candidate.flight.turn || b.key - a.key);

	const picks: Candidate[] = [];
	const sellers = new Set<string>();
	for (const { candidate } of drawn) {
		if (picks.length >= slots) break;
		if (sellers.has(candidate.flight.owner)) continue;
		sellers.add(candidate.flight.owner);
		picks.push(candidate);
	}

	const empty: PromotionSlotOutcome = offer.suppressed
		? "suppressed"
		: offer.candidates.length > picks.length
		? "held"
		: "no_supply";
	return {
		rail: offer.rail,
		niche: offer.niche,
		picks,
		outcomes: Array.from({ length: slots }, (_, i) => picks[i]?.tier ?? empty),
	};
}
// #endregion
