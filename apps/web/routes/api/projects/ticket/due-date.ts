import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { DueDateActionSchema } from "@projective/types/projects";
import { toProjectsResponse } from "@features/projects/core/respond.ts";
import { ProjectBackendService } from "@server/services/projects/ProjectBackendService.ts";

/**
 * `POST /api/projects/ticket/due-date` — a claimed ticket's date changes by agreement (PM-WP6; Decision
 * #338, ruling P5 (c); Decision #596 (b), (c)). Zod-validated against {@link DueDateActionSchema}, then
 * the fat service:
 *
 *  - `{ action: "propose", projectId, ticketId, stageId, date, note? }` —
 *    {@link ProjectBackendService.proposeDueDate}, `projects.propose_ticket_due_date` in the caller's
 *    JWT: the assignee or the client side that manages the project proposes one stage's date (`stageId`)
 *    or a whole-dated ticket's (`stageId: null`), and the other side is told.
 *  - `{ action: "answer", projectId, ticketId, accept }` — {@link ProjectBackendService.answerDueDate},
 *    `projects.answer_ticket_due_date`: the other side accepts (the date moves) or declines.
 *
 * Both answer `{ card }`, the ticket as the board now reads it.
 */
export const handler = define.handlers({
	async POST(ctx) {
		const actor = readActor(ctx);
		if (!actor.userId) {
			return Response.json(
				{ ok: false, message: "Sign in to propose or answer a date." },
				{ status: 401 },
			);
		}
		const parsed = DueDateActionSchema.safeParse(await ctx.req.json().catch(() => null));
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
		const input = parsed.data;
		return toProjectsResponse(
			input.action === "propose"
				? await ProjectBackendService.proposeDueDate(input, actor)
				: await ProjectBackendService.answerDueDate(input, actor),
		);
	},
});
