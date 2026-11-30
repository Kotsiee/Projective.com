import { z } from "zod";
import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { serviceResponse } from "@web/utils/service-response.ts";
import { ReviewBackendService } from "@server/services/moderation/ReportsBackendService.ts";

/**
 * `GET /api/admin/reports/[reportId]/subject` — the rows a report names, read now: its subject's stored
 * row and any rows a detector's finding lists by id (T&S R3, Decision #632). A platform operator only
 * (`ops.read_report_subject`, 403 otherwise), and every read is audited in the database.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const id = z.string().uuid().safeParse(ctx.params.reportId);
		if (!id.success) {
			return Response.json({ ok: false, message: "That report doesn't exist." }, { status: 404 });
		}
		return serviceResponse(await ReviewBackendService.subject(readActor(ctx), id.data));
	},
});
