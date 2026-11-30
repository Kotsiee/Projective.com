import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { invalidFields, serviceResponse } from "@web/utils/service-response.ts";
import { PlanPortalInputSchema } from "@projective/types/finance";
import { SubscriptionBackendService } from "@server/services/finance/SubscriptionBackendService.ts";

/**
 * `POST /api/finance/subscriptions/portal` `{ subject }` — the Stripe customer portal for a plan the
 * caller may bill: cancel, change plan (a downgrade waits for the period end), change card (SBP S4).
 * Thin by contract: Zod, session, then {@link SubscriptionBackendService.portal}. 200 `{ url }` · 401 ·
 * 403 cannot bill this subject · 409 nothing bought for it yet.
 */
export const handler = define.handlers({
	async POST(ctx) {
		const parsed = PlanPortalInputSchema.safeParse(await ctx.req.json().catch(() => null));
		if (!parsed.success) return invalidFields(parsed.error.issues);
		return serviceResponse(await SubscriptionBackendService.portal(readActor(ctx), parsed.data));
	},
});
