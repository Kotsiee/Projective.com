import type { ServiceResult } from "@server/services/ServiceResult.ts";
import { isSecureRequest, readCookies, sessionSetCookies } from "@web/utils/auth-cookies.ts";
import { RECOVERY_CODE_TTL_SECONDS } from "@server/services/auth/mfa-recovery.ts";

/**
 * two-step-respond — the `/api/auth/mfa/*` routes' answers (Decision #336, ruling I3 (a); #612).
 *
 * The flat envelope every app route answers (`{ ok, message, errors, ...data }`), plus two things
 * only these routes carry:
 *
 * - **`stepUp: true`** on a `401` that asks the caller to verify a code first, top-level so an
 *   island can test it without digging; it opens the `StepUpDialog` and retries once;
 * - **the re-issued session**: a verified code returns the `aal2` session GoTrue minted, and its
 *   cookies ride this response, so the very next request carries the stronger token.
 */

// #region Answer
/** Map a service outcome onto the two-step answer; mints session cookies when it carries a session. */
export function toTwoStepResponse<T extends object>(
	req: Request,
	result: ServiceResult<T>,
): Response {
	const body = {
		ok: result.ok,
		message: result.message,
		errors: result.errors,
		...(result.details?.stepUp === true ? { stepUp: true } : {}),
		...(typeof result.details?.retryAt === "string" ? { retryAt: result.details.retryAt } : {}),
		...(result.data ?? {}),
	};
	const res = Response.json(body, { status: result.status });
	if (result.session) {
		for (const cookie of sessionSetCookies(req, result.session)) {
			res.headers.append("set-cookie", cookie);
		}
	}
	return res;
}
// #endregion

// #region Recovery cookie
/**
 * The sealed recovery-code proof (`mfa-recovery.ts`): HttpOnly, `SameSite=Strict`, sent only to the
 * recovery routes, and gone after ten minutes. It holds the account, the expiry and an HMAC — never
 * the code.
 */
export const TWO_STEP_RECOVERY_COOKIE = "pj_two_step_recovery";

const RECOVERY_PATH = "/api/auth/mfa/recovery";

function recoveryAttributes(req: Request, maxAge: number): string {
	const base = `Path=${RECOVERY_PATH}; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`;
	return isSecureRequest(req) ? `${base}; Secure` : base;
}

/** The `Set-Cookie` that keeps a freshly sealed proof. */
export function recoverySetCookie(req: Request, sealed: string): string {
	return `${TWO_STEP_RECOVERY_COOKIE}=${sealed}; ${
		recoveryAttributes(req, RECOVERY_CODE_TTL_SECONDS)
	}`;
}

/** The `Set-Cookie` that drops it (a used code is gone). */
export function recoveryClearCookie(req: Request): string {
	return `${TWO_STEP_RECOVERY_COOKIE}=; ${recoveryAttributes(req, 0)}`;
}

/** The proof the request carries, if any. */
export function readRecoveryCookie(req: Request): string | undefined {
	return readCookies(req)[TWO_STEP_RECOVERY_COOKIE] || undefined;
}
// #endregion
