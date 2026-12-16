import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import {
	type Catalog,
	entityKey,
	loadCatalog,
	onCuratedPeopleRail,
	readProjectPreview,
	stampOf,
} from "./live-catalog.ts";
import { promotedForHome, promotedForSearch } from "../promotions/promoted-cards.ts";
import { getAnonClient, getUserClient } from "../../core/supabase.ts";
import { serverEnv } from "../../core/env.ts";
import { publicObjectUrl } from "../../core/storage-url.ts";
import { buildLiveViewPage, composeViewPage, NO_REVIEWS, semanticSimilarTo } from "./live-view.ts";
import { ANONYMOUS_READER, canReadLive, type ReadActor, tenantOf } from "../read-actor.ts";
import { logDiscoveryQuery } from "../search/query-log.ts";
import {
	EmbeddingBackendService,
	isEmbeddableQuery,
	normaliseQuery,
	reportEmbeddingFallback,
} from "../search/EmbeddingBackendService.ts";
import { type DeadlineLens, deadlineLens, withForecasts } from "./deadline.ts";
import {
	getResults,
	groupResults,
	isExplicitSort,
	type QueryMoney,
	rankRecommended,
	relatedSearches,
} from "./query.ts";
import {
	nearestKindsFor,
	SEMANTIC_POOL,
	semanticResults,
	type SemanticSimilarity,
	similarityFrom,
} from "./semantic.ts";
import {
	resultOrderCache,
	resultOrderKey,
	sharedNeighbours,
	similarityCache,
	similarityCacheKey,
	similarityDeps,
} from "./similarity-cache.ts";
import { discoveryPrompts, suggestFrom } from "./suggest.ts";
import {
	blendContext,
	matchedBriefs,
	NO_CONTEXT,
	NO_PERSONAL_RAILS,
	personaliseHome,
	personalRails,
	topicsOf,
	trendingRail,
	type ViewerContext,
} from "./personalise.ts";
import { HOME_CONTEXT_KINDS, viewerContext } from "./context-ranking.ts";
import { ownHandlesOf, readViewerSignals } from "./viewer-signals.ts";
import { helpStripFrom } from "./help-strip.ts";
import { CTA_BUSINESS, CTA_FORK, CTA_FREELANCER } from "./conversion-banners.ts";
import { HelpBackendService } from "../editorial/HelpBackendService.ts";
import type { HelpCentreLibrary } from "../editorial/help-library.ts";
import {
	type DiscoveryRanking,
	type DiscoveryRankingReason,
	type DiscoverySim,
	NO_DISCOVERY_SIM,
} from "@projective/types/explore";
import type {
	ArticleItem,
	EditorialPromo,
	EntityView,
	ExploreItem,
	ExploreParams,
	HomeFeed,
	PlatformStats,
	ProductItem,
	ProfileItem,
	ProjectItem,
	PromoSlot,
	SearchPayload,
	ServiceItem,
	SponsoredPromo,
	Suggestions,
	SuggestQuery,
	Testimonial,
} from "@projective/types/explore";

/**
 * ExploreBackendService — the FAT server-side discovery service.
 *
 * It owns the discovery query: filtering, ranking, merged-section grouping, item lookup, the composed
 * Home feed and the `/view/[id]` page. Thin routes under `apps/web/routes/api/explore/*` do HTTP
 * parsing + Zod validation, then delegate here; the `/explore` and `/view` routes call these directly
 * for SSR first paint. Islands never reach this — they `fetch` the routes via the thin
 * `ExploreService`.
 *
 * Every read is LIVE: the public marketplace is loaded from Postgres once per short TTL
 * (`./live-catalog.ts`) and the pure query layer (`./query.ts`) filters, ranks and groups it. There is
 * no fixture fallback. A database that cannot be reached answers `503` with a message the surface
 * renders as its error state, never a corpus that looks real and is not.
 */

// #region Constants
/** Default page size when a caller omits `limit`. */
const FEED_PAGE = 18;
/** The most a single isolated-feed page may ask for. */
const FEED_MAX = 60;

// The three conversion banners Home places between sections live in `./conversion-banners.ts`
// (Decision #669): product copy, checked there against the finance model.
// #endregion

// #region Composition

