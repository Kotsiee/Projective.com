import { page } from "@projective/render";
import { define } from "@web/utils/state.ts";
import { typeAbsentViewRedirect } from "@web/features/projects/core/task-view-guard.ts";
import {
	assertSubmissionPage,
	copyBackTicketOf,
	submissionPageAt,
} from "@web/features/projects/core/submissions-ssr.ts";
import SubmissionExplorer from "@web/features/projects/islands/SubmissionExplorer.island.tsx";
import { readActor } from "@web/utils/api-session.ts";

/**
 * Project-scoped Submissions ledger (`/projects/[projectId]/submissions/…`) — every deliverable across
 * the project, with the project **Stages** prepended as the root system nodes of the navigation tree
 * (Part 5). A WILDCARD (`[...path]`) route so a deep tree node is a real, deep-linkable URL:
 * `…/submissions/{stg-…}/{handle}/{number}` (Decision #338, ruling P7); the bare `…/submissions`
 * matches too (zero trailing segments). A static `submissions` segment takes precedence over the
 * `[channelId]` dynamic, so this never shadows a real channel (mirroring `files.tsx`/`attachments.tsx`).
 * Resolves the initial page server-side (the fat {@link ProjectBackendService.submissions}, `channelId`
 * omitted → project scope), read once per request because the header band titles the same node. This
 * is a project-view path (not a channel), so no channel header claims the band: it carries the node's
 * title and the explorer's toolbar (`explorerHeaderFor`, Decision #317); the shell also mounts the
 * Project Details lane + the footer View Control Rig + Review trigger.
 *
 * A session has no Submissions (its lane does not link them), so a typed address there is sent to the
 * engagement ({@link typeAbsentViewRedirect}, Decision #338 ruling P7). An address that does not
 * resolve whole (a uuid segment, #88; a segment naming nothing) is a 404, answered here because a
 * Response from the page component is dead code (#61).
 */
export const handler = define.handlers({
	async GET(ctx) {
		const { projectSlug } = ctx.params;
		const away = await typeAbsentViewRedirect(ctx, projectSlug, "submissions", "project");
		if (away) return away;
		await assertSubmissionPage(ctx.url, readActor(ctx), projectSlug, null);
		return page();
	},
});

export default define.page<typeof handler>(async function ProjectSubmissionsPage(ctx) {
	const { projectSlug: projectId } = ctx.params;
	const actor = readActor(ctx);
	const { page } = await submissionPageAt(ctx.url, actor, projectId, null);
	const sourceTicket = await copyBackTicketOf(actor, projectId, page);
	return (
		<SubmissionExplorer
			scope="project"
			projectId={projectId}
			initial={page}
			sourceTicket={sourceTicket}
		/>
	);
});
