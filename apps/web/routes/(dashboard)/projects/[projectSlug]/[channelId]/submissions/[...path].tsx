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
 * Submissions tab — the channel-scoped Submissions explorer
 * (`/projects/[projectId]/[channelId]/submissions/…`): the deliverables submitted in this channel, with
 * the navigation tree + interactive breadcrumbs. A WILDCARD (`[...path]`) route so a deep tree node is
 * a real, deep-linkable URL the breadcrumbs + tree address: `…/submissions/{handle}/{number}` (the room
 * is the stage, so no `stg-…` segment; Decision #338, ruling P7); the bare `…/submissions` matches too
 * (zero trailing segments). Resolves the file page for the requested path server-side (the fat
 * {@link ProjectBackendService.submissions}, no HTTP hop), read once per request, and hands it to the
 * {@link SubmissionExplorer} island; the island refines / navigates via the thin `SubmissionsService`.
 * The channel header (with the active Submissions tab) and the footer View Control Rig + Review
 * trigger are mounted by the shell — this route renders only the workspace body.
 *
 * A room whose type has no Submissions tab — any room of a session, a Task's discussion, a staged
 * engagement's discussion or other rooms (`CHANNEL_TAB_MATRIX`) — is sent to the room
 * ({@link typeAbsentViewRedirect}, Decision #338 ruling P7). An address that does not resolve whole
 * (a uuid segment, #88; a segment naming nothing) is a 404, from the handler (#61). The project route
 * reads its address with the same parser ({@link submissionPageAt}).
 */
export const handler = define.handlers({
	async GET(ctx) {
		const { projectSlug, channelId } = ctx.params;
		const away = await typeAbsentViewRedirect(ctx, projectSlug, "submissions", { channelId });
		if (away) return away;
		await assertSubmissionPage(ctx.url, readActor(ctx), projectSlug, channelId);
		return page();
	},
});

export default define.page<typeof handler>(async function ChannelSubmissionsPage(ctx) {
	const { projectSlug: projectId, channelId } = ctx.params;
	const actor = readActor(ctx);
	const { page } = await submissionPageAt(ctx.url, actor, projectId, channelId);
	const sourceTicket = await copyBackTicketOf(actor, projectId, page);
	return (
		<SubmissionExplorer
			scope="channel"
			projectId={projectId}
			channelId={channelId}
			initial={page}
			sourceTicket={sourceTicket}
		/>
	);
});
