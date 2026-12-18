import type { ComponentChildren } from "preact";
import type { UserContext } from "@projective/types/auth";
import FilesFooterRig from "../islands/FilesFooterRig.island.tsx";
import { filesLocationOf } from "./files-lane-slot.tsx";

/**
 * files-footer-slot — the middle-nav FOOTER band on EVERY `/files*` route.
 *
 * The band is the zoom alone, as on every zoomed surface (Decision #775), so — unlike the page-scoped
 * channel/board rigs — this resolver is not narrowed to one page: every library view zooms.
 *
 * The library's actions and their ACTION LAYER no longer ride this band: they close the card's crumb
 * bar (`FilesActions`, mounted by `FilesHub`), so the layer still belongs to whatever triggers it —
 * one mount, one owner, the same dialogs wherever the library is drawn.
 *
 * ## Naming
 *
 * Exported as `filesFooterFor`, symmetric with {@link filesLaneFor} and {@link filesHeaderFor}. That
 * name is ALREADY taken in `(dashboard)/_layout.tsx` by the projects File Explorer's rig
 * (`features/projects/core/files-footer-slot.tsx`, the `/projects/…/files` view-control rig), so the
 * import site aliases the projects one to `channelFilesFooterFor` — which is the more accurate name for
 * it anyway, since it is scoped to an engagement's channel rather than to the hub.
 *
 * Server-only — never imported by an island.
 */
export function filesFooterFor(url: URL, context: UserContext): ComponentChildren {
	const loc = filesLocationOf(url, context);
	// The rig's zoom and view options act on the library body, which neither the purchases view nor Shared
	// with me mounts.
	if (!loc || loc.purchases || loc.shared) return null;
	return <FilesFooterRig />;
}
