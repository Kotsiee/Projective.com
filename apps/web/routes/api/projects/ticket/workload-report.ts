import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { WorkloadReportActionSchema } from "@projective/types/projects";
import { toProjectsResponse } from "@features/projects/core/respond.ts";
import { ProjectBackendService } from "@server/services/projects/ProjectBackendService.ts";

/**
 * `POST /api/projects/ticket/workload-report` — the workload report's two actions (PRODUCT_SPEC
 * §Dispute Mechanism: Workload Intensity Reporting; PM-WP5a). Zod-validated against
 * {@link WorkloadReportActionSchema}, then the fat service:
 *
 *  - `{ action: "file", projectId, ticketId, reason, suggestedIntensity? }` —
 *    {@link ProjectBackendService.fileWorkloadReport}, `projects.file_workload_report` in the caller's
 *    JWT: the assignee reports the ticket and its work is paused for the report window.
 *  - `{ action: "answer", projectId, ticketId, reportId, newIntensity }` —
 *    {@link ProjectBackendService.answerWorkloadReport}, `projects.answer_workload_report`: a client
 *    reviewer raises the $W_i$ and the work resumes.
 *
 * Both answer `{ card }`, the ticket as the board now reads it.
 */
export const handler = define.handlers({
	async POST(ctx) {
		const actor = readActor(ctx);
		if (!actor.userId) {
			return Response.json(
				{ ok: false, message: "Sign in to report or answer a workload report." },
				{
					status: 401,
				},
			);
		}
		const parsed = WorkloadReportActionSchema.safeParse(await ctx.req.json().catch(() => null));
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
			input.action === "file"
				? await ProjectBackendService.fileWorkloadReport(input, actor)
				: await ProjectBackendService.answerWorkloadReport(input, actor),
		);
	},
});
