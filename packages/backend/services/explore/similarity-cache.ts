import {
	type DiscoveryRanking,
	type DiscoveryRankingReason,
	EMBEDDING_DIMENSIONS,
	EMBEDDING_MODEL,
	type ExploreParams,
	type NearestEntityRow,
} from "@projective/types/explore";
import { ArcCache, cacheKey, type CacheTenant } from "../../core/cache.ts";
import { embeddingHashOf } from "../../core/embedding-text.ts";
import { cachedGlobal } from "../../core/kv.ts";
import type { StoreKey } from "../../core/shared-store.ts";
import { normaliseQuery } from "../search/EmbeddingBackendService.ts";
import { nearestTo } from "../search/embedding-index.ts";
import { catalogVersionTag } from "./live-catalog.ts";
import type { SemanticSimilarity } from "./semantic.ts";

/**
 * similarity-cache — the short-lived memory of a discovery search (Decision #179): its resolved
 * `search.fn_nearest` neighbours, so "load more" on the same query does not repeat the database
 * round-trip, and the order a search was served in, so its later pages are slices of that one order.
 *
 * **Neighbours, in two tiers.** The query VECTOR is already cached for hours by
 * `EmbeddingBackendService`; this caches what the vector found. The front tier is this isolate's LRU:
 * the item-id → similarity map plus the vector itself, for {@link SIMILARITY_CACHE_TTL_MS}, keyed by
 * the normalised query and the category ({@link similarityCacheKey}). Behind it, the shared tier
 * (SA:3028; Decision #585) holds the `fn_nearest` rows themselves — entity ids and scores, never a
 * vector — through `cachedGlobal` in the shared tier for {@link NEAREST_SHARED_TTL_MS}, under
 * {@link nearestSharedKey}, so every isolate shares one `fn_nearest` call per query. The catalogue's
 * version is part of that key, so a published change re-keys it; with no store the TTL governs. Only a
 * non-empty successful lookup is stored in either tier; a miss, an empty neighbourhood or a failure
 * is never remembered.
 *
 * Neither tier is cleared by `invalidateCatalog`, and neither needs to be: every row is re-resolved
 * against the CURRENT anon catalogue, `semanticResults` takes its candidates from that corpus, and a
 * neighbour is admitted only when the corpus still holds its id. A stale entry can therefore cost
 * relevance, never visibility: for at most one TTL it can omit a listing embedded since, carry a
 * pre-edit score, or let a withdrawn item's score raise the extras floor (fewer extras, never a wrong
 * one) — the same order of staleness the catalogue's own TTL already accepts. A viewer's own context
 * (`./context-ranking.ts`) is never stored here.
 *
 * **Result order** (CAS S24). An isolated feed pages with an offset, and a page re-ranked on its own
 * can disagree with the page before it: a semantic page 1 followed by a heuristic page 2 (an expired
 * neighbourhood and a Voyage outage) duplicates some results and skips others. So a computed search
 * stores its ordered item ids under the request and the catalogue's `loadedAt`
 * ({@link resultOrderKey}), and pages 2 and later read that list instead of re-ranking. A catalogue
 * reload changes `loadedAt`, and the next page is then ranked afresh over the new catalogue.
 */

// #region Constants
/** The most searches remembered at once; the least recently used past this are evicted. */
export const SIMILARITY_CACHE_MAX_ENTRIES = 256;
/** How long one search's neighbours are reused: long enough to page through, short enough to track edits. */
export const SIMILARITY_CACHE_TTL_MS = 60_000;
/** How long the shared tier keeps one search's neighbour rows (SA:3028). */
export const NEAREST_SHARED_TTL_MS = 15 * 60_000;
/** The most result orders one isolate holds at once. */
export const RESULT_ORDER_MAX_ENTRIES = 256;
/** How long a result order is kept: two catalogue lifetimes, past which its `loadedAt` is long gone. */
export const RESULT_ORDER_TTL_MS = 10 * 60_000;
// #endregion

