import { toSearchParams } from "./projects-state.ts";
import type { ProjectFeedParams } from "../types/projects-types.ts";

/**
 * feed-cache — the `/projects` lane's slice of the client query cache (`@web/utils/query-cache.ts`).
 *
 * One entry per canonical param set holds the last {@link ProjectFeedParams} answer the lane painted
 * (rows, groups, scope and service matrices, the incoming count), so flipping a filter back, or the
 * Continuity restore of a context's last filters on a bare `/projects`, paints at once and re-reads
 * behind the rows. The SSR first page is written through under its own params. Every successful
 * projects write (`core/api.ts`, the one transport every projects client service shares) drops the
 * whole `projects:` slice, so a create, archive, rename, status or stage change is never hidden by a
 * fresh entry. The cache itself is scoped per user and acting context and emptied on sign-out.
 *
 * Pure: no DOM, no storage, no fetch — the island reads and writes the cache, this names the keys and
 * decides what the list shows.
 */

// #region Keys
/** Every entry the projects surface writes starts with this; a successful projects write drops them all. */
export const PROJECTS_CACHE_PREFIX = "projects:";

/** The lane feed's entries: one per canonical param set. */
export const FEED_CACHE_PREFIX = `${PROJECTS_CACHE_PREFIX}lane:`;

/** How long a feed answer is painted without a background re-read. */
export const FEED_CACHE_TTL_MS = 30_000;

/**
 * The entry key for a param set. Built from the canonical query string (`toSearchParams`: stable key
 * order, defaults omitted), which is every input the server's answer reads besides the reader — and
 * the reader is the cache's own scope — so two spellings of one filter share one entry.
 */
export function feedCacheKey(params: ProjectFeedParams): string {
	return `${FEED_CACHE_PREFIX}${toSearchParams(params).toString()}`;
}
// #endregion

// #region List mode
/**
 * What the lane's list draws: the cards, the geometry-matched placeholders, the read's refusal with a
 * retry, or the empty state.
 */
export type LaneListMode = "rows" | "placeholder" | "failure" | "empty";

/** The lane state {@link laneListMode} decides from. */
export interface LaneListInput {
	/** How many rows the painted answer holds. */
	count: number;
	/** A read is in flight that the lane has no cached answer for. */
	loading: boolean;
	/** The last read's refusal, kept while no row is on screen. */
	loadError: string | null;
}

/**
 * Decide what the list draws. Rows on screen always stay up (dimmed and `aria-busy` while a read is in
 * flight), and a refusal keeps its sentence and retry. With nothing to paint, a read in flight draws
 * the placeholders: "Nothing here yet" is an answer, and the lane has none for the new param set yet.
 */
export function laneListMode(state: LaneListInput): LaneListMode {
	if (state.count > 0) return "rows";
	if (state.loadError) return "failure";
	if (state.loading) return "placeholder";
	return "empty";
}
// #endregion
