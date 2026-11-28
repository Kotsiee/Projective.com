import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { DeleteTicketSchema } from "@projective/types/projects";
import { toProjectsResponse } from "@features/projects/core/respond.ts";
import { ProjectBackendService } from "@server/services/projects/ProjectBackendService.ts";

/**
 * `POST /api/projects/ticket/delete` — the client's Delete on one ticket (PRODUCT_SPEC §Deletion
 * Protocol; PM-WP4b). Zod-validated against {@link DeleteTicketSchema}, then the fat
 * {@link ProjectBackendService.deleteTicket}, which calls `projects.delete_ticket` in the caller's JWT:
 * the door deletes a ticket nothing has happened to and archives every other one after settling its
 * money, and answers which (`DeleteTicketResult`).
 */
export const handler = define.handlers({
	async POST(ctx) {
		const actor = readActor(ctx);
		if (!actor.userId) {
			return Response.json({ ok: false, message: "Sign in to delete a ticket." }, { status: 401 });
		}
		const parsed = DeleteTicketSchema.safeParse(await ctx.req.json().catch(() => null));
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
		return toProjectsResponse(await ProjectBackendService.deleteTicket(parsed.data, actor));
	},
});
