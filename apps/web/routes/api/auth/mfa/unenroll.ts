import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { invalidFields } from "@web/utils/service-response.ts";
import { toTwoStepResponse } from "@features/auth/core/two-step-respond.ts";
import { TwoStepUnenrollInputSchema } from "@projective/types/auth";
import { MfaBackendService } from "@server/services/auth/MfaBackendService.ts";

/**
 * `POST /api/auth/mfa/unenroll` `{ factorId }` → `{ ok, factors }` — remove one authenticator.
 *
 * A verified authenticator can only be removed from an `aal2` session; GoTrue enforces it, and its
 * refusal is answered `401 { stepUp: true }`: the island opens the `StepUpDialog`, then retries once.
 * Thin: validate, delegate to {@link MfaBackendService}.
 */
export const handler = define.handlers({
	async POST(ctx) {
		const parsed = TwoStepUnenrollInputSchema.safeParse(await ctx.req.json().catch(() => null));
		if (!parsed.success) return invalidFields(parsed.error.issues);
		return toTwoStepResponse(
			ctx.req,
			await MfaBackendService.unenroll(readActor(ctx), parsed.data.factorId),
		);
	},
});
