import type { UserContext } from "@projective/types/auth";
import { normalizeHandle } from "@projective/types/profile";
import { profileHandleOf } from "@features/explore/core/routing.ts";

/**
 * explore-surface — the ONE answer to "is the reader on Explore's territory", which the one
 * nav model (`nav-model.ts`) lights Explore on, so the rail and the phone's bottom bar can never
 * disagree. Kept apart from it so a surface that asks only this question loads no destination list.
 */

/** True when `path` is `base` or a descendant of it. */
function under(path: string, base: string): boolean {
	return path === base || path.startsWith(`${base}/`);
}

/**
 * Whether `path` is a profile in the `/[handle]` namespace that the acting context does NOT own —
 * i.e. somebody else's page, which the navigation counts as Explore territory. The viewer's OWN
 * profile (`/@me`) is not a discovery destination and lights nothing.
 *
 * Ownership is decided on the chrome context's `handle` alone. It is the one identity fact the
 * navigation has (the JWT stamps it; `resolveUserContext` falls back to the username), and a
 * skeleton token that carries none resolves every profile as somebody else's — a lit Explore item
 * on your own page, which is a cosmetic miss, where the reverse (an unlit rail on every stranger's
 * page) is the defect this exists to close.
 */
export function isForeignProfilePath(
	path: string,
	context: Pick<UserContext, "handle">,
): boolean {
	const handle = profileHandleOf(path);
	if (handle === null) return false;
	return !context.handle || normalizeHandle(context.handle) !== handle;
}

/**
 * Whether `path` belongs to the Explore tree as the navigation sees it: `/explore` itself, the
 * entity viewer it opens into (`/view/[id]` — every card on `/explore` links there and it carries no
 * rail entry of its own), or another entity's profile (the other thing a card opens).
 */
export function isExploreSurface(path: string, context: Pick<UserContext, "handle">): boolean {
	return under(path, "/explore") || under(path, "/view") || isForeignProfilePath(path, context);
}
