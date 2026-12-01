import { z } from "zod";
import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { fieldErrors, serviceResponse } from "@web/utils/service-response.ts";
import { LiftTakedownInputSchema } from "@projective/types/ops";
import { CopyrightBackendService } from "@server/services/moderation/CopyrightBackendService.ts";

/**
 * `POST /api/admin/reports/[reportId]/lift` `{ listingId, notes }` — a reviewer lifts the takedown hold
 * this report's claim took on a listing (MARKETPLACE SC8, Decision #496 (B)): the listing stays paused
 * for its seller, who is told; a notice's complainant is emailed. A platform operator only
 * (`ops.lift_listing_takedown`, 403 otherwise); 409 when the listing is not held; 422 names the field.
 */
export const handler = define.handlers({
	async POST(ctx) {
		const id = z.string().uuid().safeParse(ctx.params.reportId);
		if (!id.success) {
			return Response.json({ ok: false, message: "That report doesn't exist." }, { status: 404 });
		}
		const parsed = LiftTakedownInputSchema.safeParse(await ctx.req.json().catch(() => null));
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
		return serviceResponse(await CopyrightBackendService.lift(readActor(ctx), parsed.data));
	},
});
