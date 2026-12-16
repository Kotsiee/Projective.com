import { actingUserId } from "../../core/acting-user.ts";
import { serverEnv } from "../../core/env.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";
import { type Catalog, entityKey } from "../explore/live-catalog.ts";
import type { QueryMoney } from "../explore/query.ts";
import type { SemanticSimilarity } from "../explore/semantic.ts";
import type { PlacementSurface } from "@projective/types/catalogue";
import type {
	ExploreItem,
	ExploreParams,
	PromotionTier,
	SponsoredPromo,
} from "@projective/types/explore";
import { countSlots, type PromotionBoard, readBoard, readViewer } from "./placement-board.ts";
import {
	type Candidate,
	fillSlots,
	type FlightListing,
	homeOffers,
	isPromotable,
	type PromotableItem,
	type PromotionViewer,
	type RailOffer,
	searchOffers,
} from "./placement-engine.ts";
import { mintPlacementToken, newNonce, placementTokenKey } from "./placement-token.ts";

/**
 * promoted-cards — the promoted cards one page shows (Decision #770): the board and the viewer's limits
 * ({@link readBoard}, {@link readViewer}) put through the pure engine, each chosen card signed so what
 * happens to it can be counted.
 *
 * The caller has already decided the viewer may see promoted cards at all. A 13–17 account is stopped
 * there, before anything here is read, and again by the database's own answer for the viewer. The cards are
 * returned beside the organic results, which nothing here receives a writable copy of.
 */

// #region Card
/** Why a card is there, in the words it shows beside "Promoted". */
export function promotionReason(tier: PromotionTier, typed: boolean): string {
	if (tier === "related") return "Related to your search";
	if (tier === "personal") return "Based on what you've viewed";
	return typed ? "Matches your search" : "Matches your filters";
}

function cardOf(item: PromotableItem, tier: PromotionTier, reason: string, token: string) {
	return {
		variant: "sponsored",
		id: `sp-${item.id}`,
		rail: item.type,
		itemId: item.id,
		title: item.title,
		body: item.summary,
		media: item.media ?? "",
		mediaPlaceholder: item.mediaPlaceholder,
		owner: item.owner,
		href: `/view/${item.id}`,
		cta: item.type === "services" ? "View service" : "View product",
		tier,
		reason,
		token,
	} satisfies SponsoredPromo;
}
// #endregion

// #region Flights
/** A flight's `entity_type` as the catalogue keys it. */
const ENTITY_KIND: Readonly<Record<string, string>> = {
	service: "service_blueprint",
	product: "product",
};

/** The surface's flights whose listing is published, oldest first. */
function flightsOn(
	board: PromotionBoard,
	surface: PlacementSurface,
	catalog: Pick<Catalog, "byId" | "itemIdByEntity">,
): FlightListing[] {
	return board.flights.flatMap((flight) => {
		const kind = ENTITY_KIND[flight.entityType];
		if (flight.surface !== surface || !kind) return [];
		const id = catalog.itemIdByEntity.get(entityKey(kind, flight.entityId));
		const item = id ? catalog.byId.get(id) : undefined;
		return isPromotable(item) ? [{ flight, item }] : [];
	});
}
// #endregion

// #region Drawing
/** The viewer a page is drawn for: nobody, a proven person, or someone whose token does not check out. */
type Viewer = { id: string; limits: PromotionViewer | null };

async function viewerOf(actor: ReadActor): Promise<Viewer | null> {
	if (!actor.userId) return { id: "", limits: null };
	const acting = await actingUserId(actor);
	if (!acting.ok) return null;
	const limits = await readViewer(acting.userId);
	return limits ? { id: acting.userId, limits } : null;
}

interface Draw {
	surface: PlacementSurface;
	offers: readonly RailOffer[];
	slots: number;
	viewer: Viewer;
	key: CryptoKey;
	typed: boolean;
}

