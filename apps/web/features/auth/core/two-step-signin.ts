import type { UserContext } from "@projective/types/auth";
import type { SessionTokens } from "@server/services/ServiceResult.ts";
import { actorFrom, type ReadActor } from "@server/services/read-actor.ts";
import { isSecureRequest, readCookies } from "@web/utils/auth-cookies.ts";
import { decodeAccessClaims, resolveTokenContext } from "@web/utils/user-context.ts";
import { readActor, type SessionContext } from "@web/utils/api-session.ts";
import { withRedirect } from "./redirect.ts";

/**
 * two-step-signin — the code step at sign-in (Decision #612 (C)).
 *
 * A person who uses two-step verification is asked for the code after the password, or after
 * Google, BEFORE any page or `/api/*` route serves them. So the `aal1` session GoTrue mints for them
 * is never a session here at all: instead of the `sb-*` cookies it is HELD in one HttpOnly,
 * `SameSite=Strict` cookie that only `/api/auth/mfa/*` receives (`Path=/api/auth/mfa`, ten minutes).
 * The code step reads the factors and verifies the code under that held session; a right code
 * returns the `aal2` session, whose cookies are minted then, and the hold is dropped. A page or
 * route never sees an `aal1` token for such a person, so nothing else needs a gate.
 *
 * Whether a freshly minted session must be held is read off its own claims: the access-token hook's
 * `twoStep` fact (a verified factor exists) on a token that is not `aal2` yet.
 */

// #region Constants
/** The cookie that holds a session awaiting its code. */
export const TWO_STEP_PENDING_COOKIE = "pj_two_step_pending";

/** Only the factor routes receive it (the recovery routes sit under the same path). */
const PENDING_PATH = "/api/auth/mfa";

/** How long a held session waits for its code, in seconds. */
export const TWO_STEP_PENDING_TTL_SECONDS = 10 * 60;

/** Where the code step lives. */
export const TWO_STEP_STEP = "two-step";
// #endregion

// #region Decision
/** Whether a session GoTrue just minted must give its code before it becomes a session. */
export function needsTwoStep(accessToken: string | undefined): boolean {
	const claims = decodeAccessClaims(accessToken);
	if (!claims) return false;
	const active = claims.app_metadata?.active_context as { twoStep?: unknown } | undefined;
	return active?.twoStep === true && claims.aal !== "aal2";
}

/**
 * Whether a session the app ALREADY holds must still give its code: one signed in before its owner
 * turned two-step verification on elsewhere. GoTrue signs those out at their next refresh; until
 * then the dashboard guard sends them to the code step. Chrome-level: the hook's `twoStep` fact and
 * GoTrue's explicit `aal1`.
 */
export function owesTwoStep(context: UserContext | null | undefined): boolean {
	return context?.twoStep === true && context.aal === "aal1";
}

/** The code step's address, carrying where to go after. */
export function twoStepHref(redirectTo: string): string {
	return withRedirect(`/login?step=${TWO_STEP_STEP}`, redirectTo);
}
// #endregion

// #region The held session
function b64url(text: string): string {
	return btoa(String.fromCharCode(...new TextEncoder().encode(text)))
		.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(value: string): string | null {
	try {
		const raw = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
		return new TextDecoder().decode(Uint8Array.from(raw, (c) => c.charCodeAt(0)));
	} catch {
		return null;
	}
}

function pendingAttributes(req: Request, maxAge: number): string {
	const base = `Path=${PENDING_PATH}; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`;
	return isSecureRequest(req) ? `${base}; Secure` : base;
}

/** The `Set-Cookie` that holds `session` until its code is given. */
export function holdSessionCookie(req: Request, session: SessionTokens): string {
	const value = b64url(JSON.stringify({
		a: session.accessToken,
		r: session.refreshToken,
		...(session.expiresIn === undefined ? {} : { e: session.expiresIn }),
		...(session.remember === undefined ? {} : { m: session.remember }),
	}));
	return `${TWO_STEP_PENDING_COOKIE}=${value}; ${
		pendingAttributes(req, TWO_STEP_PENDING_TTL_SECONDS)
	}`;
}

/** The `Set-Cookie` that drops the hold (the code was given, or the session is gone). */
export function releaseSessionCookie(req: Request): string {
	return `${TWO_STEP_PENDING_COOKIE}=; ${pendingAttributes(req, 0)}`;
}

/** The held session a request carries, or `null`. */
export function readHeldSession(req: Request): SessionTokens | null {
	const raw = readCookies(req)[TWO_STEP_PENDING_COOKIE];
	const json = raw ? fromB64url(raw) : null;
	if (!json) return null;
	try {
		const parsed = JSON.parse(json) as { a?: unknown; r?: unknown; e?: unknown; m?: unknown };
		if (typeof parsed.a !== "string" || typeof parsed.r !== "string") return null;
		return {
			accessToken: parsed.a,
			refreshToken: parsed.r,
			...(typeof parsed.e === "number" ? { expiresIn: parsed.e } : {}),
			...(typeof parsed.m === "boolean" ? { remember: parsed.m } : {}),
		};
	} catch {
		return null;
	}
}

/**
 * Who a `/api/auth/mfa/*` request acts as: the held session when there is one (a sign-in waiting
 * for its code), else the request's own session. GoTrue verifies whichever token it is handed.
 */
export function twoStepActor(
	ctx: SessionContext,
): { actor: ReadActor; held: SessionTokens | null } {
	const held = readHeldSession(ctx.req);
	if (!held) return { actor: readActor(ctx), held: null };
	return { actor: actorFrom(resolveTokenContext(held.accessToken), held.accessToken), held };
}
// #endregion
