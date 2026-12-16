import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { isRestrictedRequest } from "@web/utils/age-gate.ts";
import { isAutomatedAgent } from "@web/utils/automated-agent.ts";
import { PromotionsBackendService } from "@server/services/promotions/PromotionsBackendService.ts";

/**
 * `POST /api/explore/promotions` — thin route: hand a `PromotionTracker` beacon (views, clicks and hides of
 * promoted cards, each named by its signed token) and the viewer to the fat
 * {@link PromotionsBackendService}. Guest-reachable: a guest's click is recorded and never counted. A
 * crawler or scripted client, and a 13–17 account, is answered `202` with nothing stored; neither is ever
 * shown a promoted card.
 */
export const handler = define.handlers({
	async POST(ctx) {
		if (
			isAutomatedAgent(ctx.req.headers.get("user-agent")) ||
			isRestrictedRequest(ctx.req, ctx.state.userContext)
		) {
			return Response.json({ ok: true, accepted: 0 }, { status: 202 });
		}
		const body = await ctx.req.json().catch(() => null);
		const result = await PromotionsBackendService.record(body, readActor(ctx));
		return Response.json(
			{ ok: result.ok, accepted: result.data?.accepted ?? 0 },
			{ status: result.status },
		);
	},
});
