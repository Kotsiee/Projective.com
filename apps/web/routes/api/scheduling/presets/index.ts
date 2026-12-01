import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { apiSellerActor } from "@features/catalogue/core/seller-scope.ts";
import { refuseIfRestricted } from "@web/utils/age-gate.ts";
import { SavePresetInputSchema } from "@projective/types/scheduling";
import { toFieldErrors, toSchedulingResponse } from "@features/calendar/core/respond.ts";
import { ScheduleBackendService } from "@server/services/scheduling/ScheduleBackendService.ts";

/**
 * `GET /api/scheduling/presets` — the acting owner's live availability presets.
 * `PUT /api/scheduling/presets` — save one ({@link ScheduleBackendService.savePreset}): written,
 * compiled for the booking gate and, for the default, mirrored into the weekly bands.
 *
 * Thin: the age gate first (no scheduling for 13–17-year-olds, Decision #208), then the session, then
 * Zod; the service re-validates every rule with the evaluator and answers a hard issue as a 422. A team
 * catalogue page sends `?team=<handle>` (Decision #500 (e)): the presets are then the team schedule's,
 * read and written as the team by a member the catalogue's gate admits (`apiSellerActor`, 401 · 403 ·
 * 404 · 503 as every `?team=` call); the schedule's own gate still decides who writes them.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const restricted = refuseIfRestricted(ctx.req, ctx.state.userContext);
		if (restricted) return restricted;
		const actor = await apiSellerActor(ctx.url, readActor(ctx));
		if (actor instanceof Response) return actor;
		return toSchedulingResponse(await ScheduleBackendService.presets(actor));
	},

	async PUT(ctx) {
		const restricted = refuseIfRestricted(ctx.req, ctx.state.userContext);
		if (restricted) return restricted;
		const actor = await apiSellerActor(ctx.url, readActor(ctx));
		if (actor instanceof Response) return actor;
		if (!actor.userId) {
			return Response.json({ ok: false, message: "Sign in to manage your availability." }, {
				status: 401,
			});
		}
		const parsed = SavePresetInputSchema.safeParse(await ctx.req.json().catch(() => null));
		if (!parsed.success) {
			return Response.json(
				{ ok: false, message: "Check the highlighted rules.", errors: toFieldErrors(parsed.error) },
				{ status: 422 },
			);
		}
		return toSchedulingResponse(await ScheduleBackendService.savePreset(parsed.data, actor));
	},
});
