import type { DiscoveryEntityKind, NearestEntityRow } from "@projective/types/explore";
import { ArcCache, cacheKey } from "../../core/cache.ts";
import { canReadLive, type ReadActor, tenantOf } from "../read-actor.ts";
import { nearestForViewer } from "../search/embedding-index.ts";
import { type Catalog, entityKey } from "./live-catalog.ts";
import { NO_CONTEXT, type ViewerContext } from "./personalise.ts";
import { similarityFrom } from "./semantic.ts";

/**
 * context-ranking — a signed-in viewer's own context, as discovery reads it (Decision #585).
 *
 * `search.fn_nearest_for_viewer` runs under the viewer's token. It averages the stored vectors of the
 * public items they clicked, saved, viewed, hired, applied to and messaged about in the last 90 days,
 * each weighted by its event weight and a 14-day half-life, and answers the nearest public items as
 * ids and scores. The vector is never returned or stored. Below {@link CONTEXT_MIN_EVENTS} events in
 * that window it answers nothing, so a viewer with almost no history keeps the shared order.
 *
 * The answer is VIEWER-SCOPED, so it is cached in memory only, per tenant, for
 * {@link CONTEXT_CACHE_TTL_MS} (an `ArcCache`, root CLAUDE.md §2; ADC Q11), and never reaches the shared store.
 * The rows are resolved against the catalogue on every read, so a cached answer can cost relevance,
 * never visibility: an item no longer published resolves to nothing. A failed read is logged and
 * ranks with no context: personalisation is never worth taking discovery down for.
 */

// #region Constants
/** The fewest interest events in {@link CONTEXT_WINDOW_DAYS} days from which a viewer has a context. */
export const CONTEXT_MIN_EVENTS = 5;

/** How far back a viewer's interest events count. */
export const CONTEXT_WINDOW_DAYS = 90;

/** The half-life of one interest event's pull on the context: the topic-affinity decay. */
export const CONTEXT_HALF_LIFE_DAYS = 14;

/** How many neighbours one viewer's context is asked for — the definer's own clamp. */
export const CONTEXT_POOL = 200;

/** How long one viewer's context is reused. */
export const CONTEXT_CACHE_TTL_MS = 5 * 60_000;

/** The most viewers' contexts one isolate holds at once. */
export const CONTEXT_CACHE_MAX_ENTRIES = 512;

/** The kinds the Home feed re-ranks: what its sections and personal rails show. */
export const HOME_CONTEXT_KINDS: readonly DiscoveryEntityKind[] = Object.freeze([
	"service_blueprint",
	"product",
	"project",
	"freelancer",
	"team",
	"article",
]);
// #endregion

// #region Lookup
/** What a context lookup reaches outside the process — swapped wholesale by tests. */
export interface ContextDeps {
	nearestForViewer: typeof nearestForViewer;
	now: () => number;
}

const DEFAULT_DEPS: ContextDeps = { nearestForViewer, now: () => Date.now() };

let deps: ContextDeps = DEFAULT_DEPS;

/** Each viewer's resolved neighbour rows, keyed by tenant and the kinds asked for. */
const contextCache = new ArcCache<NearestEntityRow[]>({
	maxEntries: CONTEXT_CACHE_MAX_ENTRIES,
	ttlMs: CONTEXT_CACHE_TTL_MS,
	now: () => deps.now(),
});

let reportedFailure = false;

/**
 * The viewer's context over `kinds` (`null` = every kind), resolved to live catalogue items: item id →
 * cosine similarity, best first. {@link NO_CONTEXT} for a guest, for a viewer without enough history,
 * and on any failure (logged once per isolate). Concurrent reads for one viewer share one call.
 */
export async function viewerContext(
	actor: ReadActor,
	kinds: readonly DiscoveryEntityKind[] | null,
	catalog: Pick<Catalog, "itemIdByEntity">,
): Promise<ViewerContext> {
	if (!canReadLive(actor)) return NO_CONTEXT;
	const key = cacheKey(tenantOf(actor), "explore.context", { kinds: kinds ? [...kinds] : null });
	try {
		const rows = await contextCache.through(
			key,
			() => deps.nearestForViewer(actor.accessToken, kinds, [], CONTEXT_POOL),
		);
		if (rows.length === 0) return NO_CONTEXT;
		return similarityFrom(
			rows,
			(kind, id) => catalog.itemIdByEntity.get(entityKey(kind, id)),
		);
	} catch (error) {
		if (!reportedFailure) {
			reportedFailure = true;
			const reason = error instanceof Error ? error.message : String(error);
			console.warn(`[explore] context ranking is unavailable; ranking without it — ${reason}`);
		}
		return NO_CONTEXT;
	}
}
// #endregion

// #region Test seam
/**
 * Replace the lookup's dependencies — for unit tests only. `null` restores the real ones. Either way
 * the cache is emptied and the once-per-isolate warning re-armed.
 */
export function setContextDepsForTesting(next: Partial<ContextDeps> | null): void {
	deps = next ? { ...DEFAULT_DEPS, ...next } : DEFAULT_DEPS;
	contextCache.clear();
	reportedFailure = false;
}
// #endregion
