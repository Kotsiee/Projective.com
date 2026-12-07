import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { toPaymentsResponse } from "@features/payments/core/respond.ts";
import { PaymentBackendService } from "@server/services/finance/PaymentBackendService.ts";

/**
 * `GET /api/finance/verify/status` — the caller's verification picture for `/settings/verification`:
 * their own Level-2 KYC (`org.freelancer_profiles.kyc_status`, tier, payout readiness, latest identity
 * case), their personal payout account, and the Level-3 KYB (`org.business_profiles.kyb_status`) of
 * every client business they belong to. Read through `finance.my_verification_status`; statuses only.
 *
 * `?sync=1` (the page's Refresh status) re-reads every check from Stripe first and applies a changed
 * status (Decision #691) — the identity decision and the payout / KYB accounts — so the page is current
 * where no webhook reaches the app (local development without `stripe listen`).
 */
export const handler = define.handlers({
	async GET(ctx) {
		const q = ctx.url.searchParams;
		const sync = q.get("sync") === "1" || q.get("sync") === "true";
		return toPaymentsResponse(
			await PaymentBackendService.verificationStatus(readActor(ctx), { sync }),
		);
	},
});
