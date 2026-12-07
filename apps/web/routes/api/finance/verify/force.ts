import { define } from "@web/utils/state.ts";
import { DevVerificationInputSchema } from "@projective/types/finance";
import { readActor } from "@web/utils/api-session.ts";
import { invalidBody, readJson, toPaymentsResponse } from "@features/payments/core/respond.ts";
import { DevVerificationBackendService } from "@server/services/finance/DevVerificationBackendService.ts";

/**
 * `POST /api/finance/verify/force` — DEVELOPMENT ONLY. Make the signed-in freelancer Stripe
 * identity-verified and payout-ready (the Decision #196 earning gate) from the Dev Tools Context
 * Switcher, without a trip through Stripe — or one half alone, the mock completions of
 * `/settings/verification`'s development sandbox (Decision #691). Answers the caller's verification
 * picture afterwards.
 *
 * Body: `{ step?: "identity" | "payouts" | "both" }` (default `both`).
 *
 * The gate is the SERVER's `DENO_ENV`, read inside the fat
 * {@link DevVerificationBackendService.forcePayoutReady}, which answers a plain 404 anywhere but
 * development; the Dev Tools island that calls this is itself absent from a production bundle.
 */
export const handler = define.handlers({
	async POST(ctx) {
		const parsed = DevVerificationInputSchema.safeParse((await readJson(ctx.req)) ?? {});
		if (!parsed.success) return invalidBody(parsed.error);
		return toPaymentsResponse(
			await DevVerificationBackendService.complete(readActor(ctx), parsed.data.step),
		);
	},
});
