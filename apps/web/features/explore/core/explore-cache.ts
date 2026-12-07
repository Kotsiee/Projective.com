import { serializeExploreParams } from "./explore-state.ts";
import type { ExploreParams } from "../types/explore-types.ts";

/**
 * explore-cache — the keys of `/explore`'s slice of the client query cache (`query-cache.ts`). One
 * entry per search holds the FIRST page `GET /api/explore/search` answered for it (`SearchPayload`:
 * grouped sections, or the isolated feed's first page with its facets), so a refinement the reader
 * has already seen in this tab (Back, Forward, a facet set re-picked, the drawer's scope step) paints
 * at once and re-reads behind it. Pages appended by the infinite feed are never written: an entry is
 * always exactly what a fresh first read would answer.
 *
 * The user and the acting context are the cache's own scope; a key carries only what the request
 * itself depends on — the normalised query AND the viewer's display currency, which the server reads
 * the money facets and the price order in. A search keyed without the currency would paint one
 * currency's order after a switch to another.
 */

// #region Keys
/** Every `/explore` entry starts with this; a write that changes what search answers drops by it. */
export const EXPLORE_CACHE_PREFIX = "explore:";

/**
 * How long a search entry is painted without a background re-read. Longer than the cache default: a
 * re-read is a full ranked search, and one with a query spends the caller's query-embedding budget.
 */
export const EXPLORE_SEARCH_TTL_MS = 60_000;

/**
 * The query string a search is cached under: {@link serializeExploreParams}' canonical form with the
 * facet KEYS in a stable order, so the same selection reached in a different click order is one
 * entry. Each facet's VALUES keep their order — a range is `[low, high]`, and order is its meaning.
 */
export function canonicalSearchQuery(params: ExploreParams): string {
	const filters: Record<string, string[]> = {};
	for (const key of Object.keys(params.filters).sort()) filters[key] = params.filters[key];
	const path = serializeExploreParams({ ...params, filters });
	const at = path.indexOf("?");
	return at === -1 ? "" : path.slice(at + 1);
}

/** The entry key for the first page of `params`' search, read in the display `currency`. */
export function exploreSearchKey(params: ExploreParams, currency: string): string {
	const code = currency.trim().toUpperCase();
	return `${EXPLORE_CACHE_PREFIX}search:${code}:${canonicalSearchQuery(params)}`;
}
// #endregion
