import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { OpenStageSchema } from "@projective/types/projects";
import { toProjectsResponse } from "@features/projects/core/respond.ts";
import { ProjectBackendService } from "@server/services/projects/ProjectBackendService.ts";

/**
 * `POST /api/projects/:id/stages/:stageId/open` — thin route: validate the address and delegate to the
 * fat {@link ProjectBackendService.openStage}, which opens a stage still waiting for its predecessor
 * through `projects.open_stage` (PM-D7b, Decision #608 (b)).
 *
 * `:id` is the project slug, as on every `/api/projects/:id` route; `:stageId` is the stage's `stg-…`
 * slug or its uuid. The address is the whole request — there is no body to trust.
 *
 * **No capability guard.** Whether this identity may open it is answered by the function's own
 * review-authority and `hire` checks, which refuse a freelancer with a 403 before anything moves. The
 * 401 below only establishes who the decision belongs to.
 */
export const handler = define.handlers({
	async POST(ctx) {
		const actor = readActor(ctx);
		if (!actor.userId) {
			return Response.json({ ok: false, message: "Sign in to open a stage." }, { status: 401 });
		}

		const parsed = OpenStageSchema.safeParse({
			projectId: ctx.params.id,
			stageId: ctx.params.stageId,
		});
		if (!parsed.success) {
			return Response.json(
				{ ok: false, message: "That stage address is not valid." },
				{ status: 422 },
			);
		}

		return toProjectsResponse(await ProjectBackendService.openStage(parsed.data, actor));
	},
});
