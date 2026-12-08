import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { toSchedulingResponse } from "@features/calendar/core/respond.ts";
import { MeetLobbyBackendService } from "@server/services/scheduling/MeetLobbyBackendService.ts";

/**
 * `GET /api/scheduling/rooms/[slug]` — a room's lobby, as the signed-in caller may read it (Decision
 * #703): where they stand, the entry it belongs to, its roster and who has come. The lobby page polls
 * this while it is visible, so the countdown's states and the check-ins stay current.
 *
 * Thin: guard that somebody is signed in, delegate to the fat {@link MeetLobbyBackendService}, map the
 * result. It records nothing and never carries a provider's link, which only the join `POST` hands
 * out; a refusal answers its state with no lobby. Never cached, because who has come changes.
 */
export const handler = define.handlers({
	async GET(ctx) {
		if (!ctx.state.isAuthenticated) {
			return Response.json({ ok: false, message: "Sign in to see this meeting." }, { status: 401 });
		}
		const res = toSchedulingResponse(
			await MeetLobbyBackendService.read(ctx.params.slug, readActor(ctx), ctx.url.origin),
		);
		res.headers.set("cache-control", "no-store");
		return res;
	},
});
