import { invalidateCache, readCache, writeCache } from "@web/utils/query-cache.ts";
import type { CataloguePage, ConsoleUrlState } from "../types/catalogue-types.ts";
import { listQueryKey } from "./console-store.ts";

/**
 * console-cache — the console's listings reads in the tab's stale-while-revalidate cache
 * (`@web/utils/query-cache.ts`). A first page the reader has already seen in this tab — an earlier
 * filter, sort or search they return to — paints at once and is read again behind itself; a page
 * never seen draws the console's skeleton. Every key starts {@link CATALOGUE_CACHE_PREFIX}, so one
 * catalogue write drops them all ({@link invalidateCatalogueCache}, called by the transport's write
 * choke point). Only first pages are cached: a next page belongs to the reader's scroll, not to a
 * question a later read would ask again.
 */

// #region Keys
/** Every catalogue cache key starts with this. */
export const CATALOGUE_CACHE_PREFIX = "catalogue:";

/** How long a cached first page counts as fresh (it is read again behind itself after this). */
export const CATALOGUE_CACHE_TTL_MS = 30_000;

/**
 * The cache key of the first page a console state asks for: the team the console speaks for
 * (Decision #312) and every input the listings read takes (`listQueryKey`: type, statuses, models,
 * categories, search, sort, direction, period, quick filters, page size).
 */
export function consoleListKey(state: ConsoleUrlState): string {
	return `${CATALOGUE_CACHE_PREFIX}list:${state.team ?? ""}:${listQueryKey(state)}`;
}
// #endregion

// #region Reads and writes
/** The first page this tab holds for a console state, fresh or stale, or `null`. */
export function cachedListings(
	state: ConsoleUrlState,
): { page: CataloguePage; stale: boolean } | null {
	const hit = readCache<CataloguePage>(consoleListKey(state));
	return hit ? { page: hit.data, stale: hit.stale } : null;
}

/** File a first page the server answered for a console state. Never called with a failure. */
export function rememberListings(state: ConsoleUrlState, page: CataloguePage): void {
	writeCache(consoleListKey(state), page, CATALOGUE_CACHE_TTL_MS);
}

/** Drop every cached catalogue read — after any catalogue write, whatever it answered. */
export function invalidateCatalogueCache(): void {
	invalidateCache(CATALOGUE_CACHE_PREFIX);
}
// #endregion
