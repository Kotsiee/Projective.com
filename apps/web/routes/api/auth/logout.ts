import { define } from "@web/utils/state.ts";
import { readCookies, SB_ACCESS_COOKIE, sessionClearCookies } from "@web/utils/auth-cookies.ts";
import { AuthBackendService } from "@server/services/auth/AuthBackendService.ts";
import { authSubject, refuseIfThrottled } from "@features/auth/core/throttle.ts";
import { UserBackendService } from "@server/services/user/UserBackendService.ts";
import { SessionGuardService } from "@server/services/auth/session-guard.ts";

/**
 * `POST /api/auth/logout` — end the session.
 *
 * The client {@link AuthService}.logout() posts here, then applies its route-aware redirect. This thin
 * route lifts the access token from the HttpOnly `sb-access-token` cookie, delegates to the fat
 * {@link AuthBackendService} for a best-effort GoTrue revocation, and — unconditionally — clears both
 * `sb-*` session cookies. Cookie clearing is the authoritative sign-out: once the browser can no longer
 * present a session, the `(dashboard)` guard bounces and every RLS-scoped read is denied. Always 200,
 * even if revocation failed, so the UI can proceed to redirect without a dead-end.
 *
 * The sensitive-action guard's held "this session is live" answer goes too (`SessionGuardService`,
 * MFA2), so the token cannot ride a cached answer through a sensitive route after sign-out.
 */
export const handler = define.handlers({
	async POST(ctx) {
		const accessToken = readCookies(ctx.req)[SB_ACCESS_COOKIE];
		// A throttled sign-out skips only the GoTrue revocation; the cookies below still clear.
		if (!refuseIfThrottled(ctx.req, "logout", authSubject(ctx.req, ctx.info.remoteAddr))) {
			await AuthBackendService.signOut({ accessToken });
		}
		await SessionGuardService.forget(accessToken);

		// The server's remembered header identity goes too (only a verified session names a user).
		const userId = ctx.state.isAuthenticated ? ctx.state.userContext?.userId : null;
		if (userId) UserBackendService.forgetShellIdentity(userId);

		const res = Response.json({ ok: true }, { status: 200 });
		for (const cookie of sessionClearCookies(ctx.req)) res.headers.append("set-cookie", cookie);
		return res;
	},
});
