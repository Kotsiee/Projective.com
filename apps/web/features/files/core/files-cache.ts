import { type CacheEntry, invalidateCache, readCache, writeCache } from "@web/utils/query-cache.ts";
import type { AssetListPage, AssetListParams } from "../types/file-types.ts";
import type { ReadPaint } from "./files-state.ts";

/**
 * files-cache — the `/files` hub's slice of the client query cache (`query-cache.ts`).
 *
 * One entry per LISTING: the first page the server answered for one location read (scope, subject,
 * channel, folder path, facets, sort, search). The hub body reads it before it asks the server, so a
 * folder the reader has opened in this tab paints at once on the way back (Back, a crumb, the lane)
 * and a stale one is re-read behind its rows. Only a location nothing is held for shows placeholders.
 *
 * **First pages only.** A tail page is never cached: the cursor an entry carries is the one its own
 * first page was answered with, so infinite scroll resumes exactly where that page ends.
 *
 * **Every write drops the whole slice.** `api.ts` calls {@link invalidateFilesCache} after every
 * files POST (and `star-file.ts` after a star), whichever surface raised it, so a change is never
 * hidden behind a fresh entry. An epoch guards the race the other way: a read that was already in
 * flight when a write landed answered from before it, so {@link rememberFilesPage} refuses to store it.
 *
 * Failures are never cached, and the cache is inert on the server and scoped per reader and acting
 * context by `query-cache.ts` itself.
 */

// #region Keys
/** Every hub listing entry starts with this; writes invalidate by it. */
export const FILES_CACHE_PREFIX = "files:";

/** How long a listing is painted without a background re-read. */
export const FILES_CACHE_TTL_MS = 30_000;

/** A set filter in a stable order: the server reads it as a set, so `[a, b]` and `[b, a]` share. */
function setOf(values: readonly string[] | undefined): string | null {
	if (!values || values.length === 0) return null;
	return [...new Set(values)].sort().join(",");
}

/**
 * The entry key for the FIRST page of a listing: every input the answer depends on, in a fixed
 * order. The cursor is deliberately left out (tail pages are not cached), an absent and a `null`
 * subject are the same request, and each path segment is encoded on its own, so a folder literally
 * named `a/b` cannot share an entry with the nested pair `["a", "b"]`. The subject stays in even
 * for a `hub` read, whose library the session mostly decides: a subject naming the reader's own
 * personal library is answered with that library under any acting context.
 */
export function filesListKey(params: AssetListParams): string {
	const qs = new URLSearchParams();
	qs.set("scope", params.scope);
	const fields: Array<[string, string | null | undefined]> = [
		["subjectId", params.subjectId],
		["channelId", params.channelId],
		["folderId", params.folderId],
		["path", params.path?.length ? params.path.map(encodeURIComponent).join("/") : null],
		["sort", params.sort],
		["dir", params.dir],
		["kinds", setOf(params.kinds)],
		["categories", setOf(params.categories)],
		["sources", setOf(params.sources)],
		["visibility", setOf(params.visibility)],
		["query", params.query?.trim() || null],
		["limit", params.limit ? String(params.limit) : null],
	];
	for (const [name, value] of fields) {
		if (value) qs.set(name, value);
	}
	return `${FILES_CACHE_PREFIX}list?${qs.toString()}`;
}
// #endregion

// #region Entries
/** Bumped by every invalidation; a read stores its answer only if none happened while it was out. */
let epoch = 0;

/** The current invalidation epoch — read it when a request leaves, hand it to {@link rememberFilesPage}. */
export function filesCacheEpoch(): number {
	return epoch;
}

/**
 * Whether a cached value still has the listing's shape. An entry outlives a deploy in the tab's
 * `sessionStorage`, and painting a page from an older envelope would throw in the middle of a render.
 */
function isListPage(value: unknown): value is AssetListPage {
	if (!value || typeof value !== "object") return false;
	const page = value as Partial<AssetListPage>;
	return Array.isArray(page.items) && Array.isArray(page.folders) &&
		Array.isArray(page.crumbs) && typeof page.scope === "string";
}

/** The cached first page for a key, or `null` on a miss, on the server, or for a malformed entry. */
export function readFilesPage(key: string, now?: number): CacheEntry<AssetListPage> | null {
	const hit = readCache<unknown>(key, now);
	return hit && isListPage(hit.data) ? { ...hit, data: hit.data } : null;
}

/**
 * Store a first page the server answered, unless the slice was invalidated after the request left
 * (`since` is the {@link filesCacheEpoch} read when it did). `false` when it was refused for that;
 * `true` when it was handed to the cache (which, on the server, keeps nothing).
 */
export function rememberFilesPage(key: string, page: AssetListPage, since: number): boolean {
	if (since !== epoch) return false;
	writeCache(key, page, FILES_CACHE_TTL_MS);
	return true;
}

/** Drop every hub listing: called after any write that may have changed what one holds. */
export function invalidateFilesCache(): void {
	epoch += 1;
	invalidateCache(FILES_CACHE_PREFIX);
}
// #endregion

// #region Paint
/**
 * What the body paints for a read, before it asks the server:
 *
 * - `"fresh"` — a fresh entry: painted, and not re-read at all;
 * - `"quiet"` — a stale entry: painted at once, re-read behind it with no dim and no placeholder;
 * - `"placeholders"` — nothing held for a NEW location (`moved`), or nothing on screen to keep: the
 *   rows of the place being left come off and placeholders stand in, never an empty state;
 * - `"dim"` — nothing held, but the same place's rows are on screen (a refine, a re-read after a
 *   write): they stay, receded and `aria-busy`, until the answer replaces them.
 */
export function readPaintOf(
	hit: { stale: boolean } | null,
	moved: boolean,
	onScreen: number,
): ReadPaint | "fresh" {
	if (hit) return hit.stale ? "quiet" : "fresh";
	return moved || onScreen === 0 ? "placeholders" : "dim";
}
// #endregion
