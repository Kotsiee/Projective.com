import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { fieldErrors, serviceResponse } from "@web/utils/service-response.ts";
import { FileReportInputSchema } from "@projective/types/ops";
import { ReportsBackendService } from "@server/services/moderation/ReportsBackendService.ts";

/**
 * `POST /api/reports` `{ subjectType, subjectId, reason }` — a signed-in person reports something they
 * can see (T&S R2, Decision #635). Thin: Zod + the session's actor. `ReportsBackendService.fileReport`
 * reads the subject under the reporter's own JWT (404 when they cannot read it), freezes the snapshot
 * from the stored row and files it: 201; 409 when they already reported it and it is pending; 429 past
 * the daily cap; 503 when the sink cannot be reached; 401 without a session. No free text is accepted.
 */
export const handler = define.handlers({
	async POST(ctx) {
		const body = await ctx.req.json().catch(() => null);
		const parsed = FileReportInputSchema.strict().safeParse(body);
		if (!parsed.success) {
			return Response.json(
				{
					ok: false,
					message: "Choose what's wrong first.",
					errors: fieldErrors(parsed.error.issues),
				},
				{ status: 422 },
			);
		}
		return serviceResponse(await ReportsBackendService.fileReport(readActor(ctx), parsed.data));
	},
});
