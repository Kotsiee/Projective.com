import { define } from "@web/utils/state.ts";
import { safeRedirect } from "@features/auth/core/redirect.ts";
import { toAuthResponse } from "@features/auth/core/respond.ts";
import { authSubject, noteAuthOutcome, refuseIfThrottled } from "@features/auth/core/throttle.ts";
import { holdSessionCookie, needsTwoStep } from "@features/auth/core/two-step-signin.ts";
import {
	ONE_TAP_NONCE_COOKIE,
	OneTapExchangeSchema,
	oneTapLanding,
	oneTapNonceClearCookie,
	oneTapNonceCookie,
} from "@features/auth/core/one-tap.ts";
import { fieldErrors } from "@features/auth/core/schema.ts";
import { readCookies } from "@web/utils/auth-cookies.ts";
import { decodeNonceCookie } from "@server/services/auth/one-tap.ts";
import { AuthBackendService } from "@server/services/auth/AuthBackendService.ts";
import { ok } from "@server/services/ServiceResult.ts";

/**
 * `/api/auth/oauth/one-tap` — Google One Tap (Google Identity Services, the ID-token grant). Thin:
 * the nonce and the exchange belong to the fat {@link AuthBackendService}; the landing is the pure
 * `oneTapLanding`.
 *
 * - **`GET`** begins a prompt: it answers the hashed nonce the `/login` or `/join` island hands
 *   Google, and keeps the raw nonce in an `HttpOnly` cookie scoped to this path. A nonce still fresh
 *   is reused, so every open tab signs against the same one. `404` while One Tap is off (stub or
 *   mock auth, or no `GOOGLE_ONE_TAP_CLIENT_ID`), so a prompt never begins against nothing.
 * - **`POST`** exchanges the ID token Google handed the page (`{ credential, redirectTo }`), with the
 *   raw nonce read back from the cookie, which is then cleared whatever the outcome. Success mints
 *   the `sb-*` session cookies (or HOLDS the session for the two-step code, Decision #612 (C)) and
 *   answers `{ ok: true, redirectTo }`: a returning account its sanitised return path, a new
 *   identity `/join?oauth=google`, whose pre-fill `/join` reads from the verified session. Counted by
 *   the `one_tap` throttle per client address. No Turnstile token: GoTrue's CAPTCHA never covers the
 *   ID-token grant, and the Google-signed token is the proof a person signed in, as on the PKCE path.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const begun = await AuthBackendService.beginGoogleOneTap({
			cookieValue: readCookies(ctx.req)[ONE_TAP_NONCE_COOKIE],
		});
		if (!begun) {
			return Response.json({ ok: false, message: "Not found." }, { status: 404 });
		}
		const res = Response.json({ ok: true, nonce: begun.nonce }, {
			headers: { "cache-control": "no-store" },
		});
		if (begun.cookie) {
			res.headers.append(
				"set-cookie",
				oneTapNonceCookie(ctx.req, begun.cookie.value, begun.cookie.maxAge),
			);
		}
		return res;
	},

	async POST(ctx) {
		const body = await ctx.req.json().catch(() => null);
		if (!body) {
			return Response.json({ ok: false, message: "Invalid request body." }, { status: 400 });
		}
		const parsed = OneTapExchangeSchema.safeParse(body);
		if (!parsed.success) {
			return Response.json({ ok: false, errors: fieldErrors(parsed.error) }, { status: 422 });
		}

		const subject = authSubject(ctx.req, ctx.info.remoteAddr);
		const refused = refuseIfThrottled(ctx.req, "one_tap", subject);
		if (refused) return refused;

		const redirectTo = safeRedirect(parsed.data.redirectTo);
		const nonce = decodeNonceCookie(readCookies(ctx.req)[ONE_TAP_NONCE_COOKIE], Date.now());
		const result = await AuthBackendService.exchangeGoogleIdToken({
			credential: parsed.data.credential,
			nonce: nonce?.raw ?? null,
		});
		noteAuthOutcome("one_tap", subject, result);

		if (!result.ok || !result.session || !result.data) {
			const res = toAuthResponse(ctx.req, result);
			res.headers.append("set-cookie", oneTapNonceClearCookie(ctx.req));
			return res;
		}

		const twoStep = needsTwoStep(result.session.accessToken);
		const landing = oneTapLanding({ isNewUser: result.data.isNewUser, twoStep }, redirectTo);
		// The held session must not also be minted as a live one, so the two-step answer carries no
		// `session` for `toAuthResponse` to turn into cookies.
		const res = toAuthResponse(
			ctx.req,
			ok({ redirectTo: landing, ...(twoStep ? { twoStep: true } : {}) }, {
				session: twoStep ? undefined : result.session,
			}),
		);
		if (twoStep) res.headers.append("set-cookie", holdSessionCookie(ctx.req, result.session));
		res.headers.append("set-cookie", oneTapNonceClearCookie(ctx.req));
		return res;
	},
});
