import type { SavedTab } from "@projective/types/org";
import { readDevSeam } from "@web/utils/dev-seam.ts";

/**
 * saved-cache — the keys of `/saved`'s slice of the client query cache (`query-cache.ts`). One entry
 * per filter holds what the page last painted for it (`SavedPage`: rows, the viewer's lists, the next
 * cursor), so a return visit or a prefetched rail link paints the rows at once and re-reads behind
 * them. Every successful saved write (`SavedService`) and every follow toggle drops the whole slice, so
 * a save made anywhere is never hidden by a fresh entry. Simulated sets (the Dev Context Switcher's
 * `saved` axis) are never cached, so switching the axis off can never paint simulated rows.
 */

/** Every `/saved` entry starts with this; writes invalidate by it. */
export const SAVED_CACHE_PREFIX = "saved:";

/** How long an entry is painted without a background re-read. */
export const SAVED_CACHE_TTL_MS = 30_000;

/** The filter an entry is keyed by. */
export interface SavedCacheFilter {
	tab: SavedTab;
	collection?: string;
}

/** Whether the Dev Context Switcher is answering saved reads from the simulation. */
function simulated(): boolean {
	const mode = readDevSeam()?.saved;
	return Boolean(mode && mode !== "auto");
}

/** The entry key for a filter, or `null` while reads are simulated (never cached). */
export function savedCacheKey(filter: SavedCacheFilter): string | null {
	if (simulated()) return null;
	return `${SAVED_CACHE_PREFIX}${filter.tab}:${filter.collection ?? "*"}`;
}
