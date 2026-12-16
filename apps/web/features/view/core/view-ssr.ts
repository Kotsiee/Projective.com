import { ExploreBackendService } from "@server/services/explore/ExploreBackendService.ts";
import type { DiscoveryRanking, EntityView } from "@projective/types/explore";
import type { ReadActor } from "@server/services/read-actor.ts";

/**
 * View feature — the SSR resolver bridging the route/layout to the fat {@link ExploreBackendService}.
 * A single in-process call (no HTTP hop) so the standalone page AND its sidebar lane and header band
 * resolve the same composed {@link EntityView} on the first byte. Mirrors the other feature SSR
 * resolvers (`resolveProfile` / `resolveFilePage`).
 *
 * ## One read, three regions
 *
 * The page is resolved by the ROUTE HANDLER, asynchronously — the listing is read from Postgres. The
 * shell's lane and header-band slots are resolved by the LAYOUTS, which are synchronous by design
 * (every slot resolver on the platform is a pure function of the URL). The page layer runs a
 * route's handler before it renders the layouts around it, so the handler's resolution is recorded
 * here and the slot resolvers read it back with {@link peekViewPage} — one database read per
 * request, and a page and a lane that cannot disagree about which listing they are showing.
 *
 * The record is a small bounded memo keyed by id, not a cache the page is ever SERVED from: every
 * request resolves afresh in its handler first; the memo only carries that answer the few frames to
 * its own layout.
 */

// #region Memo

/** How many recent resolutions to keep — far more than the requests in flight at once. */
const MEMO_LIMIT = 256;
const recent = new Map<string, EntityView | null>();

function remember(id: string, view: EntityView | null): void {
	recent.delete(id);
	recent.set(id, view);
	while (recent.size > MEMO_LIMIT) {
		const oldest = recent.keys().next().value;
		if (oldest === undefined) break;
		recent.delete(oldest);
	}
}

// #endregion

/**
 * Resolve the composed view page for `id` — the route handler's call. `error` distinguishes "this
 * listing does not exist" (404, render not-found) from "the marketplace could not be read" (503,
 * render the error state), which are different pages for a reader and must not share one.
 * `semantic` is the request's embeddings switch; `ranking` says how the "Similar" rail was chosen.
 */
export async function resolveViewPage(
	id: string,
	semantic = false,
): Promise<{ view: EntityView | undefined; status: number; ranking: DiscoveryRanking }> {
	const result = await ExploreBackendService.viewPage(id, { semantic });
	const view = result.ok ? result.data : undefined;
	remember(id, view ?? null);
	return { view, status: result.status, ranking: result.ranking };
}

/**
 * The view page this request's handler already resolved, synchronously — for the layout slot
 * resolvers. `undefined` when no handler resolved `id` (a non-view route, or an id that failed).
 */
export function peekViewPage(id: string): { view: EntityView | undefined } {
	return { view: recent.get(id) ?? undefined };
}

/**
 * Resolve the project OWNER's preview of their own brief — `/projects/[slug]/preview`'s call.
 *
 * Not memoised for the layout slots like {@link resolveViewPage}: the preview is a dashboard route
 * whose header and lane bands are the project's own, so nothing downstream peeks it, and it is one
 * viewer's answer read with one viewer's token — the shared memo must never hold it.
 */
export async function resolveProjectPreview(
	slug: string,
	actor: ReadActor,
): Promise<{ view: EntityView | undefined; status: number }> {
	const result = await ExploreBackendService.projectPreviewPage(slug, actor);
	return { view: result.ok ? result.data : undefined, status: result.status };
}
