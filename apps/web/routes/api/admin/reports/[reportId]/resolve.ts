import { z } from "zod";
import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { fieldErrors, serviceResponse } from "@web/utils/service-response.ts";
import { ReportResolveInputSchema } from "@projective/types/ops";
import { ReviewBackendService } from "@server/services/moderation/ReportsBackendService.ts";

/**
 * `POST /api/admin/reports/[reportId]/resolve` `{ outcome, notes, severity?, days? }` — a reviewer resolves
 * a pending report, once (T&S R3, Decision #632): `dismissed`, or `actioned`, which writes the author's
 * Standing penalty and tells them. A platform operator only (`ops.resolve_report`, 403 otherwise); 409
 * when it was already resolved; 422 names the field the database refused.
 */
export const handler = define.handlers({
	async POST(ctx) {
		const id = z.string().uuid().safeParse(ctx.params.reportId);
		if (!id.success) {
			return Response.json({ ok: false, message: "That report doesn't exist." }, { status: 404 });
		}
		const body = await ctx.req.json().catch(() => null);
		const parsed = ReportResolveInputSchema.safeParse(body);
		if (!parsed.success) {
			return Response.json(
				{
					ok: false,
					message: "Check the highlighted fields.",
					errors: fieldErrors(parsed.error.issues),
				},
				{ status: 422 },
			);
		}
		return serviceResponse(
			await ReviewBackendService.resolve(readActor(ctx), id.data, parsed.data),
		);
	},
});
