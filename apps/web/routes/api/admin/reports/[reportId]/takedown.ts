import { z } from "zod";
import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { fieldErrors, serviceResponse } from "@web/utils/service-response.ts";
import { TakedownInputSchema } from "@projective/types/ops";
import { CopyrightBackendService } from "@server/services/moderation/CopyrightBackendService.ts";

/**
 * `POST /api/admin/reports/[reportId]/takedown` `{ reason }` — a reviewer takes down the listing a
 * pending copyright claim names (MARKETPLACE SC8, Decision #496 (B)): it is paused and held until an
 * operator lifts the hold; its sellers are told the reason and a notice's complainant is emailed. A
 * platform operator only (`ops.take_down_listing`, 403 otherwise); 409 when the claim is decided or the
 * listing is already held; 422 names the refused field.
 */
export const handler = define.handlers({
	async POST(ctx) {
		const id = z.string().uuid().safeParse(ctx.params.reportId);
		if (!id.success) {
			return Response.json({ ok: false, message: "That report doesn't exist." }, { status: 404 });
		}
		const parsed = TakedownInputSchema.safeParse(await ctx.req.json().catch(() => null));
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
			await CopyrightBackendService.takeDown(readActor(ctx), id.data, parsed.data),
		);
	},
});