/**
 * A result that also says how its discovery content was ordered (Decision #179). Transport metadata on
 * the envelope, like `session`: the route turns it into the development-only `x-discovery-ranking`
 * header and it never reaches the JSON body. `reason` says why a search that could have ranked
 * semantically did not (`x-discovery-ranking-reason`).
 */
export type RankedResult<T> = ServiceResult<T> & {
	ranking: DiscoveryRanking;
	reason?: DiscoveryRankingReason;
};

function ranked<T>(
	result: ServiceResult<T>,
	ranking: DiscoveryRanking,
	reason?: DiscoveryRankingReason,
): RankedResult<T> {
	return reason ? { ...result, ranking, reason } : { ...result, ranking };
}

/** A search's semantic half: its neighbours and query vector, or why it ranks heuristically. */
type QuerySimilarity =
	| { similarity: SemanticSimilarity; vector: number[] }
	| { reason: DiscoveryRankingReason }
	| null;

async function querySimilarity(
	catalog: Catalog,
	params: ExploreParams,
	client: string | undefined,
): Promise<QuerySimilarity> {
	// Too short or letterless to mean anything to a vector: heuristic by design, not a fallback.
	if (!isEmbeddableQuery(normaliseQuery(params.q))) return null;
	// A later page of the same search reuses the first page's neighbours (see ./similarity-cache.ts).
	const cacheKey = similarityCacheKey(params);
	const cached = similarityCache.get(cacheKey);
	if (cached) return cached;
	try {
		const embedded = await EmbeddingBackendService.embedQuery(params.q, { client });
		if (!embedded.ok || !embedded.data) {
			const reason = embedded.details?.reason;
			// The caller spent its own budget: the expected answer to a burst, not a failure to log.
			if (reason === "client_budget") return { reason: "client_budget" };
			// An open breaker or a spent budget already logged its transition; one line per request is noise.
			if (reason !== "circuit_open" && reason !== "budget") {
				reportEmbeddingFallback("search", embedded.message ?? "no query vector");
			}
			return null;
		}
		// Every isolate shares one fn_nearest per query and catalogue version (SA:3028).
		const vector = embedded.data;
		const rows = await sharedNeighbours(
			params,
			() => similarityDeps().nearestTo(vector, nearestKindsFor(params.category), [], SEMANTIC_POOL),
		);
		const similarity = similarityFrom(
			rows,
			(kind, id) => catalog.itemIdByEntity.get(entityKey(kind, id)),
		);
		if (similarity.size === 0) return null;
		const found = { similarity, vector };
		similarityCache.set(cacheKey, found);
		return found;
	} catch (error) {
		reportEmbeddingFallback("search", error);
		return null;
	}
}

/** The error every read returns when the discovery load itself failed. */
function unavailable<T>(error: unknown): ServiceResult<T> {
	console.error("[explore]", error);
	return fail(503, {
		message: "Discovery is unavailable right now. Please try again in a moment.",
	});
}

/** Narrowing filters over the mixed catalogue. */
const ofType = <T extends ExploreItem["type"]>(catalog: Catalog, type: T) =>
	catalog.items.filter((it): it is Extract<ExploreItem, { type: T }> => it.type === type);

/**
 * The help centre's library for the editorial break, or `null` when it cannot be read: a help outage
 * drops the strip (`helpStripFrom`), never the Home feed. The read is `HelpBackendService`'s cached
 * snapshot, so it costs one table read per five minutes.
 */
async function readHelpLibrary(): Promise<HelpCentreLibrary | null> {
	try {
		const help = await HelpBackendService.snapshot();
		if (help.ok && help.data) return help.data.library;
		console.error("[explore] the help centre could not be read; Home has no editorial break", help);
	} catch (error) {
		console.error(
			"[explore] the help centre could not be read; Home has no editorial break",
			error,
		);
	}
	return null;
}

/**
 * The Home promo slots every visitor sees, in feed order. `help` is the editorial break
 * (`helpStripFrom`), if any. A viewer's own promoted cards go before these.
 */
function homePromos(help: EditorialPromo | null): PromoSlot[] {
	return [
		CTA_BUSINESS,
		CTA_FREELANCER,
		...(help ? [help] : []),
		CTA_FORK,
	];
}

