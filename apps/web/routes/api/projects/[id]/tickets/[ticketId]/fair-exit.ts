import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { PreviewTicketFairExitSchema } from "@projective/types/projects";
import { toProjectsResponse } from "@features/projects/core/respond.ts";
import { ProjectBackendService } from "@server/services/projects/ProjectBackendService.ts";

/**
 * `GET /api/projects/:id/tickets/:ticketId/fair-exit` — thin route: validate the address and delegate
 * to the fat {@link ProjectBackendService.previewTicketFairExit}, which reads what ending ONE ticket
 * under Fair Exit would settle at each tier, with its floor, through `projects.preview_ticket_fair_exit`
 * (Decision #338 ruling P2 (a); PM-WP4a).
 *
 * The confirmation renders these figures as they come — the island does no money math.
 *
 * **No capability guard** — the function's review-authority check is the gate (Decision #53(b)); the
 * 401 below only establishes who is asking.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const actor = readActor(ctx);
		if (!actor.userId) {
			return Response.json({ ok: false, message: "Sign in to end a ticket." }, { status: 401 });
		}

		const parsed = PreviewTicketFairExitSchema.safeParse({
			projectId: ctx.params.id,
			ticketId: ctx.params.ticketId,
		});
		if (!parsed.success) {
			return Response.json(
				{ ok: false, message: "That ticket address is not valid." },
				{ status: 422 },
			);
		}

		return toProjectsResponse(
			await ProjectBackendService.previewTicketFairExit(parsed.data, actor),
		);
	},
});
