import { define } from "@web/utils/state.ts";
import { invalidFields } from "@web/utils/service-response.ts";
import { authSubject, noteAuthOutcome, refuseIfThrottled } from "@features/auth/core/throttle.ts";
import { toTwoStepResponse } from "@features/auth/core/two-step-respond.ts";
import { releaseSessionCookie, twoStepActor } from "@features/auth/core/two-step-signin.ts";
import { TwoStepVerifyInputSchema } from "@projective/types/auth";
import { MfaBackendService } from "@server/services/auth/MfaBackendService.ts";

/**
 * `POST /api/auth/mfa/verify` `{ factorId, code }` → `{ ok, verified }` — one authenticator code.
 * The same call confirms an authenticator being added, answers the sign-in code step, and steps a
 * session up before a sensitive action (Decision #336, ruling I3; Decision #612).
 *
 * Thin: validate, count the attempt against the `two_step` throttle (per client address, and every
 * wrong code per account, IW-H3), delegate to {@link MfaBackendService}. A right code returns the
 * `aal2` session GoTrue minted, and its cookies ride this response (re-issued on the spot). At
 * sign-in the code is verified under the HELD session (`two-step-signin.ts`): a right code mints the
 * session cookies for the first time, keeping the sign-in's "Keep me signed in", and drops the hold.
 */
export const handler = define.handlers({
	async POST(ctx) {
		const parsed = TwoStepVerifyInputSchema.safeParse(await ctx.req.json().catch(() => null));
		if (!parsed.success) return invalidFields(parsed.error.issues);

		const { actor, held } = twoStepActor(ctx);
		const subject = authSubject(ctx.req, ctx.info.remoteAddr, actor.userId || undefined);
		const refused = refuseIfThrottled(ctx.req, "two_step", subject);
		if (refused) return refused;

		const result = await MfaBackendService.verify(actor, parsed.data);
		noteAuthOutcome("two_step", subject, result);
		if (!held || !result.ok || !result.session) return toTwoStepResponse(ctx.req, result);
		const res = toTwoStepResponse(ctx.req, {
			...result,
			session: { ...result.session, remember: held.remember },
		});
		res.headers.append("set-cookie", releaseSessionCookie(ctx.req));
		return res;
	},
});