/**
 * The cold-start simulation that may apply — development only, decided here rather than trusted from
 * the request: a switch a caller could assert into existence in production is not a gate.
 */
function effectiveDiscoverySim(sim: DiscoverySim | undefined): DiscoverySim {
	if (!sim || serverEnv().appEnv !== "development") return NO_DISCOVERY_SIM;
	return sim;
}

/**
 * The SHARED Home feed, from one catalogue load: the same for every viewer, so it is computed from the
 * anon-cached catalogue alone (and the help centre's cached library, for the editorial break). The
 * personal rails start empty; the viewer pass fills them, and adds that viewer's promoted cards beside
 * the sections, never into them.
 */
function homeFeedFrom(
	catalog: Catalog,
	sim: DiscoverySim,
	help: HelpCentreLibrary | null,
): HomeFeed {
	const services = ofType(catalog, "services") as ServiceItem[];
	const products = ofType(catalog, "products") as ProductItem[];
	const projects = ofType(catalog, "projects") as ProjectItem[];
	// The curated people rails show only sellers past Discovery Readiness's gate and threshold
	// (Decision #670); the order is untouched, and browse, search and the personal rails never filter.
	const onRail = (item: ProfileItem) => onCuratedPeopleRail(catalog, item);
	const freelancers = (ofType(catalog, "freelancers") as ProfileItem[]).filter(onRail);
	const teams = (ofType(catalog, "teams") as ProfileItem[]).filter(onRail);
	return {
		users: ofType(catalog, "users") as ProfileItem[],
		freelancers,
		teams,
		businesses: ofType(catalog, "businesses") as ProfileItem[],
		services,
		projects,
		products,
		articles: ofType(catalog, "articles") as ArticleItem[],
		promos: homePromos(helpStripFrom(help)),
		recommended: {
			services: rankRecommended(services, catalog.scoreById),
			products: rankRecommended(products, catalog.scoreById),
			projects: rankRecommended(projects, catalog.scoreById),
			people: rankRecommended([...freelancers, ...teams], catalog.scoreById),
		},
		personal: NO_PERSONAL_RAILS,
		trending: trendingRail(catalog, Date.now(), sim.activity === "quiet"),
		prompts: discoveryPrompts(catalog.items),
	};
}

/**
 * A search's whole ordered result list: the semantic order when there is similarity, else today's.
 * `deadline` is the date the client gave, which lowers whoever would likely miss it.
 */
function rankedResults(
	catalog: Catalog,
	params: ExploreParams,
	similarity?: SemanticSimilarity,
	money?: QueryMoney,
	deadline: DeadlineLens | null = null,
): ExploreItem[] {
	return similarity
		? semanticResults(
			catalog.items,
			params,
			catalog.scoreById,
			similarity,
			catalog.weights,
			undefined,
			money,
			deadline,
		)
		: getResults(catalog.items, params, catalog.scoreById, catalog.weights, money, deadline);
}

/**
 * Whether a search is a browse in the recommended order — no words typed, and no field order the
 * reader picked — the one search a signed-in viewer's context may re-rank (Decision #585). A typed
 * search keeps its query blend alone (Decision #339, ruling N4).
 */
function isRecommendedBrowse(params: ExploreParams): boolean {
	return !params.q.trim() && !isExplicitSort(params.sort);
}

/** A served order's ids back as the catalogue's items (one `loadedAt`, so every id resolves). */
function itemsOf(catalog: Catalog, ids: readonly string[]): ExploreItem[] {
	return ids.map((id) => catalog.byId.get(id)).filter((it): it is ExploreItem => it !== undefined);
}

/**
 * Compute a search page over its ordered `results`. The isolated feed pages over the REAL result set —
 * no padded pool. The promoted cards ride beside them, so `items` and `groups` are the same with or
 * without any.
 */
function searchPayload(
	catalog: Catalog,
	params: ExploreParams,
	results: ExploreItem[],
	offset: number,
	limit: number,
	promoted: SponsoredPromo[] = [],
): SearchPayload {
	const related = relatedSearches(catalog.items, params);
	if (params.category === "all") {
		return {
			count: results.length,
			isolated: false,
			items: [],
			poolTotal: 0,
			groups: groupResults(results),
			related,
			hasMore: false,
			promoted,
		};
	}
	return {
		count: results.length,
		isolated: true,
		items: results.slice(offset, offset + limit),
		poolTotal: results.length,
		groups: [],
		related,
		hasMore: offset + limit < results.length,
		promoted,
	};
}

