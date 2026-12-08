import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { apiSellerActor } from "@features/catalogue/core/seller-scope.ts";
import { refuseIfRestricted } from "@web/utils/age-gate.ts";
import { SlotPreviewInputSchema } from "@projective/types/scheduling";
import { toFieldErrors, toSchedulingResponse } from "@features/calendar/core/respond.ts";
import { BookingBackendService } from "@server/services/booking/BookingBackendService.ts";

/**
 * `POST /api/scheduling/presets/preview` — "Preview bookable slots" (Decision #702): the slots a
 * booker would be offered for the acting owner's UNSAVED template, by the server's own slot engine
 * ({@link BookingBackendService.previewSlots} → `ScheduleBackendService.previewSlots`). A read: a POST
 * only because the template travels in the body, exactly as Save sends it. Nothing is written.
 *
 * Thin, in the presets routes' order: the age gate (Decision #208), the session (a team catalogue
 * page's `?team=` reads it as the team, `apiSellerActor`, Decision #500 (e)), Zod, then the service,
 * which judges the template as Save does (another zone, or a hard issue, is a 422).
 */
export const handler = define.handlers({
	async POST(ctx) {
		const restricted = refuseIfRestricted(ctx.req, ctx.state.userContext);
		if (restricted) return restricted;
		const actor = await apiSellerActor(ctx.url, readActor(ctx));
		if (actor instanceof Response) return actor;
		if (!actor.userId) {
			return Response.json({ ok: false, message: "Sign in to preview your availability." }, {
				status: 401,
			});
		}
		const parsed = SlotPreviewInputSchema.safeParse(await ctx.req.json().catch(() => null));
		if (!parsed.success) {
			return Response.json(
				{ ok: false, message: "Check the highlighted rules.", errors: toFieldErrors(parsed.error) },
				{ status: 422 },
			);
		}
		return toSchedulingResponse(await BookingBackendService.previewSlots(parsed.data, actor));
	},
});
