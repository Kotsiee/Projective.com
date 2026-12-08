import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { ROOM_WHY_NOT } from "@features/calendar/core/meet-lobby.ts";
import { RoomBackendService } from "@server/services/integrations/RoomBackendService.ts";

/**
 * `POST /api/scheduling/rooms/[slug]/join` — the lobby's Join (Decision #703). Bodiless, origin-guarded
 * by the `/api` middleware, and the only door that hands out a provider's link.
 *
 * `scheduling.room_join` decides everything — who may join, when, and the caller's own link — and
 * records the press when the room is open: the one evidence of attending that does not depend on a
 * provider (Decision #383). A `200` carries `{ url }`; a room that will not open for them yet is a
 * `409` whose `details.state` and message say why, in the lobby's own words. The answer is never
 * cached and sends no referrer, because the link is the caller's own.
 */
const NO_STORE = { "cache-control": "no-store", "referrer-policy": "no-referrer" };

export const handler = define.handlers({
	async POST(ctx) {
		if (!ctx.state.isAuthenticated) {
			return Response.json(
				{ ok: false, message: "Sign in to join this meeting." },
				{ status: 401, headers: NO_STORE },
			);
		}
		const res = await RoomBackendService.join(ctx.params.slug, readActor(ctx));
		if (!res.ok || !res.data) {
			return Response.json(
				{
					ok: false,
					message: res.message ?? "We couldn't open this meeting. Try again in a moment.",
				},
				{ status: res.status, headers: NO_STORE },
			);
		}
		const { state, url } = res.data;
		if (state === "open" && url) {
			return Response.json({ ok: true, data: { url } }, { headers: NO_STORE });
		}
		const why = state === "open" ? ROOM_WHY_NOT.no_room : ROOM_WHY_NOT[state];
		return Response.json(
			{ ok: false, message: `${why.title}. ${why.body}`, details: { state } },
			{ status: 409, headers: NO_STORE },
		);
	},
});
