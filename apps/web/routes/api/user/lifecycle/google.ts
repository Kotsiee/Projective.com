import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { readCookies } from "@web/utils/auth-cookies.ts";
import { ERASURE_NONCE_COOKIE, erasureNonceCookie } from "@features/auth/core/one-tap.ts";
import { AuthBackendService } from "@server/services/auth/AuthBackendService.ts";

/**
 * `GET /api/user/lifecycle/google` → `{ ok, clientId, nonce }` — begins the Google sign-in an account
 * that only signs in with Google confirms an erasure with (Decision #743). The Settings dialog hands
 * Google the client id and the HASHED nonce; the raw nonce stays in an `HttpOnly` cookie scoped to
 * `/api/user/lifecycle`, whose `POST` reads it back with the ID token and clears it. A nonce still
 * fresh is reused, as One Tap's is (`AuthBackendService.beginGoogleOneTap`, the same rules).
 *
 * `401` for a guest; `404` while Google sign-in is off (stub or mock auth, or no
 * `GOOGLE_ONE_TAP_CLIENT_ID`), so the dialog says to confirm another way rather than open nothing.
 */
export const handler = define.handlers({
	async GET(ctx) {
		if (!readActor(ctx).userId) {
			return Response.json({ ok: false, message: "Sign in to manage your account." }, {
				status: 401,
			});
		}
		const clientId = AuthBackendService.googleOneTapClientId();
		const begun = clientId
			? await AuthBackendService.beginGoogleOneTap({
				cookieValue: readCookies(ctx.req)[ERASURE_NONCE_COOKIE],
			})
			: null;
		if (!clientId || !begun) {
			return Response.json(
				{ ok: false, message: "Google sign-in isn't available here." },
				{ status: 404 },
			);
		}
		const res = Response.json({ ok: true, clientId, nonce: begun.nonce }, {
			headers: { "cache-control": "no-store" },
		});
		if (begun.cookie) {
			res.headers.append(
				"set-cookie",
				erasureNonceCookie(ctx.req, begun.cookie.value, begun.cookie.maxAge),
			);
		}
		return res;
	},
});
