import { page } from "@projective/render";
import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { MeetLobbyBackendService } from "@server/services/scheduling/MeetLobbyBackendService.ts";
import MeetLobby from "../islands/MeetLobby.island.tsx";
import { ROOM_WHY_NOT } from "../core/meet-lobby.ts";

/**
 * `/meet/[roomSlug]` — a meeting's pre-call lobby, on a page with no app shell (Decision #703): the
 * route skips `(dashboard)/_layout.tsx` and keeps the group's middleware gates.
 *
 * The address every calendar entry, email and external calendar carries for a room lands here, and
 * the page never redirects to the provider: it reads where the signed-in person stands
 * (`scheduling.room_lobby`, which records nothing) and shows a party the whole meeting — status and
 * countdown, what it belongs to, the room's details, the agenda and its pack, and who is coming and
 * who has come. Joining is the lobby's Join, a `POST` to `/api/scheduling/rooms/[slug]/join`, which
 * records the attendance and hands out the person's own link (Decision #703 AMENDS #383 and #478
 * (a): the join no longer happens on a GET).
 *
 * A stranger, and the old address of a regenerated room, are told only why. A signed-out visitor is
 * sent to sign in and brought back here. The page is never cached and sends no referrer, because
 * the provider's tab is opened from it and the address is a person's own.
 */

const NO_STORE = { "cache-control": "no-store", "referrer-policy": "no-referrer" };

export const handler = define.handlers({
	async GET(ctx) {
		ctx.state.title = "Meeting · Projective";
		if (!ctx.state.isAuthenticated) {
			const dest = new URL("/login", ctx.url);
			dest.searchParams.set("redirectTo", ctx.url.pathname + ctx.url.search);
			return new Response(null, {
				status: 303,
				headers: { location: dest.pathname + dest.search, ...NO_STORE },
			});
		}
		const res = await MeetLobbyBackendService.read(
			ctx.params.roomSlug,
			readActor(ctx),
			ctx.url.origin,
		);
		const lobby = res.ok ? res.data?.lobby ?? null : null;
		const state = res.ok ? res.data?.state ?? "not_party" : null;
		if (lobby) ctx.state.title = `${lobby.title} · Meeting · Projective`;
		const refusal = lobby
			? null
			: state
			? ROOM_WHY_NOT[state === "open" ? "not_party" : state]
			: { title: "We couldn't open this meeting", body: res.message ?? "Try again in a moment." };
		return page({ lobby, refusal, now: Date.now() }, { headers: NO_STORE });
	},
});

export default define.page<typeof handler>(function MeetPage({ data }) {
	return <MeetLobby lobby={data.lobby} refusal={data.refusal} now={data.now} />;
});
