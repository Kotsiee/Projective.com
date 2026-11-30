import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { invalidFields } from "@web/utils/service-response.ts";
import { toTwoStepResponse } from "@features/auth/core/two-step-respond.ts";
import { TwoStepEnrollInputSchema } from "@projective/types/auth";
import { MfaBackendService } from "@server/services/auth/MfaBackendService.ts";

/**
 * `POST /api/auth/mfa/enroll` `{ name }` → `{ ok, factorId, qrCode, secret, uri }` — start adding an
 * authenticator app. The QR code and the secret are shown once; the person confirms with a code
 * (`POST /api/auth/mfa/verify`), which turns two-step verification on.
 *
 * Thin: validate the name, delegate to {@link MfaBackendService} (GoTrue, under the person's own
 * token). Refusals: `name` taken (422), too many authenticators (409), signed out (401).
 */
export const handler = define.handlers({
	async POST(ctx) {
		const parsed = TwoStepEnrollInputSchema.safeParse(await ctx.req.json().catch(() => null));
		if (!parsed.success) return invalidFields(parsed.error.issues);
		return toTwoStepResponse(ctx.req, await MfaBackendService.enroll(readActor(ctx), parsed.data));
	},
});