// #endregion

export class ExploreBackendService {
	/**
	 * Run a discovery search. Returns the grouped merged sections (cross-category) or a single page of
	 * the isolated-category feed, plus the real count and related terms.
	 *
	 * `semantic` is the caller's `isEmbeddingsLive(req)` (Decision #179): when it holds and there is a
	 * query, the results are re-ranked and topped up with voyage-4 similarity; any Voyage or database
	 * failure falls back to the heuristic search for this request (logged once), and `ranking` says
	 * which one ran.
	 *
	 * `showPromoted` is the caller's statement that the viewer may see promoted cards — never a 13–17
	 * account (Decision #454), nor a crawler. A caller that does not say gets none, and nothing about
	 * promotions is read. They go on the first page only (`../promotions/promoted-cards.ts`).
	 *
	 * `client` keys the caller's query-embedding budget (`user:<id>` or `ip:<address>`, CAS S30): past
	 * it the search ranks heuristically with `reason: "client_budget"`.
	 *
	 * `context` is the caller's `isContextRankingLive(req)` (Decision #585): when it holds, the viewer
	 * is signed in and the search is a browse in the recommended order (no words, no field order), the
	 * results are re-ranked by the viewer's own context at `context_affinity`. A typed search never is.
	 *
	 * Pages 2 and later of an isolated feed are slices of the order page 1 was served in, for as long
	 * as the same catalogue load serves (CAS S24, `./similarity-cache.ts`): a page that would rank
	 * differently on its own can no longer duplicate or skip a result.
	 *
	 * `money` is the request's display currency and FX table (`ctx.state.currency`): the money facets
	 * (`price`, `budget`) carry figures in that currency, so each listing is projected into it before
	 * it is compared or price-ordered. Without it the comparison is currency-blind, as before.
	 *
	 * When the client says when they need the work (`?delivery=`, in days), nobody is left out: every
	 * service and seller carries a likely delivery date (`forecast`), and the ranked orders lower those
	 * who would miss the date, by more the later they would be (Decision #769, `./deadline.ts`).
	 */
	static async search(
		input: {
			params: ExploreParams;
			offset?: number;
			limit?: number;
			actor?: ReadActor;
			client?: string;
			semantic?: boolean;
			context?: boolean;
			showPromoted?: boolean;
			money?: QueryMoney;
		},
	): Promise<RankedResult<SearchPayload>> {
		const offset = Math.max(0, input.offset ?? 0);
		const limit = Math.min(FEED_MAX, Math.max(1, input.limit ?? FEED_PAGE));
		const showPromoted = input.showPromoted === true;
		const actor = input.actor ?? ANONYMOUS_READER;
		const { params } = input;
		const started = performance.now();
		try {
			const catalog = await loadCatalog();
			const contextual = input.context === true && canReadLive(actor) &&
				isRecommendedBrowse(params);
			const deadline = deadlineLens(params, catalog.deliveryById, catalog.weights, Date.now());
			const isolated = params.category !== "all";
			const orderKey = resultOrderKey({
				tenant: tenantOf(contextual ? actor : ANONYMOUS_READER),
				params,
				loadedAt: catalog.loadedAt,
				semantic: input.semantic === true,
				context: contextual,
				currency: input.money?.currency,
			});
			const served = isolated && offset > 0 ? resultOrderCache.get(orderKey) : undefined;
			if (served) {
				const results = withForecasts(itemsOf(catalog, served.ids), deadline);
				const payload = searchPayload(catalog, params, results, offset, limit);
				return ranked(ok(payload), served.ranking, served.reason);
			}
			const found = input.semantic && params.q.trim()
				? await querySimilarity(catalog, params, input.client)
				: null;
			const reason = found && "reason" in found ? found.reason : undefined;
			const semantic = found && "similarity" in found ? found : null;
			const ranking = semantic ? "semantic" : "heuristic";
			const affinity = catalog.weights.context_affinity;
			const context = contextual
				? await viewerContext(actor, nearestKindsFor(params.category), catalog)
				: NO_CONTEXT;
			// The date lowers a late result once: in the context blend when there is one, else in the ranking.
			const blends = context.size > 0 && affinity > 0;
			const order = rankedResults(
				catalog,
				params,
				semantic?.similarity,
				input.money,
				blends ? null : deadline,
			);
			const results = withForecasts(
				blends ? blendContext(order, context, affinity, deadline?.fit) : order,
				deadline,
			);
			if (isolated) {
				resultOrderCache.set(orderKey, {
					ids: results.map((it) => it.id),
					ranking,
					...(reason ? { reason } : {}),
				});
			}
			const promoted = showPromoted && offset === 0
				? await promotedForSearch({
					catalog,
					params,
					results,
					similarity: semantic?.similarity ?? null,
					actor,
					money: input.money,
				})
				: [];
			const payload = searchPayload(catalog, params, results, offset, limit, promoted);
			// A later page of the same feed is not a new search, so only the first page is logged.
			if (offset === 0) {
				const { category } = params;
				logDiscoveryQuery(actor, {
					params,
					resultCount: payload.count,
					candidatePool: category === "all"
						? catalog.items.length
						: catalog.items.filter((it) => it.type === category).length,
					durationMs: performance.now() - started,
					queryEmbedding: semantic?.vector,
				}).catch((error) => console.error("[explore] search.fn_log_query failed", error));
			}
			return ranked(ok(payload), ranking, reason);
		} catch (error) {
			return ranked(unavailable(error), "heuristic");
		}
	}

