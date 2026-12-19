import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { DeleteProjectSchema, DuplicateProjectSchema } from "@projective/types/projects";
import { toProjectsResponse } from "@features/projects/core/respond.ts";
import { ProjectBackendService } from "@server/services/projects/ProjectBackendService.ts";

/**
 * Permanent deletion of a project (Decision #779). `DELETE /api/projects/:id` stays the soft archive;
 * this is the other door, offered only where nothing outside the owner's side depends on the project.
 *
 * - `GET` → `projects.project_deletability`: `{ deletable, reason }`, so the kebab offers Delete or,
 *   naming why not, Archive or Cancel.
 * - `POST { confirmTitle }` → `projects.delete_project`: removes the project, its tickets, stages,
 *   channels, messages and history; files stay in their owners' libraries. A blocked project is a 409
 *   with the blocker as `errors.project`; a mistyped name is a 422.
 *
 * Thin route; the functions check the owner themselves (Decision #53(b)).
 */
export const handler = define.handlers({
	async GET(ctx) {
		const actor = readActor(ctx);
		if (!actor.userId) {
			return Response.json({ ok: false, message: "Sign in to delete a project." }, { status: 401 });
		}
		const parsed = DuplicateProjectSchema.safeParse({ projectId: ctx.params.id });
		if (!parsed.success) {
			return Response.json({ ok: false, message: "That request is not valid." }, { status: 422 });
		}
		return toProjectsResponse(
			await ProjectBackendService.projectDeletability(parsed.data.projectId, actor),
		);
	},

	async POST(ctx) {
		const actor = readActor(ctx);
		if (!actor.userId) {
			return Response.json({ ok: false, message: "Sign in to delete a project." }, { status: 401 });
		}
		const raw = await ctx.req.json().catch(() => null) as { confirmTitle?: unknown } | null;
		const parsed = DeleteProjectSchema.safeParse({
			projectId: ctx.params.id,
			confirmTitle: typeof raw?.confirmTitle === "string" ? raw.confirmTitle : "",
		});
		if (!parsed.success) {
			return Response.json(
				{ ok: false, message: "Type the project's name to delete it." },
				{ status: 422 },
			);
		}
		return toProjectsResponse(await ProjectBackendService.deleteProject(parsed.data, actor));
	},
});
