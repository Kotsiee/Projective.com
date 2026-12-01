import type { ServiceResult } from "@server/services/ServiceResult.ts";
import { pendingVerificationSetCookie, sessionSetCookies } from "@web/utils/auth-cookies.ts";
import { PENDING_VERIFICATION_TTL_SECONDS } from "@server/services/auth/AuthBackendService.ts";
import { renewSession } from "@web/utils/session.ts";
import type { AuthResult } from "../types/mod.ts";

/**
 * toAuthResponse — map a fat-service {@link ServiceResult} onto the auth API's `AuthResult` HTTP
 * body. This is the one place the thin `/api/auth/*` routes translate a transport-agnostic service
 * outcome into a `Response`: `ok`, the suggested status, any message/field-errors, and the success
 * payload (redirectTo / requiresVerification / verified) are folded into a single JSON body.
 *
 * When the service returns a `session` (a successful sign-in), its GoTrue tokens are minted into
 * HttpOnly `sb-*` session cookies here and kept OUT of the JSON body. The browser stores them from
 * the fetch response, so the island's subsequent `location.href` navigation is authenticated. The
 * request decides the cookies' `Secure` attribute and, on a renewal, their lifetime.
 */
export function toAuthResponse<T extends object>(
	req: Request,
	result: ServiceResult<T>,
): Response {
	const body: AuthResult = {
		ok: result.ok,
		message: result.message,
		errors: result.errors,
		...(result.data ?? {}),
	};
	const res = Response.json(body, { status: result.status });
	if (result.session) {
		for (const cookie of sessionSetCookies(req, result.session)) {
			res.headers.append("set-cookie", cookie);
		}
	}
	if (result.pendingVerification) {
		res.headers.append(
			"set-cookie",
			pendingVerificationSetCookie(
				req,
				result.pendingVerification,
				PENDING_VERIFICATION_TTL_SECONDS,
			),
		);
	}
	return res;
}

/**
 * toReissuedAuthResponse — {@link toAuthResponse} for a write that changed the caller's OWN token
 * claims: a `/join` completion by someone already signed in (an OAuth sign-up's profile, a
 * profile-less owner's, a re-acceptance of the terms). The write turns `onboarded`, the persona and
 * `termsDue` over in the database, while the token in the browser still carries what the access-token
 * hook stamped before it: no persona at all, which the shell reads as a client's (Decision #666).
 *
 * A success is answered with the session re-issued server-side, as every claim-changing write is
 * (Decision #193): {@link renewSession} spends the refresh cookie, GoTrue's refresh grant re-runs the
 * hook, and the rotated cookies ride this response, so the first page after `/join` is drawn from the
 * new claims wherever it is. A failed renewal keeps the old cookies and answers `claimsStale: true`;
 * the dashboard guard's own renewal of a stale `onboarded: false` stays the backstop. A refusal, or a
 * result that carries a session of its own, is answered exactly as {@link toAuthResponse} answers it.
 */
export async function toReissuedAuthResponse<T extends object>(
	req: Request,
	result: ServiceResult<T>,
): Promise<Response> {
	if (!result.ok || result.session) return toAuthResponse(req, result);
	const renewed = await renewSession(req);
	const res = toAuthResponse(req, {
		...result,
		data: { ...result.data, claimsStale: renewed === null } as T,
	});
	for (const cookie of renewed?.setCookies ?? []) res.headers.append("set-cookie", cookie);
	return res;
}
