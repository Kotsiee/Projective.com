import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { RemoveMemberInputSchema } from "@projective/types/projects";
import { toProjectsResponse } from "@features/projects/core/respond.ts";
import { ProjectBackendService } from "@server/services/projects/ProjectBackendService.ts";

/**
 * `POST /api/projects/members/removal-preview` — thin route: Zod-validate the same body a removal
 * sends ({@link RemoveMemberInputSchema}) and delegate to the fat
 * {@link ProjectBackendService.previewRemoveMember}, which reads what the removal would do to each
 * ticket the person holds in scope (`projects.preview_remove_project_member`; PM-WP4b). Read-only; a
 * POST because it carries the removal's own body. The RPC checks the caller as the removal does.
 */
export const handler = define.handlers({
	async POST(ctx) {
		const actor = readActor(ctx);
		if (!actor.userId) {
			return Response.json({ ok: false, message: "Sign in to manage members." }, { status: 401 });
		}
		const parsed = RemoveMemberInputSchema.safeParse(await ctx.req.json().catch(() => null));
		if (!parsed.success) {
			const errors: Record<string, string> = {};
			for (const issue of parsed.error.issues) {
				const key = issue.path.map(String).join(".") || "form";
				if (!errors[key]) errors[key] = issue.message;
			}
			return Response.json({ ok: false, message: "Check the highlighted fields.", errors }, {
				status: 422,
			});
		}
		return toProjectsResponse(await ProjectBackendService.previewRemoveMember(parsed.data, actor));
	},
});