	/**
	 * The composed Home discovery feed (State A first paint), in two passes.
	 *
	 * The SHARED pass — sections, promos, the Recommended lists and Trending — comes from the
	 * anon-cached catalogue and is identical for every visitor. For a signed-in viewer, a
	 * VIEWER-SCOPED pass then reads their own views, saves and affinity under their token
	 * (`./viewer-signals.ts`) and composes "Because you viewed" / "Picked for you" and "Saved". A guest
	 * gets the shared feed with empty personal rails.
	 *
	 * With `context` (the caller's `isContextRankingLive(req)`, Decision #585), that pass also reads
	 * the viewer's own context (`./context-ranking.ts`): it re-ranks the personal rails and, at
	 * `context_affinity`, the sections and Recommended lists. The promo slots are never moved by it,
	 * and a viewer below the minimum of interest events keeps the shared order.
	 *
	 * A failed viewer pass is logged and the shared feed is served: personalisation is never worth
	 * taking discovery down for — and likewise an unreadable help centre only drops the editorial
	 * break. `sim` is the Dev Context Switcher's cold-start simulation, honoured in development only.
	 * `showPromoted` is as for {@link ExploreBackendService.search}: no promoted card unless the caller
	 * says the viewer may see one. Home's follow what the viewer has looked at, so a guest never has one.
	 */
	static async home(
		input: { actor: ReadActor; sim?: DiscoverySim; showPromoted?: boolean; context?: boolean },
	): Promise<ServiceResult<HomeFeed>> {
		const sim = effectiveDiscoverySim(input.sim);
		const help = readHelpLibrary();
		let catalog: Catalog;
		try {
			catalog = await loadCatalog();
		} catch (error) {
			return unavailable(error);
		}
		const feed = homeFeedFrom(catalog, sim, await help);
		if (!canReadLive(input.actor)) return ok(feed);
		try {
			const [signals, context, promoted] = await Promise.all([
				readViewerSignals(input.actor, catalog, sim.viewer, Date.now()),
				// #region Context-aware personalisation (Decision #585: the viewer's context re-ranks)
				input.context === true
					? viewerContext(input.actor, HOME_CONTEXT_KINDS, catalog)
					: Promise.resolve<ViewerContext>(NO_CONTEXT),
				// #endregion
				input.showPromoted === true
					? promotedForHome({
						catalog,
						actor: input.actor,
						context: () => viewerContext(input.actor, HOME_CONTEXT_KINDS, catalog),
					})
					: Promise.resolve<SponsoredPromo[]>([]),
			]);
			const { weights } = catalog;
			return ok({
				...personaliseHome(feed, context, weights.context_affinity),
				promos: [...promoted, ...feed.promos],
				personal: personalRails(catalog, signals, weights, context),
			});
		} catch (error) {
			console.error("[explore] the viewer pass failed; serving the shared Home feed", error);
			return ok(feed);
		}
	}

