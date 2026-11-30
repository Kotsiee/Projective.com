import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { fieldErrors, serviceResponse } from "@web/utils/service-response.ts";
import { ReportDeskQuerySchema } from "@projective/types/ops";
import { ReviewBackendService } from "@server/services/moderation/ReportsBackendService.ts";

/**
 * `GET /api/admin/reports[?status=pending|actioned|dismissed&source=…&detector=…]` — the reviewer desk's
 * queue (T&S R3, Decision #632): one status's reports, pending ones `child_safety` first, with the counts
 * and the penalty dials. A platform operator only: `ops.list_reports_for_review` refuses anyone else
 * (403). Thin: Zod + the session's actor; the service and the database decide the rest.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const q = ctx.url.searchParams;
		const parsed = ReportDeskQuerySchema.safeParse({
			status: q.get("status") || undefined,
			source: q.get("source") || undefined,
			detector: q.get("detector") || undefined,
		});
		if (!parsed.success) {
			return Response.json(
				{ ok: false, message: "Check the filters.", errors: fieldErrors(parsed.error.issues) },
				{ status: 422 },
			);
		}
		return serviceResponse(await ReviewBackendService.queue(readActor(ctx), parsed.data));
	},
});
