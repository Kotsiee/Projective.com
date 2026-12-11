import { define } from "@web/utils/state.ts";
import { ConnectOnboardingInputSchema } from "@projective/types/finance";
import { readActor } from "@web/utils/api-session.ts";
import { requireSensitive, stepUpResponse } from "@web/utils/sensitive-guard.ts";
import { invalidBody, readJson, toPaymentsResponse } from "@features/payments/core/respond.ts";
import { PaymentBackendService } from "@server/services/finance/PaymentBackendService.ts";

/**
 * `POST /api/finance/connect/onboarding` — start or resume Stripe-hosted payout onboarding.
 *
 * Thin by contract: Zod-validate and delegate. The fat {@link PaymentBackendService} resolves whose
 * account it is (`finance.payout_account_for` — the caller, or a team they hold `manage_billing` on),
 * creates the Stripe Connect account on first use (Accounts v2, Express dashboard, recipient
 * configuration), records it, and answers with a fresh single-use onboarding URL for the browser to
 * open. The account becomes payable only when Stripe reports its transfers capability active.
 *
 * Body: `{ scope: "personal" | "team", teamId?, country }` — `country` (ISO alpha-2) is fixed by
 * Stripe at creation and ignored when the owner already has an account.
 *
 * A payout-account change is a sensitive action (Decision #729): a live session and a code given
 * within the dial, else `401 { stepUp: true, reason }` (`utils/sensitive-guard.ts`), the same answer
 * the SQL door's refusal gets.
 */
export const handler = define.handlers({
	async POST(ctx) {
		const parsed = ConnectOnboardingInputSchema.safeParse(await readJson(ctx.req));
		if (!parsed.success) return invalidBody(parsed.error);
		const guarded = await requireSensitive(ctx);
		if (guarded) return guarded;
		const result = await PaymentBackendService.startConnectOnboarding(parsed.data, readActor(ctx));
		return stepUpResponse(ctx.req, result) ?? toPaymentsResponse(result);
	},
});
