import { define } from "@web/utils/state.ts";
import { invalidFields } from "@web/utils/service-response.ts";
import { authSubject, noteAuthOutcome, refuseIfThrottled } from "@features/auth/core/throttle.ts";
import {
	readRecoveryCookie,
	recoveryClearCookie,
	toTwoStepResponse,
} from "@features/auth/core/two-step-respond.ts";
import { twoStepActor } from "@features/auth/core/two-step-signin.ts";
import { TwoStepRecoveryConfirmSchema } from "@projective/types/auth";
import { MfaBackendService } from "@server/services/auth/MfaBackendService.ts";

/**
 * `POST /api/auth/mfa/recovery/confirm` `{ code }` → `{ ok, requested }` — the code from the
 * recovery email. A right code (checked against the sealed cookie) records the reset request for an
 * operator, and the cookie is dropped (Decision #612 (A)). Wrong (422), expired (410), none asked
 * for (409).
 *
 * Thin: validate, count the attempt against the `two_step` throttle (every wrong code per account),
 * delegate to {@link MfaBackendService}.
 */
export const handler = define.handlers({
	async POST(ctx) {
		const parsed = TwoStepRecoveryConfirmSchema.safeParse(await ctx.req.json().catch(() => null));
		if (!parsed.success) return invalidFields(parsed.error.issues);

		const { actor } = twoStepActor(ctx);
		const subject = authSubject(ctx.req, ctx.info.remoteAddr, actor.userId || undefined);
		const refused = refuseIfThrottled(ctx.req, "two_step", subject);
		if (refused) return refused;

		const result = await MfaBackendService.confirmRecovery(
			actor,
			parsed.data.code,
			readRecoveryCookie(ctx.req),
		);
		noteAuthOutcome("two_step", subject, result);
		const res = toTwoStepResponse(ctx.req, result);
		if (result.ok || result.status === 410) {
			res.headers.append("set-cookie", recoveryClearCookie(ctx.req));
		}
		return res;
	},
});
