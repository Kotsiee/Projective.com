import { page } from "@projective/render";
import { define } from "@web/utils/state.ts";
import { boardRouteAnswer, resolveBoardPage } from "@web/features/projects/core/board-ssr.ts";
import ProjectBoard from "@web/features/projects/islands/ProjectBoard.island.tsx";
import { readActor } from "@web/utils/api-session.ts";

/**
 * Board — the project-level Kanban pipeline (`/projects/[projectId]/board`): columns are `New` + each
 * Stage + `Completed`, and a ticket flows through them. Resolves the board server-side (the fat
 * {@link ProjectBackendService.board}, no HTTP hop — it also carries `viewerIsClient`, which gates the
 * client-only ticket moves + Create actions) and hands it to the {@link ProjectBoard} island. The lane
 * (Project Details sidebar) and the footer action rig are mounted by the shell; this route renders only
 * the board body.
 *
 * Only a pipeline has a board, so a Task, a one-off or a session is sent to the engagement; the view is
 * addressed as `?view=&group=&q=&sort=&dir=`, an address to correct answering `303` to its canonical
 * form ({@link boardRouteAnswer}, Decision #338 ruling P7).
 */
export const handler = define.handlers({
	async GET(ctx) {
		const answer = await boardRouteAnswer(ctx, ctx.params.projectSlug);
		return answer instanceof Response ? answer : page(answer);
	},
});

export default define.page<typeof handler>(async function ProjectBoardPage(ctx) {
	const actor = readActor(ctx);
	const { projectSlug: projectId } = ctx.params;
	const { query } = ctx.data;
	const { page: initial } = await resolveBoardPage(
		projectId,
		actor,
		null,
		query.group ?? undefined,
	);
	return (
		<ProjectBoard
			scope="project"
			projectId={projectId}
			initial={initial}
			query={query}
			restricted={ctx.state.userContext?.restricted ?? false}
		/>
	);
});
