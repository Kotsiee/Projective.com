import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { DuplicateProjectSchema } from "@projective/types/projects";
import { toProjectsResponse } from "@features/projects/core/respond.ts";
import { ProjectBackendService } from "@server/services/projects/ProjectBackendService.ts";

/**
 * `POST /api/projects/:id/duplicate` → `projects.duplicate_project`: copy the project as a new
 * unpublished draft owned by the caller, carrying its brief, terms, stages, roles, skills and
 * reference files and nobody on it (Decision #779). Answers `{ slug }` of the copy; a bought service is
 * a 409. Thin route; the function checks the owner itself (Decision #53(b)).
 */
export const handler = define.handlers({
	async POST(ctx) {
		const actor = readActor(ctx);
		if (!actor.userId) {
			return Response.json({ ok: false, message: "Sign in to duplicate a project." }, {
				status: 401,
			});
		}
		const parsed = DuplicateProjectSchema.safeParse({ projectId: ctx.params.id });
		if (!parsed.success) {
			return Response.json({ ok: false, message: "That request is not valid." }, { status: 422 });
		}
		return toProjectsResponse(await ProjectBackendService.duplicateProject(parsed.data, actor));
	},
});
