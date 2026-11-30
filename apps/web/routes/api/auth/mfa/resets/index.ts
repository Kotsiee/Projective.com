import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { toTwoStepResponse } from "@features/auth/core/two-step-respond.ts";
import { MfaBackendService } from "@server/services/auth/MfaBackendService.ts";

/**
 * `GET /api/auth/mfa/resets` → `{ ok, requests }` — every open two-step reset request, for the
 * operator console (Decision #612 (A)). `security.list_mfa_reset_requests` refuses anyone but
 * `security.is_admin()` (403).
 */
export const handler = define.handlers({
	async GET(ctx) {
		return toTwoStepResponse(ctx.req, await MfaBackendService.listResetRequests(readActor(ctx)));
	},
});
