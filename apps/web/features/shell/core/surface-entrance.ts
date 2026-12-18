/**
 * surface-entrance — which requests play the route entrance (`ui-route-in`, Decision #775), as route
 * metadata the dashboard layout reads.
 *
 * The six workspace surfaces share one shell (lane · canvas card · footer band), and arriving on any of
 * them reads the same way: the canvas body slides in from the inline-end side by `--space-2` while it
 * fades in. The lane slides too, but only on the request that ARRIVES on a surface from somewhere else:
 * moving between a surface's own pages (a conversation to the next, a folder to another) keeps the lane
 * still, because it is the same lane. Every other route plays nothing.
 *
 * "Arrives from somewhere else" is read from the request's `Referer`, which a same-origin navigation
 * carries under the browser's default policy: a missing or foreign referrer, or one on another surface,
 * counts as arriving. That keeps the decision on the server, so the first byte already carries it and
 * no script runs before paint.
 *
 * Pure: no request object, no DOM, so a unit test loads it directly.
 */

// #region Surfaces
/** The six workspace surfaces that share the shell's entrance. */
export type EntranceSurface =
	| "catalogue"
	| "messages"
	| "projects"
	| "files"
	| "teams"
	| "businesses";

/**
 * Each surface's root segment. A team's catalogue (`/teams/:handle/catalogue`) belongs to Teams: the
 * root segment decides, so the lane it shares with the team console never slides on the way in.
 */
const SURFACE_ROOTS: Readonly<Record<string, EntranceSurface>> = {
	catalogue: "catalogue",
	messages: "messages",
	projects: "projects",
	files: "files",
	teams: "teams",
	businesses: "businesses",
};

/** The surface a path belongs to, or `null` for any route outside the six. */
export function entranceSurfaceOf(pathname: string): EntranceSurface | null {
	const root = pathname.split("/").find((seg) => seg !== "");
	return root === undefined ? null : SURFACE_ROOTS[root] ?? null;
}
// #endregion

// #region Decision
/** What a request plays. */
export interface RouteEntrance {
	/** The canvas body's entrance: every request on one of the six surfaces. */
	canvas: boolean;
	/** The lane's entrance: only a request arriving on the surface from elsewhere. */
	lane: boolean;
}

/** The entrance nothing plays. */
export const NO_ENTRANCE: RouteEntrance = { canvas: false, lane: false };

/**
 * The entrance for a request to `url`, given its `Referer` header (`null` when absent). A referrer on
 * another origin, or one that does not parse, counts as arriving from elsewhere.
 */
export function routeEntranceFor(url: URL, referer: string | null): RouteEntrance {
	const surface = entranceSurfaceOf(url.pathname);
	if (!surface) return NO_ENTRANCE;
	return { canvas: true, lane: surfaceOfReferer(referer, url.origin) !== surface };
}

/** The surface of a same-origin referrer, or `null`. */
function surfaceOfReferer(referer: string | null, origin: string): EntranceSurface | null {
	if (!referer) return null;
	try {
		const from = new URL(referer);
		return from.origin === origin ? entranceSurfaceOf(from.pathname) : null;
	} catch {
		return null;
	}
}
// #endregion