	/**
	 * Open briefs that match a signed-in seller's skills and recent topics, best first, each with an
	 * escrow budget: the signed-in Home's "Matched open briefs" (Decision #676). The candidates and
	 * order are the ones Explore's "Picked for you" shows a seller ({@link matchedBriefs}), read from
	 * the anon-cached catalogue and the viewer's own signals under their token. A guest, a failed read
	 * or a viewer with no topic gets an empty list: the section is a fallback, never worth an error.
	 */
	static async matchedBriefs(
		input: { actor: ReadActor; limit: number },
	): Promise<ServiceResult<{ items: Extract<ExploreItem, { type: "projects" }>[] }>> {
		if (!canReadLive(input.actor)) return ok({ items: [] });
		try {
			const catalog = await loadCatalog();
			const signals = await readViewerSignals(
				input.actor,
				catalog,
				NO_DISCOVERY_SIM.viewer,
				Date.now(),
			);
			const items = matchedBriefs(catalog, signals, catalog.weights, NO_CONTEXT, input.limit)
				.filter((it): it is Extract<ExploreItem, { type: "projects" }> => it.type === "projects");
			return ok({ items });
		} catch (error) {
			console.error("[explore] matched briefs could not be read", error);
			return ok({ items: [] });
		}
	}

	/**
	 * Record that a signed-in viewer opened a discovery item — their "Because you viewed" anchor, a
	 * lean of their affinity toward its topics, and one vote toward Trending (`search.record_view`,
	 * under their own token). The id is resolved against the PUBLISHED catalogue first, so a stale or
	 * invented id records nothing. Opening your own listing or profile is not a view of interest and is
	 * not recorded (`recorded: false`), so nobody can nudge their own work toward Trending.
	 */
	static async recordView(
		input: { id: string; actor: ReadActor },
	): Promise<ServiceResult<{ recorded: boolean }>> {
		const actor = input.actor;
		if (!canReadLive(actor)) return fail(401, { message: "Sign in to keep a viewing history." });
		let catalog: Catalog;
		try {
			catalog = await loadCatalog();
		} catch (error) {
			return unavailable(error);
		}
		const item = catalog.byId.get(input.id);
		const entity = catalog.entityById.get(input.id);
		if (!item || !entity) return fail(404, { message: `No item found for id "${input.id}".` });
		if (ownHandlesOf(actor, catalog).has(item.owner.handle)) return ok({ recorded: false });

		const { error } = await getUserClient(actor.accessToken).schema("search").rpc("record_view", {
			p_entity_type: entity.kind,
			p_entity_id: entity.id,
			p_topics: topicsOf(item),
		});
		if (!error) return ok({ recorded: true });
		if (error.code === "42501") return fail(401, { message: "Sign in to keep a viewing history." });
		if (error.code === "23503") {
			return fail(409, { message: "Finish setting up your account to keep a viewing history." });
		}
		return unavailable(error);
	}

	/** Look up a single item by id — backs the detail drawer + SEO/title resolution. */
	static async item(id: string): Promise<ServiceResult<{ item: ExploreItem }>> {
		try {
			const item = (await loadCatalog()).byId.get(id);
			return item ? ok({ item }) : fail(404, { message: `No item found for id "${id}".` });
		} catch (error) {
			return unavailable(error);
		}
	}

	/**
	 * Resolve a BATCH of ids in one pass — the "Continue where you left off" rail hands over the dozen
	 * or so references it has stored. Results come back **in the order the ids were given** (the
	 * reader's own recency), and an id that resolves to nothing is **omitted**: a stored reference goes
	 * stale the moment its listing is unpublished, and one dead entry must not cost the other eleven.
	 */
	static async items(ids: string[]): Promise<ServiceResult<ExploreItem[]>> {
		try {
			const catalog = await loadCatalog();
			return ok(ids.map((id) => catalog.byId.get(id)).filter((it): it is ExploreItem => !!it));
		} catch (error) {
			return unavailable(error);
		}
	}

