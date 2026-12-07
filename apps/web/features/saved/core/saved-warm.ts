import type { SavedPage } from "@projective/types/org";
import { prefetchQuery } from "@web/utils/query-cache.ts";
import { SavedService } from "./SavedService.ts";
import { SAVED_CACHE_TTL_MS, type SavedCacheFilter, savedCacheKey } from "./saved-cache.ts";
import { parseCollection, parseTab } from "./saved-model.ts";

/**
 * saved-warm — the `/saved` data warmer the shell rail's link-intent prefetch loads on demand
 * (`link-prefetch.ts`). Kept apart from `saved-cache.ts` so `SavedService` can import the keys
 * without importing itself.
 */

/** Read a filter's first page; throws on a refusal so a failure is never cached. */
export async function fetchSavedFirstPage(filter: SavedCacheFilter): Promise<SavedPage> {
	const res = await SavedService.list({ ...filter, cursor: null });
	if (!res.ok) throw new Error(res.message);
	return res.data;
}

/**
 * Warm the entry a `/saved…` link will read. The filter is decoded exactly as the route decodes it,
 * so the warmed key is the key the page reads first.
 */
export function warmSaved(url: URL): Promise<void> {
	const filter: SavedCacheFilter = {
		tab: parseTab(url.searchParams.get("tab")),
		collection: parseCollection(url.searchParams.get("collection")),
	};
	const key = savedCacheKey(filter);
	if (!key) return Promise.resolve();
	return prefetchQuery(key, () => fetchSavedFirstPage(filter), SAVED_CACHE_TTL_MS);
}
