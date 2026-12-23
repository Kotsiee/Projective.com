import { JOIN_AGE_LOCK_COOKIE } from "@projective/types/auth";
import { SB_ACCESS_COOKIE } from "@web/utils/auth-cookies.ts";
import { decodeAccessClaims } from "@web/utils/user-context.ts";
import { signInPictureHref } from "@server/services/media/sign-in-picture-href.ts";
import { type OAuthPrefill, resolveJoinPrefill } from "./oauth.ts";

/** What `/join` reads off the request besides its URL: who is completing, and whether it is locked. */
export interface JoinPageIdentity {
	/** The federated identity to pre-fill, or `null` for the blank sign-up form. */
	prefill: OAuthPrefill | null;
	/** True when this browser session holds the server's under-13 lock (Decision #208). */
	ageLocked: boolean;
}

/**
 * Resolve `/join`'s identity facts from the request's cookies (IDENTITY LOW1 items 4 and 5).
 *
 * - The pre-fill is read from the VERIFIED session's own access token, never the query string; the
 *   `oauth=google` marker only asks for it ({@link resolveJoinPrefill}). An unverified cookie is not
 *   read at all, so `isAuthenticated` must be the global middleware's verified answer. Its picture is
 *   drawn from the platform's own address (`signInPictureHref`), like every other face.
 * - The age lock is the `pj_join_age_lock` cookie `/api/auth/join` sets on an under-13 refusal and
 *   honours on every later POST, so the page renders the minimum-age message in every tab of that
 *   browser session, not only the tab that was refused.
 */
export function resolveJoinPageIdentity(input: {
	params: URLSearchParams;
	cookies: Record<string, string>;
	isAuthenticated: boolean;
	simulated: boolean;
}): JoinPageIdentity {
	const claims = input.isAuthenticated ? decodeAccessClaims(input.cookies[SB_ACCESS_COOKIE]) : null;
	const prefill = resolveJoinPrefill(input.params, claims, input.simulated);
	return {
		prefill: prefill?.avatar ? { ...prefill, avatar: signInPictureHref(prefill.avatar) } : prefill,
		ageLocked: input.cookies[JOIN_AGE_LOCK_COOKIE] === "1",
	};
}