	/**
	 * Everything one owner has PUBLISHED, as the SAME cards `/explore` renders — the profile's
	 * Services, Products, Posts and open-briefs sections read this, so a card on a profile is
	 * byte-identical to the card that links to it from discovery. `owner` is the `@handle` (or bare
	 * handle); a team or business handle returns what that entity published.
	 *
	 * `projects.open` is the owner's public briefs still hiring. There is deliberately no "past"
	 * list here: the discovery load reads as `anon`, and RLS admits only ACTIVE public projects to
	 * `anon` — a completed engagement's visibility is governed by its portfolio display rights, which
	 * the profile's own definer read enforces.
	 */
	static async listingsByOwner(owner: string): Promise<
		ServiceResult<{
			services: ServiceItem[];
			products: ProductItem[];
			articles: ArticleItem[];
			projects: { open: ProjectItem[] };
		}>
	> {
		const handle = owner.startsWith("@") ? owner : `@${owner}`;
		try {
			const catalog = await loadCatalog();
			const mine = catalog.items.filter((it) => it.owner.handle === handle);
			return ok({
				services: mine.filter((it): it is ServiceItem => it.type === "services"),
				products: mine.filter((it): it is ProductItem => it.type === "products"),
				articles: mine.filter((it): it is ArticleItem => it.type === "articles"),
				projects: { open: mine.filter((it): it is ProjectItem => it.type === "projects") },
			});
		} catch (error) {
			return unavailable(error);
		}
	}

	/**
	 * The composed Entity View page (`/view/[id]`): the item plus its gallery, resolved pricing/trust
	 * facts, deliverables, cross-sell rails, reviews and its type-specific extension.
	 *
	 * With `semantic` (the caller's `isEmbeddingsLive(req)`), the "Similar" rail comes from the item's
	 * stored voyage-4 vector instead of the heuristic, which stays the answer when the item has no
	 * vector or the read fails; `ranking` says which one ran.
	 */
	static async viewPage(
		id: string,
		options: { semantic?: boolean } = {},
	): Promise<RankedResult<EntityView>> {
		try {
			const catalog = await loadCatalog();
			const item = catalog.byId.get(id);
			if (
				!item || item.type === "users" || item.type === "freelancers" ||
				item.type === "teams" || item.type === "businesses"
			) {
				return ranked(fail(404, { message: `No item found for id "${id}".` }), "heuristic");
			}
			const [view, similar] = await Promise.all([
				buildLiveViewPage(catalog, item),
				options.semantic ? semanticSimilarTo(catalog, item) : Promise.resolve(null),
			]);
			return similar ? ranked(ok({ ...view, similar }), "semantic") : ranked(ok(view), "heuristic");
		} catch (error) {
			return ranked(unavailable(error), "heuristic");
		}
	}

	/**
	 * The owner's PREVIEW of their own brief (`/projects/[slug]/preview`) — the same composed
	 * {@link EntityView} a freelancer's `/view/[id]?type=projects` renders, built from the project's rows
	 * as they are NOW, drafts included.
	 *
	 * The catalogue holds only published, public briefs and lags an edit by up to one TTL, so the rows
	 * are read fresh with the owner's token (`readProjectPreview`) and mapped by the catalogue's own
	 * `assemble`; the page then composes through the same `composeViewPage` as the public one. One
	 * mapping and one composer is what lets the preview promise to be the page.
	 *
	 * The cross-sell rails and the reviews are left EMPTY rather than computed: the preview excludes
	 * them (an owner evaluating their own brief is not the audience for a recommendation of someone
	 * else's, and their own client reviews are not what they are checking), and a payload that carried
	 * them would be one forgotten conditional away from rendering them.
	 *
	 * Ownership is the ROUTE's guard (`viewerIsClient`), and RLS is the backstop: a token that cannot
	 * read the project gets a 404 here, never another client's draft.
	 */
	static async projectPreviewPage(
		slug: string,
		actor: ReadActor,
	): Promise<ServiceResult<EntityView>> {
		if (!canReadLive(actor)) return fail(401, { message: "Sign in to preview this project." });
		try {
			const catalog = await loadCatalog();
			const withProject = await readProjectPreview(actor.accessToken, slug, catalog);
			const item = withProject?.byId.get(slug);
			if (!withProject || !item || item.type !== "projects") {
				return fail(404, { message: `No project found for "${slug}".` });
			}
			return ok({
				...composeViewPage(withProject, item, NO_REVIEWS),
				moreByOwner: [],
				similar: [],
			});
		} catch (error) {
			return unavailable(error);
		}
	}