/** Fill every rail, count what each slot came to, and sign the cards. */
async function draw(input: Draw): Promise<SponsoredPromo[]> {
	const rails = input.offers.map((offer) => fillSlots(offer, input.viewer.limits, input.slots));
	for (const rail of rails) countSlots(input.surface, rail.niche, rail.outcomes);
	const sign = async (candidate: Candidate, niche: string, position: number) => {
		const { flight, item, tier, similarity } = candidate;
		const token = await mintPlacementToken(
			{
				placementId: flight.id,
				tier,
				surface: input.surface,
				niche,
				position,
				similarity,
				nonce: newNonce(),
			},
			input.viewer.id,
			input.key,
		);
		return cardOf(item, tier, promotionReason(tier, input.typed), token);
	};
	return await Promise.all(
		rails.flatMap(({ niche, picks }) => picks.map((pick, i) => sign(pick, niche, i))),
	);
}

/** The signing key, or `null` where the server has no root secret and so cannot count a card. */
function signingKey(): Promise<CryptoKey> | null {
	const root = serverEnv().supabaseServiceRoleKey;
	return root ? placementTokenKey(root) : null;
}

/** Run a draw; a failure is logged and shows no promoted card, never an error page. */
async function softly(run: () => Promise<SponsoredPromo[]>): Promise<SponsoredPromo[]> {
	try {
		return await run();
	} catch (error) {
		console.error("[promotions] a page is served without promoted cards", error);
		return [];
	}
}
// #endregion

// #region Surfaces
/** What {@link promotedForSearch} reads. */
export interface SearchCards {
	catalog: Pick<Catalog, "byId" | "itemIdByEntity">;
	params: ExploreParams;
	/** The organic results, in the order they are served. */
	results: readonly ExploreItem[];
	/** The query's similarities, or `null` when the search ranked by words alone. */
	similarity: SemanticSimilarity | null;
	actor: ReadActor;
	money?: QueryMoney;
}

/**
 * The promoted cards beside a search's first page: at most `promo_slots_per_rail` at the head of the
 * services and the products rail, none on any other. A viewer's limits are read only when something
 * relevant is promoted.
 */
export function promotedForSearch(input: SearchCards): Promise<SponsoredPromo[]> {
	return softly(async () => {
		const key = await signingKey();
		const board = key ? await readBoard() : null;
		if (!key || !board || board.dials.slotsPerRail < 1) return [];
		const offers = searchOffers({
			flights: flightsOn(board, "explore_results", input.catalog),
			params: input.params,
			results: input.results,
			similarity: input.similarity,
			dials: board.dials,
			money: input.money,
		});
		const viewer = offers.some((offer) => offer.candidates.length > 0)
			? await viewerOf(input.actor)
			: { id: "", limits: null };
		if (!viewer) return [];
		return draw({
			surface: "explore_results",
			offers,
			slots: board.dials.slotsPerRail,
			viewer,
			key,
			typed: input.params.q.trim() !== "",
		});
	});
}

/** What {@link promotedForHome} reads. */
export interface HomeCards {
	catalog: Pick<Catalog, "byId" | "items" | "itemIdByEntity">;
	actor: ReadActor;
	/** The viewer's own nearest items; read only once it is known a slot could use them. */
	context: () => Promise<SemanticSimilarity>;
}

/**
 * The promoted cards on Explore Home: only for a signed-in adult, only while `promo_personal_enabled` is on
 * and they have not turned it off, and only listings close to what they have looked at.
 */
export function promotedForHome(input: HomeCards): Promise<SponsoredPromo[]> {
	return softly(async () => {
		if (!canReadLive(input.actor)) return [];
		const key = await signingKey();
		const board = key ? await readBoard() : null;
		if (!key || !board?.dials.personal || board.dials.slotsPerRail < 1) return [];
		const viewer = await viewerOf(input.actor);
		if (!viewer?.limits?.personal) return [];
		const offers = homeOffers({
			flights: flightsOn(board, "explore_home", input.catalog),
			items: input.catalog.items,
			byId: input.catalog.byId,
			context: await input.context(),
			dials: board.dials,
		});
		return draw({
			surface: "explore_home",
			offers,
			slots: board.dials.slotsPerRail,
			viewer,
			key,
			typed: false,
		});
	});
}
// #endregion
