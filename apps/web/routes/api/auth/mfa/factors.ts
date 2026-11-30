import { define } from "@web/utils/state.ts";
import { readUserSession } from "@web/utils/api-session.ts";
import { resolveTokenContext } from "@web/utils/user-context.ts";
import { requestAal } from "@web/utils/aal.ts";
import { toTwoStepResponse } from "@features/auth/core/two-step-respond.ts";
import { twoStepActor } from "@features/auth/core/two-step-signin.ts";
import { MfaBackendService } from "@server/services/auth/MfaBackendService.ts";

/**
 * `GET /api/auth/mfa/factors` → `{ ok, factors, aal }` — the signed-in person's authenticators
 * (verified first) and the calling session's assurance level (Decision #336, ruling I3 (a)).
 *
 * Thin: resolve the actor — the sign-in waiting for its code (the held session) first, else the
 * request's session — and delegate to {@link MfaBackendService}, which asks GoTrue under that token.
 * `401` when signed out; `503` when the auth backend is not live.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const { actor, held } = twoStepActor(ctx);
		const context = held ? resolveTokenContext(held.accessToken) : readUserSession(ctx).context;
		const aal = requestAal(ctx.req, context);
		return toTwoStepResponse(ctx.req, await MfaBackendService.state(actor, aal));
	},
});