	/**
	 * Recent, highly rated reviews to quote on the landing page — one per author, so a single
	 * enthusiastic reviewer cannot fill the marquee. The voice follows the review's TARGET: a review of
	 * a seller or a listing is a client speaking; a review of a client or a business is a seller
	 * speaking. An author outside the public directory is skipped rather than quoted anonymously.
	 */
	static async testimonials(limit = 8): Promise<ServiceResult<Testimonial[]>> {
		try {
			const catalog = await loadCatalog();
			const { data, error } = await getAnonClient()
				.schema("reviews")
				.from("entity_reviews")
				.select("id, reviewer_user_id, target_entity_type, rating, title, comment, created_at")
				.gte("rating", 4.5)
				.order("created_at", { ascending: false })
				.limit(60);
			if (error) throw new Error(`reading reviews failed — ${error.message}`);
			const seen = new Set<string>();
			const out: Testimonial[] = [];
			for (
				const r of (data ?? []) as Array<{
					id: string;
					reviewer_user_id: string;
					target_entity_type: string;
					rating: number | string;
					title: string | null;
					comment: string;
				}>
			) {
				if (out.length >= limit) break;
				if (seen.has(r.reviewer_user_id)) continue;
				const author = catalog.profileById.get(r.reviewer_user_id);
				if (!author) continue;
				seen.add(r.reviewer_user_id);
				out.push({
					id: r.id,
					quote: r.comment,
					title: r.title ?? "",
					rating: Number(r.rating),
					voice: r.target_entity_type === "user" || r.target_entity_type === "business"
						? "freelancer"
						: "client",
					author: {
						handle: `@${author.handle}`,
						name: author.name,
						avatar: publicObjectUrl(author.avatar_bucket, author.avatar_path) ?? "",
						kind: author.entity_type,
						verified: author.verified,
						verificationStamp: stampOf(author.verification_stamp),
					},
					role: author.headline ?? "",
				});
			}
			return ok(out);
		} catch (error) {
			return unavailable(error);
		}
	}

	/** The platform's running totals for the landing hero (`search.platform_stats`). */
	static async stats(): Promise<ServiceResult<PlatformStats>> {
		try {
			const { data, error } = await getAnonClient()
				.schema("search")
				.from("platform_stats")
				.select("helpers, stages_delivered, projects_live, paid_out_minor, paid_out_currency")
				.single();
			if (error) throw new Error(`reading search.platform_stats failed — ${error.message}`);
			const row = data as {
				helpers: number;
				stages_delivered: number;
				projects_live: number;
				paid_out_minor: number | string;
				paid_out_currency: string;
			};
			return ok({
				helpers: row.helpers,
				stagesDelivered: row.stages_delivered,
				projectsLive: row.projects_live,
				paidOutMinor: Number(row.paid_out_minor),
				paidOutCurrency: row.paid_out_currency,
			});
		} catch (error) {
			return unavailable(error);
		}
	}

	/**
	 * Search-as-you-type for the three discovery bars: top hits per listing type, matched skills and
	 * categories, and matched `@handle`s for a typed prefix — or the trending terms when `q` is empty,
	 * led by the topics of the catalogue's trending items so the dropdown agrees with Home's rail.
	 * Reads the same TTL-cached catalogue as {@link search}, so a keystroke never reaches Postgres.
	 */
	static async suggest(query: SuggestQuery): Promise<ServiceResult<Suggestions>> {
		try {
			const catalog = await loadCatalog();
			return ok(suggestFrom(catalog.items, query, Date.now(), catalog.trending));
		} catch (error) {
			return unavailable(error);
		}
	}

	/** Related search terms for a query/scope — the results-header "Related" row. */
	static async related(params: ExploreParams): Promise<ServiceResult<{ related: string[] }>> {
		try {
			return ok({ related: relatedSearches((await loadCatalog()).items, params) });
		} catch (error) {
			return unavailable(error);
		}
	}
}