// #region Cache
/** One search's resolved neighbours and the query vector that found them. */
export interface CachedSimilarity {
	similarity: SemanticSimilarity;
	vector: number[];
}

/**
 * A bounded LRU cache with a time-to-live, for resolved query similarity. `get` refreshes recency; an
 * expired entry is a miss and is dropped. The vector is copied in and out, so a caller can never
 * mutate a cached one.
 */
export class SimilarityCache {
	#entries = new Map<string, { value: CachedSimilarity; expires: number }>();
	#maxEntries: number;
	#ttlMs: number;
	#now: () => number;

	constructor(maxEntries: number, ttlMs: number, now: () => number = Date.now) {
		this.#maxEntries = maxEntries;
		this.#ttlMs = ttlMs;
		this.#now = now;
	}

	/** The cached neighbours for `key`, or `undefined` when absent or expired. */
	get(key: string): CachedSimilarity | undefined {
		const entry = this.#entries.get(key);
		if (!entry) return undefined;
		this.#entries.delete(key);
		if (entry.expires <= this.#now()) return undefined;
		this.#entries.set(key, entry);
		return { similarity: entry.value.similarity, vector: [...entry.value.vector] };
	}

	/**
	 * Store `value` under `key`, evicting the least recently used entries past the bound. An empty
	 * similarity map is ignored: only a lookup that found something is worth reusing.
	 */
	set(key: string, value: CachedSimilarity): void {
		if (value.similarity.size === 0) return;
		this.#entries.delete(key);
		this.#entries.set(key, {
			value: { similarity: new Map(value.similarity), vector: [...value.vector] },
			expires: this.#now() + this.#ttlMs,
		});
		while (this.#entries.size > this.#maxEntries) {
			const oldest = this.#entries.keys().next().value;
			if (oldest === undefined) break;
			this.#entries.delete(oldest);
		}
	}

	/** How many entries are held, expired ones included until they are next read. */
	get size(): number {
		return this.#entries.size;
	}

	/** Drop everything. */
	clear(): void {
		this.#entries.clear();
	}
}

/** The cache key for a search's neighbours: the normalised query and the category it is scoped to. */
export function similarityCacheKey(params: Pick<ExploreParams, "q" | "category">): string {
	return `${normaliseQuery(params.q)}|${params.category}`;
}
// #endregion

// #region Shared tier
/**
 * The shared-tier key for a search's neighbour rows:
 * `["cache","nearest",model,dims,catalogueVersion,category,sha256(normalised query)]`. The model and
 * the width start a fresh namespace on a model change, the catalogue version re-keys it on a published
 * change, and the query appears only as its SHA-256 digest, never as raw search text (EPI §3.5 rule 7).
 */
export async function nearestSharedKey(
	params: Pick<ExploreParams, "q" | "category">,
	catalogueVersion: string,
): Promise<StoreKey> {
	return [
		"cache",
		"nearest",
		EMBEDDING_MODEL,
		EMBEDDING_DIMENSIONS,
		catalogueVersion,
		params.category,
		await embeddingHashOf(normaliseQuery(params.q)),
	];
}

/** The rejection that keeps an empty neighbourhood out of the shared tier. */
class EmptyNeighbourhood extends Error {}

/**
 * A search's `fn_nearest` rows through the shared tier: the store, else `lookup` once per key however many
 * callers wait, and stored for {@link NEAREST_SHARED_TTL_MS} — unless `lookup` found nothing, which is
 * answered and never stored. Each stored row keeps only its kind, id and score. A failure of `lookup`
 * rejects, and is not stored either.
 */
