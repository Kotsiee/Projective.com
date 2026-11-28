import { page } from "fresh";
import { define } from "@web/utils/state.ts";
import { typeAbsentViewRedirect } from "@web/features/projects/core/task-view-guard.ts";
import { resolveSubmissionPage } from "@web/features/projects/core/submissions-ssr.ts";
import SubmissionExplorer from "@web/features/projects/islands/SubmissionExplorer.island.tsx";
import { readActor } from "@web/utils/api-session.ts";

/**
 * Submissions tab — the channel-scoped Submissions explorer
 * (`/projects/[projectId]/[channelId]/submissions/…`): the deliverables submitted in this channel, with
 * the navigation tree + interactive breadcrumbs. A WILDCARD (`[...path]`) route so a deep tree node
 * (submitter → unit → directory) is a real, deep-linkable URL the breadcrumbs + tree address; the bare
 * `…/submissions` matches too (zero trailing segments). Resolves the file page for the requested path
 * server-side (the fat {@link ProjectBackendService.submissions}, no HTTP hop) and hands it to the
 * {@link SubmissionExplorer} island; the island refines / navigates via the thin `SubmissionsService`.
 * The channel header (with the active Submissions tab) and the footer View Control Rig + Review trigger
 * are mounted by the shell — this route renders only the workspace body.
 *
 * A room whose type has no Submissions tab — any room of a session, a Task's discussion, a staged
 * engagement's discussion or other rooms (`CHANNEL_TAB_MATRIX`) — is sent to the room
 * ({@link typeAbsentViewRedirect}, Decision #338 ruling P7).
 */
export const handler = define.handlers({
	async GET(ctx) {
		const { projectSlug, channelId } = ctx.params;
		const away = await typeAbsentViewRedirect(ctx, projectSlug, "submissions", { channelId });
		return away ?? page();
	},
});

export default define.page<typeof handler>(async function ChannelSubmissionsPage(ctx) {
	const actor = readActor(ctx);
	const { projectSlug: projectId, channelId } = ctx.params;
	const path = (ctx.params.path ?? "").split("/").filter(Boolean);
	const { page } = await resolveSubmissionPage(projectId, actor, channelId, path);
	return (
		<SubmissionExplorer
			scope="channel"
			projectId={projectId}
			channelId={channelId}
			initial={page}
		/>
	);
});
