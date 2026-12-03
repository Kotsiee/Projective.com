import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { CopyDeliverablesSchema } from "@projective/types/projects";
import { toProjectsResponse } from "@features/projects/core/respond.ts";
import { ProjectBackendService } from "@server/services/projects/ProjectBackendService.ts";

/**
 * `POST /api/projects/:id/stages/:stageId/submissions/:submissionId/copy-to-ticket` — thin route: the
 * client copies an approved submission's files back onto the ticket this linked project was spun off
 * from (Decision #679), through the fat {@link ProjectBackendService.copyDeliverablesToTicket} and
 * `projects.copy_deliverables_to_source`.
 *
 * No body: the address is the whole request, like a review verdict's. The door is the gate — it checks
 * the submission was approved, that the caller reviews both this project and the pipeline, and that the
 * project was born from a ticket that is not archived — so the 401 below only establishes who asks.
 * It moves no money. Answers `{ copied, ticket }`; a second press copies nothing and says so.
 */
export const handler = define.handlers({
	async POST(ctx) {
		const actor = readActor(ctx);
		if (!actor.userId) {
			return Response.json(
				{ ok: false, message: "Sign in to copy deliverables to a ticket." },
				{ status: 401 },
			);
		}

		const parsed = CopyDeliverablesSchema.safeParse({
			projectId: ctx.params.id,
			stageId: ctx.params.stageId,
			submissionId: ctx.params.submissionId,
		});
		if (!parsed.success) {
			return Response.json({ ok: false, message: "That submission address is not valid." }, {
				status: 422,
			});
		}

		return toProjectsResponse(
			await ProjectBackendService.copyDeliverablesToTicket(parsed.data, actor),
		);
	},
});