export async function sharedNeighbours(
	params: Pick<ExploreParams, "q" | "category">,
	lookup: () => Promise<NearestEntityRow[]>,
): Promise<NearestEntityRow[]> {
	const key = await nearestSharedKey(params, await deps.catalogueVersion());
	try {
		return await deps.shared(key, NEAREST_SHARED_TTL_MS, async () => {
			const rows = await lookup();
			if (rows.length === 0) throw new EmptyNeighbourhood();
			return rows.map(({ entity_type, entity_id, score }) => ({ entity_type, entity_id, score }));
		});
	} catch (error) {
		if (error instanceof EmptyNeighbourhood) return [];
		throw error;
	}
}
// #endregion

// #region Result order
/** One search's served order: its item ids, and how they were ranked. */
export interface CachedOrder {
	ids: readonly string[];
	ranking: DiscoveryRanking;
	reason?: DiscoveryRankingReason;
}

/**
 * The key of a search's served order: the tenant (the anonymous one unless the viewer's own context
 * shaped the order), the request's params, the catalogue's `loadedAt`, and the two switches that
 * decide how it may rank.
 */
export function resultOrderKey(input: {
	tenant: CacheTenant;
	params: ExploreParams;
	loadedAt: number;
	semantic: boolean;
	context: boolean;
	/** The display currency the money facets and the price order were read in. */
	currency?: string;
}): string {
	return cacheKey(input.tenant, "explore.order", {
		params: input.params,
		loadedAt: input.loadedAt,
		semantic: input.semantic,
		context: input.context,
		currency: input.currency ?? null,
	});
}
// #endregion

// #region Shared instance & test seam
/** A read through a shared, cross-isolate tier: `cachedGlobal`'s shape. */
export type SharedRead = <T>(
	key: StoreKey,
	ttlMs: number,
	fetch: () => Promise<T>,
) => Promise<T>;

/** What a similarity lookup reaches outside the process — swapped wholesale by tests. */
export interface SimilarityDeps {
	nearestTo: typeof nearestTo;
	now: () => number;
	/** The shared tier: `cachedGlobal` (memory → the shared store → fetch). */
	shared: SharedRead;
	/** The catalogue's version as a key part (`catalogVersionTag`). */
	catalogueVersion: () => Promise<string>;
}

const DEFAULT_DEPS: SimilarityDeps = {
	nearestTo,
	now: () => Date.now(),
	shared: cachedGlobal,
	catalogueVersion: catalogVersionTag,
};

/** No shared tier: what stubbed dependencies run with unless a test passes one. */
const NO_SHARED_TIER: Pick<SimilarityDeps, "shared" | "catalogueVersion"> = {
	shared: (_key, _ttl, fetch) => fetch(),
	catalogueVersion: () => Promise.resolve("v0"),
};

let deps: SimilarityDeps = DEFAULT_DEPS;

/** The isolate's similarity cache, on the seam's clock. */
export const similarityCache = new SimilarityCache(
	SIMILARITY_CACHE_MAX_ENTRIES,
	SIMILARITY_CACHE_TTL_MS,
	() => deps.now(),
);

/** The isolate's result orders ({@link resultOrderKey}), on the seam's clock. */
export const resultOrderCache = new ArcCache<CachedOrder>({
	maxEntries: RESULT_ORDER_MAX_ENTRIES,
	ttlMs: RESULT_ORDER_TTL_MS,
	now: () => deps.now(),
});

/** The current dependencies — the real `search.fn_nearest` and wall clock unless a test swapped them. */
export function similarityDeps(): SimilarityDeps {
	return deps;
}

/**
 * Replace the lookup's dependencies — for unit tests only. `null` restores the real ones. Stubbed
 * dependencies run with no shared tier unless `next` passes one (as `setEmbeddingDepsForTesting` runs
 * with no query store), so one test's neighbours never reach another. Either way both per-isolate
 * caches are emptied, so no test sees another's entries.
 */
export function setSimilarityDepsForTesting(next: Partial<SimilarityDeps> | null): void {
	deps = next ? { ...DEFAULT_DEPS, ...NO_SHARED_TIER, ...next } : DEFAULT_DEPS;
	similarityCache.clear();
	resultOrderCache.clear();
}
// #endregion
