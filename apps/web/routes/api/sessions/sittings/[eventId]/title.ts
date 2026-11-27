import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { RetitleSittingInputSchema } from "@projective/types/projects";
import { toProjectsResponse } from "@features/projects/core/respond.ts";
import { SessionBackendService } from "@server/services/sessions/SessionBackendService.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `POST /api/sessions/sittings/[eventId]/title` `{ title }` — the provider renames one of their
 * sittings and its calendar mirror (`projects.retitle_sitting`). Nothing else about the sitting changes.
 */
export const handler = define.handlers({
	async POST(ctx) {
		const sittingId = ctx.params.eventId;
		if (!UUID_RE.test(sittingId)) {
			return Response.json({ ok: false, message: "Unknown session." }, { status: 404 });
		}
		const body = await ctx.req.json().catch(() => null);
		const parsed = RetitleSittingInputSchema.safeParse(
			body && typeof body === "object" ? { ...body, sittingId } : null,
		);
		if (!parsed.success) {
			return Response.json({
				ok: false,
				message: "Give the session a title of up to 200 characters.",
			}, {
				status: 422,
			});
		}
		return toProjectsResponse(
			await SessionBackendService.retitleSitting(parsed.data, readActor(ctx)),
		);
	},
});
