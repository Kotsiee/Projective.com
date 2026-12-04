import { z } from "zod";
import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { DiscoveryScoreBackendService } from "@server/services/explore/DiscoveryScoreBackendService.ts";

/**
 * `GET /api/user/discovery` — the caller's own Discovery Score in full (Decision #687): the steps
 * with their atomic parts, the factors, the gate and the week's change. The account popover's
 * Discovery Score row opens the score's modal in place on any page and reads it here; an owner's
 * save on `/[handle]` re-reads it so the strip moves and the completion is celebrated.
 *
 * `?team=<uuid>` reads a team's score instead, for a member who edits its profile (the service
 * answers `403` otherwise). Thin by contract: parse, delegate to
 * {@link DiscoveryScoreBackendService.forOwner}, map. `score: null` is a person with no seller
 * profile.
 */
const Query = z.object({ team: z.uuid().optional() });

export const handler = define.handlers({
	async GET(ctx) {
		const parsed = Query.safeParse({ team: ctx.url.searchParams.get("team") ?? undefined });
		if (!parsed.success) {
			return Response.json({ ok: false, message: "Unknown team." }, { status: 400 });
		}
		const team = parsed.data.team;
		const res = await DiscoveryScoreBackendService.forOwner(
			readActor(ctx),
			team ? { type: "team", teamId: team } : { type: "freelancer" },
		);
		return Response.json(
			res.ok ? { ok: true, score: res.data?.score ?? null } : { ok: false, message: res.message },
			{ status: res.status, headers: { "cache-control": "no-store" } },
		);
	},
});
