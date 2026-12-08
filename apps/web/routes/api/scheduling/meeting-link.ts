import { define } from "@web/utils/state.ts";
import { MeetingLinkCheckInputSchema } from "@projective/types/scheduling";
import { toFieldErrors, toSchedulingResponse } from "@features/calendar/core/respond.ts";
import { readActor } from "@web/utils/api-session.ts";
import { ScheduleBackendService } from "@server/services/scheduling/ScheduleBackendService.ts";

/**
 * `/api/scheduling/meeting-link` — `POST { link }` vets a link a host is about to save as a room
 * (Decision #700): the allow-list in `@projective/types/scheduling`, then, for a YouTube or Twitch
 * link, whether the stream is live or scheduled. The save door runs the same checks again, so this is
 * the early answer the composer shows under the field, not the gate.
 *
 * Signed-in only: the stream check reaches out to the platform, and an open door would be a proxy.
 */
export const handler = define.handlers({
	async POST(ctx) {
		if (!ctx.state.isAuthenticated) {
			return Response.json(
				{ ok: false, message: "Sign in to check a meeting link." },
				{ status: 401 },
			);
		}
		const parsed = MeetingLinkCheckInputSchema.safeParse(await ctx.req.json().catch(() => null));
		if (!parsed.success) {
			return Response.json(
				{ ok: false, message: "Paste a meeting link.", errors: toFieldErrors(parsed.error) },
				{ status: 422 },
			);
		}
		return toSchedulingResponse(
			await ScheduleBackendService.checkMeetingLink(parsed.data.link, readActor(ctx)),
		);
	},
});
