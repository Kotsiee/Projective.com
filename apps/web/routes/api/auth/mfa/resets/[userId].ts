import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { invalidFields } from "@web/utils/service-response.ts";
import { toTwoStepResponse } from "@features/auth/core/two-step-respond.ts";
import { TwoStepResetInputSchema } from "@projective/types/auth";
import { MfaBackendService } from "@server/services/auth/MfaBackendService.ts";

const USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `POST /api/auth/mfa/resets/:userId` `{ method, reverified: true }` → `{ ok, removed }` — an
 * operator resets a person's two-step verification after re-verifying them (Decision #612 (A)):
 * `payout_kyc` when the person has a verified payout account, otherwise `sign_in_address`.
 * `security.record_mfa_reset` refuses a non-operator (403), a person with no open request (409) and
 * the wrong method (422); it writes the audit row the 72-hour withdrawal hold reads (MFA3).
 *
 * Thin: validate the path id and the body, delegate to {@link MfaBackendService}.
 */
export const handler = define.handlers({
	async POST(ctx) {
		if (!USER_ID.test(ctx.params.userId)) {
			return Response.json({ ok: false, message: "Unknown account." }, { status: 404 });
		}
		const parsed = TwoStepResetInputSchema.safeParse(await ctx.req.json().catch(() => null));
		if (!parsed.success) return invalidFields(parsed.error.issues);
		return toTwoStepResponse(
			ctx.req,
			await MfaBackendService.reset(readActor(ctx), ctx.params.userId, parsed.data),
		);
	},
});
