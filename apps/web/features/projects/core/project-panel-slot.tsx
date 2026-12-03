import type { ComponentChildren } from "preact";
import type { UserContext } from "@projective/types/auth";
import type { State } from "@web/utils/state.ts";
import type { ReadActor } from "@server/services/read-actor.ts";
import SetupLivePanel from "../islands/SetupLivePanel.island.tsx";
import { storedProjectAccess } from "./project-access.ts";
import { resolveProjectSetup } from "./setup-ssr.ts";

/**
 * project-panel-slot — the middle-nav PANEL on the owner's configuration, `/projects/[slug]/details`:
 * the live escrow preview (`SetupLivePanel`), redrawn as the form is edited (Decision #129 frame
 * column; the decision log names this consumer).
 *
 * It claims exactly the `/details` address. The Overview, the listing `/preview` (which takes the
 * full width to show the listing as applicants see it) and every channel, board or file route under
 * `/projects` fall through. It draws for the configuring side only — the same test the header band
 * applies — and never for a personal project, which has no money to preview (Decision #192).
 *
 * The setup read is the same one the page and the header band make, so the panel's first paint and
 * the form start from one configuration. Server-only; never imported by an island.
 */
export async function projectPanelFor(
	url: URL,
	_context: UserContext,
	actor: ReadActor,
	state?: State,
): Promise<ComponentChildren> {
	const segs = url.pathname.split("/").filter(Boolean);
	if (segs.length !== 3 || segs[0] !== "projects" || segs[2] !== "details") return null;
	const slug = segs[1];

	const resolved = storedProjectAccess(state, slug);
	if (resolved && !resolved.canConfigure) return null;
	const { setup } = await resolveProjectSetup(slug, actor);
	if (!setup || !setup.viewerIsClient || setup.personal) return null;
	return <SetupLivePanel setup={setup} />;
}
