import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { invalidFields, serviceResponse } from "@web/utils/service-response.ts";
import { PlanCheckoutInputSchema } from "@projective/types/finance";
import { SubscriptionBackendService } from "@server/services/finance/SubscriptionBackendService.ts";

/**
 * `POST /api/finance/subscriptions/checkout` `{ planCode, cycle, subject }` — open a Stripe Billing
 * Checkout for a plan (SBP S4; Decision #252 (f), #618). Thin by contract: Zod-validate the body, resolve
 * the session, delegate to {@link SubscriptionBackendService.startCheckout}, which asks the database who
 * may buy what. 200 `{ url }` · 401 signed out · 403 cannot bill this subject · 409 already on it, or a
 * plan Stripe already bills (change it in the portal) · 422 a plan the subject cannot buy · 503 not on
 * sale yet.
 */
export const handler = define.handlers({
	async POST(ctx) {
		const parsed = PlanCheckoutInputSchema.safeParse(await ctx.req.json().catch(() => null));
		if (!parsed.success) return invalidFields(parsed.error.issues);
		return serviceResponse(
			await SubscriptionBackendService.startCheckout(readActor(ctx), parsed.data),
		);
	},
});
