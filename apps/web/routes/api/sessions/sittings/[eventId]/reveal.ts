import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { toProjectsResponse } from "@features/projects/core/respond.ts";
import { SessionBackendService } from "@server/services/sessions/SessionBackendService.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `POST /api/sessions/sittings/[eventId]/reveal` — the host's Reveal now on one sitting (MARKETPLACE
 * SC12, Decision #638 (2)): every Manual file of that sitting's plan entry opens to its attendees, who
 * are told once (`session.files_revealed`). A second press answers `already: true` and tells no one.
 * 403 for anyone but the host, 404 for an unknown sitting, 422 when it holds no Manual file.
 */
export const handler = define.handlers({
	async POST(ctx) {
		const eventId = ctx.params.eventId;
		if (!UUID_RE.test(eventId)) {
			return Response.json({ ok: false, message: "Unknown session." }, { status: 404 });
		}
		return toProjectsResponse(await SessionBackendService.revealFiles(eventId, readActor(ctx)));
	},
});
