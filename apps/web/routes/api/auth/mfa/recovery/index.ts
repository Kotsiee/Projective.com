import { define } from "@web/utils/state.ts";
import { invalidFields } from "@web/utils/service-response.ts";
import { authSubject, noteAuthOutcome, refuseIfThrottled } from "@features/auth/core/throttle.ts";
import { recoverySetCookie, toTwoStepResponse } from "@features/auth/core/two-step-respond.ts";
import { twoStepActor } from "@features/auth/core/two-step-signin.ts";
import { TwoStepRecoveryStartSchema } from "@projective/types/auth";
import { MfaBackendService } from "@server/services/auth/MfaBackendService.ts";

/**
 * `POST /api/auth/mfa/recovery` `{ password, captchaToken? }` → `{ ok, delivery }` — a signed-in
 * person who lost their authenticator proves their password; a six-digit code then goes to their
 * sign-in address (Decision #612 (A)). The sealed proof of the code rides an HttpOnly cookie scoped
 * to the recovery routes; the code itself is only ever in the email.
 *
 * Thin: validate, count the password against the `reauth` throttle (per account, IW-H3), delegate
 * to {@link MfaBackendService}.
 */
export const handler = define.handlers({
	async POST(ctx) {
		const parsed = TwoStepRecoveryStartSchema.safeParse(await ctx.req.json().catch(() => null));
		if (!parsed.success) return invalidFields(parsed.error.issues);

		const { actor } = twoStepActor(ctx);
		const subject = authSubject(ctx.req, ctx.info.remoteAddr, actor.userId || undefined);
		const refused = refuseIfThrottled(ctx.req, "reauth", subject);
		if (refused) return refused;

		const { result, sealed } = await MfaBackendService.startRecovery(actor, parsed.data);
		noteAuthOutcome("reauth", subject, result);
		const res = toTwoStepResponse(ctx.req, result);
		if (sealed) res.headers.append("set-cookie", recoverySetCookie(ctx.req, sealed));
		return res;
	},
});
