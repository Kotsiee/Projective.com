import { z } from "zod";
import { MAX_CREDENTIAL_LENGTH } from "@server/services/auth/one-tap.ts";
import { isSecureRequest } from "@web/utils/auth-cookies.ts";
import { joinCompletionTarget } from "./auth-routing.ts";
import { twoStepHref } from "./two-step-signin.ts";
import type { OneTapConfig } from "./gis-js.ts";

/**
 * one-tap — the `/login` and `/join` pages' and `/api/auth/oauth/one-tap`'s side of Google One Tap.
 * Server-only: the islands import the client half (`gis-js.ts`, `components/GoogleOneTap.tsx`).
 *
 * Three decisions live here as pure functions, so the route and page handlers stay HTTP plumbing:
 * where the prompt may show ({@link oneTapConfigFor}), where an exchanged credential lands
 * ({@link oneTapLanding}, the PKCE callback's own three answers), and the nonce cookie's shape. The
 * nonce rules themselves are the service's (`@server/services/auth/one-tap.ts`).
 */

// #region Prompt placement
/** What a page knows about the request when it decides whether to offer One Tap. */
export interface OneTapPageFacts {
	/** `AuthBackendService.googleOneTapClientId()`: `null` when One Tap is off here. */
	clientId: string | null;
	/** The global middleware's VERIFIED answer. */
	isAuthenticated: boolean;
	page: "login" | "join";
	/** `/join?complete=owner|terms`: a signed-in completion state. */
	complete?: "owner" | "terms" | null;
	/** `/login?step=two-step`: a held session mid sign-in (Decision #612 (C)). */
	step?: "two-step" | null;
	/** `/join` with the server's under-13 lock cookie (Decision #208). */
	ageLocked?: boolean;
}

/**
 * The One Tap config a page hands its island, or `null` for no prompt.
 *
 * Only a signed-out guest is offered it, and only on `/login` (worded "Sign in") and `/join`
 * (worded "Sign up"). Never a signed-in person, never `/join`'s two completion states (both signed
 * in), never the two-step code step (the password or Google was already right), never under the
 * under-13 lock, and never where One Tap is off. The enterprise path is the island's to refuse: on
 * `/join` the account type can change after the page loads, and on `/login` the SSO panel opens in
 * place, so both islands withdraw the prompt live.
 */
export function oneTapConfigFor(facts: OneTapPageFacts): OneTapConfig | null {
	if (!facts.clientId || facts.isAuthenticated) return null;
	if (facts.complete || facts.step || facts.ageLocked) return null;
	return { clientId: facts.clientId, context: facts.page === "join" ? "signup" : "signin" };
}
// #endregion

// #region Landing
/**
 * Where an exchanged One Tap credential lands: the same three answers the PKCE callback gives
 * (`routes/api/auth/callback.ts`). A person who uses two-step verification gives the code first;
 * a new identity finishes on `/join?oauth=google`, whose pre-fill `/join` reads from the session's
 * own verified claims, never the URL; anyone else goes to the sanitised return path.
 */
export function oneTapLanding(
	outcome: { isNewUser: boolean; twoStep: boolean },
	redirectTo: string,
): string {
	if (outcome.twoStep) return twoStepHref(redirectTo);
	if (outcome.isNewUser) return joinCompletionTarget({ provider: "google" }, redirectTo);
	return redirectTo;
}
// #endregion

// #region Request
/** `POST /api/auth/oauth/one-tap`'s body: the ID token Google handed the page, and the return path. */
export const OneTapExchangeSchema = z.object({
	credential: z.string().min(1).max(MAX_CREDENTIAL_LENGTH),
	redirectTo: z.string().max(2048).optional(),
});
// #endregion

// #region Nonce cookie
/**
 * The raw nonce's cookie. `HttpOnly`, so page script never reads it; scoped to the one route that
 * mints and spends it; `SameSite=Strict`, because only that route's same-origin fetches send it.
 */
export const ONE_TAP_NONCE_COOKIE = "pj_one_tap_nonce";
const NONCE_COOKIE_PATH = "/api/auth/oauth/one-tap";

/**
 * The erasure confirmation's own nonce cookie (Decision #743): a Google-only account confirms an
 * erasure by signing in with Google again from Settings, so the nonce lives beside
 * `/api/user/lifecycle` (its `GET /google` mints it, its `POST` spends it), apart from One Tap's.
 */
export const ERASURE_NONCE_COOKIE = "pj_erasure_nonce";
const ERASURE_NONCE_COOKIE_PATH = "/api/user/lifecycle";

function nonceCookie(
	req: Request,
	name: string,
	path: string,
	value: string,
	maxAge: number,
): string {
	const base = `${name}=${
		encodeURIComponent(value)
	}; Path=${path}; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`;
	return isSecureRequest(req) ? `${base}; Secure` : base;
}

/** The `Set-Cookie` that stores a nonce cookie value for `maxAge` seconds (`0` clears it). */
export function oneTapNonceCookie(req: Request, value: string, maxAge: number): string {
	return nonceCookie(req, ONE_TAP_NONCE_COOKIE, NONCE_COOKIE_PATH, value, maxAge);
}

/** The `Set-Cookie` that spends the nonce: cleared after every exchange, refused or not. */
export function oneTapNonceClearCookie(req: Request): string {
	return oneTapNonceCookie(req, "", 0);
}

/** {@link oneTapNonceCookie} for the erasure confirmation's nonce ({@link ERASURE_NONCE_COOKIE}). */
export function erasureNonceCookie(req: Request, value: string, maxAge: number): string {
	return nonceCookie(req, ERASURE_NONCE_COOKIE, ERASURE_NONCE_COOKIE_PATH, value, maxAge);
}

/** The `Set-Cookie` that spends the erasure confirmation's nonce, refused or not. */
export function erasureNonceClearCookie(req: Request): string {
	return erasureNonceCookie(req, "", 0);
}
// #endregion
