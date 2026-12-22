import { define } from "@web/utils/state.ts";
import { PROJECT_CREATE_HREF } from "@web/features/shell/core/create-request.ts";

/**
 * `/projects/create` — retired. Creation is now a two-stage flow: a **Quick-Init modal** collects what
 * can mint a coherent draft (title · description · type — Decision #117), and everything else is
 * configured afterwards on the draft's own workspace at `/projects/[projectSlug]`. There is no
 * standalone create page to land on any more, so a stale link goes to the feed with the modal open:
 * whoever followed it asked to create a project (Decision #792).
 *
 * **This file must not be deleted.** Removing it does not produce a redirect — it produces a dead
 * end: with no static `create` segment, `/projects/create` falls into the dynamic `[projectSlug]` route,
 * resolves no engagement, and renders "project not found" quoting the word `create` back at the
 * reader, with the feed lane rendering beside it because the lane resolver maps `create` to `null`.
 * Thirteen lines and one route-table entry are what guarantee that segment cannot be captured.
 *
 * 308 rather than 307: the page is permanently gone, not temporarily moved, so a client may cache the
 * substitution and stop asking. Like 307 it preserves the method, which matters because a stale
 * bookmark is a GET but a stale form post is not.
 *
 * It carries NO default export on purpose. The handler answers every request before a component
 * could render, so a page function here would be unreachable code holding the retired six-step
 * wizard's whole module graph alive — and because islands are discovered by walking
 * `apps/web/features`, that graph is evaluated at boot whether or not anything renders it.
 */
export const handler = define.handlers({
	GET() {
		return new Response(null, { status: 308, headers: { Location: PROJECT_CREATE_HREF } });
	},
});
