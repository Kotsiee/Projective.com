import { define } from "@web/utils/state.ts";
import { RegenerateRoomInputSchema } from "@projective/types/scheduling";
import { toFieldErrors, toSchedulingResponse } from "@features/calendar/core/respond.ts";
import { readActor } from "@web/utils/api-session.ts";
import { ScheduleBackendService } from "@server/services/scheduling/ScheduleBackendService.ts";

/**
 * `/api/scheduling/rooms` — `POST { eventId }` gives one of the caller's own entries a new generated
 * meeting link (Decision #700). The old link stops working at once.
 *
 * Thin: guard that somebody is signed in, Zod-validate, delegate to the fat
 * {@link ScheduleBackendService}, map the result. The host-only gate and the limit (one press per
 * cooldown, a few an hour) are held by `scheduling.regenerate_entry_room`; a press inside the limit is
 * a `429` whose `details.regenerateAfter` says when the button opens again.
 */
export const handler = define.handlers({
	async POST(ctx) {
		if (!ctx.state.isAuthenticated) {
			return Response.json(
				{ ok: false, message: "Sign in to change your calendar." },
				{ status: 401 },
			);
		}
		const parsed = RegenerateRoomInputSchema.safeParse(await ctx.req.json().catch(() => null));
		if (!parsed.success) {
			return Response.json(
				{ ok: false, message: "Choose an entry first.", errors: toFieldErrors(parsed.error) },
				{ status: 422 },
			);
		}
		return toSchedulingResponse(
			await ScheduleBackendService.regenerateEntryRoom(parsed.data.eventId, readActor(ctx)),
		);
	},
});
