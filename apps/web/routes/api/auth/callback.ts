import { define } from "@web/utils/state.ts";
import { readRedirect, withRedirect } from "@features/auth/core/redirect.ts";
import { joinCompletionTarget } from "@features/auth/core/auth-routing.ts";
import { oauthStoreCookies, readCookies, sessionSetCookies } from "@web/utils/auth-cookies.ts";
import { AuthBackendService } from "@server/services/auth/AuthBackendService.ts";
import {
	holdSessionCookie,
	needsTwoStep,
	twoStepHref,
} from "@features/auth/core/two-step-signin.ts";

/**
 * A connect started from Settings → Account (`/api/user/identities/link/[provider]`) is already signed
 * in, so a failure returns there with `?connect=failed` instead of to the sign-in page.
 */
function failedLinkTarget(redirectTo: string): string | null {
	return redirectTo.startsWith("/settings/account")
		? "/settings/account?connect=failed#connected-accounts"
		: null;
}

/** A 303 redirect with optional `Set-Cookie`s. */
function redirect(location: string, cookies: string[] = []): Response {
	const res = new Response(null, { status: 303, headers: { location } });
	for (const cookie of cookies) res.headers.append("set-cookie", cookie);
	return res;
}

/**
 * `GET /api/auth/callback` — the OAuth return leg. Google → GoTrue redirect here with a `code`; the
 * fat {@link AuthBackendService} exchanges it (using the round-tripped PKCE verifier from cookies)
 * for a session. On success we mint the `sb-*` session cookies and route:
 *  - a **new** Google identity (no Projective profile yet) → `/join?oauth=google` to finish onboarding
 *    (they're already authenticated, so `/join` pre-fills from the new session's claims and completes
 *    via `complete_onboarding`; no name or email rides the URL);
 *  - an **existing** user → their captured return path.
 * The spent verifier cookie is always cleared. Failures land on `/login?notice=oauth_failed`.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const redirectTo = readRedirect(ctx.url.searchParams);
		const code = ctx.url.searchParams.get("code");
		const oauthError = ctx.url.searchParams.get("error_description") ??
			ctx.url.searchParams.get("error");

		if (oauthError || !code) {
			return redirect(
				failedLinkTarget(redirectTo) ?? withRedirect("/login?notice=oauth_failed", redirectTo),
			);
		}

		const result = await AuthBackendService.exchangeOAuthCode({
			code,
			cookies: readCookies(ctx.req),
		});
		// Clear the spent verifier cookie(s) regardless of outcome.
		const clearVerifier = oauthStoreCookies(ctx.req, result.store.diff(), 0);

		if (result.error || !result.session) {
			return redirect(
				failedLinkTarget(redirectTo) ?? withRedirect("/login?notice=oauth_failed", redirectTo),
				clearVerifier,
			);
		}

		// A person who uses two-step verification gives the code before Google's session becomes one
		// (Decision #612 (C)): the session is held for the code step, which then returns to redirectTo.
		if (needsTwoStep(result.session.accessToken)) {
			return redirect(twoStepHref(redirectTo), [
				...clearVerifier,
				holdSessionCookie(ctx.req, result.session),
			]);
		}

		const cookies = [...clearVerifier, ...sessionSetCookies(ctx.req, result.session)];

		if (result.isNewUser) {
			// Through the shared builder, because this is not the only place that address gets built:
			// the dashboard guard sends the same identity back here if they abandon the form, and two
			// hand-rolled copies of one URL is how the `oauth` marker goes missing from one of them.
			return redirect(joinCompletionTarget({ provider: "google" }, redirectTo), cookies);
		}

		return redirect(redirectTo, cookies);
	},
});
