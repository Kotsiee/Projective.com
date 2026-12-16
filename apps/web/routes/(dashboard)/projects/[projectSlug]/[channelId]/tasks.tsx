import { page } from "@projective/render";
import { define } from "@web/utils/state.ts";
import { boardRouteAnswer, resolveBoardPage } from "@web/features/projects/core/board-ssr.ts";
import ProjectBoard from "@web/features/projects/islands/ProjectBoard.island.tsx";
import { readActor } from "@web/utils/api-session.ts";

/**
 * Tasks — the stage-level Kanban board (`/projects/[projectId]/[channelId]/tasks`): columns are the
 * ticket STATUS lanes (New · Ready · In Progress · Review · Completed) for this one stage's tickets;
 * the client creates tickets in the New column only. Resolves the stage board server-side (the fat
 * {@link ProjectBackendService.board} scoped by `channelId`) and hands it to the {@link ProjectBoard}
 * island. The channel header (active Tasks tab) + the footer action rig are mounted by the shell.
 *
 * A room whose type has no Tasks tab (a Task's discussion, a one-off's stage, any discussion or other
 * room) is sent to the room; the view is addressed as `?view=&q=&sort=&dir=` (no `group`: the
 * columns are always the statuses), an address to correct answering `303` to its canonical form
 * ({@link boardRouteAnswer}, Decision #338 ruling P7).
 */
export const handler = define.handlers({
	async GET(ctx) {
		const { projectSlug, channelId } = ctx.params;
		const answer = await boardRouteAnswer(ctx, projectSlug, channelId);
		return answer instanceof Response ? answer : page(answer);
	},
});

export default define.page<typeof handler>(async function ChannelTasksPage(ctx) {
	const actor = readActor(ctx);
	const { projectSlug: projectId, channelId } = ctx.params;
	const { query } = ctx.data;
	const { page: initial } = await resolveBoardPage(projectId, actor, channelId);
	return (
		<ProjectBoard
			scope="channel"
			projectId={projectId}
			channelId={channelId}
			initial={initial}
			query={query}
		/>
	);
});
