import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { LinkSourcesQuerySchema } from "@projective/types/projects";
import { toProjectsResponse } from "@features/projects/core/respond.ts";
import { ProjectBackendService } from "@server/services/projects/ProjectBackendService.ts";

/**
 * `GET /api/projects/link-sources` — what the create modal may link a new project to (Decision #678):
 * the running pipelines the viewer reviews and the open tickets of the one asked for. `?pipeline=prj-…`
 * lists that pipeline's tickets; `?ticket=tkt-…` (the "Create project from ticket…" flow) presets the
 * link to that ticket and lists its pipeline's.
 *
 * Thin: parse, Zod-validate, require a signed-in viewer, delegate to
 * {@link ProjectBackendService.linkSources}. RLS is the real gate — every read runs under the viewer's
 * JWT, and the create door checks the link again. Not cached (`no-store`): a pipeline that just ended
 * must drop out at once.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const actor = readActor(ctx);
		if (!actor.userId) {
			return Response.json({ ok: false, message: "Sign in to link a project." }, { status: 401 });
		}
		const sp = ctx.url.searchParams;
		const parsed = LinkSourcesQuerySchema.safeParse({
			pipeline: sp.get("pipeline") || undefined,
			ticket: sp.get("ticket") || undefined,
		});
		if (!parsed.success) {
			return Response.json(
				{ ok: false, message: parsed.error.issues[0]?.message ?? "Check the address." },
				{ status: 422 },
			);
		}
		const response = toProjectsResponse(
			await ProjectBackendService.linkSources(parsed.data, actor),
		);
		response.headers.set("cache-control", "no-store");
		return response;
	},
});
