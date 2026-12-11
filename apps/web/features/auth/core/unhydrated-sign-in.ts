import { readRedirect, withRedirect } from "./redirect.ts";

/**
 * unhydrated-sign-in — the sign-in form's native submit, and what `/login` answers it with (PRD-C35).
 *
 * `CredentialsForm` is a `method="post"` form whose action is `/login`. Once the island has hydrated,
 * its submit handler cancels the native submit and signs in through `POST /api/auth/login`. Before
 * that (a slow network, a bundle that failed to load), pressing Sign in is the browser's own submit.
 * With no method that was a GET, which put the identifier and the password in the address bar, the
 * history, the server's access log and any later `Referer`. A POST keeps them in the body, and the
 * answer below never reads it: signing in needs a Turnstile token only the island can take
 * (Decision #447), so the post can only be sent back to `/login` with a notice. The `303` carries the
 * return path and the notice code, never the identifier.
 */

// #region Notice
/** The `/login?notice=` code for a sign-in posted before the page had loaded its scripts. */
export const NOT_LOADED_NOTICE = "not_loaded";
// #endregion

// #region Form and answer
/** Where the sign-in form posts when the island has not hydrated: `/login`, keeping the return path. */
export function credentialsFormAction(redirectTo: string): string {
	return withRedirect("/login", redirectTo);
}

/** The `/login` address a native sign-in post is sent back to: the notice and the sanitised return path. */
export function unhydratedSignInLocation(url: URL): string {
	return withRedirect(`/login?notice=${NOT_LOADED_NOTICE}`, readRedirect(url.searchParams));
}

/**
 * `POST /login`'s answer: a `303` to {@link unhydratedSignInLocation}, never cached. The body is
 * never read, so the password reaches nothing beyond this request. It is not cancelled either: the
 * dev server's Node request adapter crashes the process when a body it is still feeding is cancelled.
 */
export function unhydratedSignInAnswer(req: Request): Response {
	return new Response(null, {
		status: 303,
		headers: {
			location: unhydratedSignInLocation(new URL(req.url)),
			"cache-control": "private, no-store",
		},
	});
}
// #endregion
