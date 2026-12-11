import { withRedirect } from "@features/auth/core/redirect.ts";

/**
 * project-read-failure — telling a project read that FAILED apart from a project that is not there
 * (PRD-B8, found by LD1, Decision #495).
 *
 * Under a live gate a projects read answers from the database or refuses: `401` when the session was
 * refused, `503` when the database did not answer (`liveRead`'s `refused` road). Neither says
 * anything about the engagement, so neither may be read as a miss. A page that bounced either to
 * `/projects?notice=project-not-found`, or drew "Project not found", told somebody whose project
 * is perfectly fine that it does not exist.
 *
 * A miss stays a miss: `404` (no such engagement, or one the viewer may not see — the read cannot
 * tell those apart, on purpose) and `403` keep the existing "does not exist" answer.
 *
 * Pure: no DOM, no services, so every rule here is unit-tested (`project-read-failure.test.ts`).
 */

// #region Contract
/** Why a project read failed, as the service answered it. */
export interface ProjectReadFailure {
	/** The read's status: `401` (session refused), `429` (rate-limited) or a `5xx`. */
	status: number;
	/** The service's own sentence for it. */
	message: string;
}

/** The one way forward a failed read offers: sign in again, or try the same address again. */
export interface ProjectReadFailureAction {
	href: string;
	label: string;
}

/** A failure as a page draws it: what happened, and the way forward. */
export interface ProjectReadFailureView extends ProjectReadFailure {
	action: ProjectReadFailureAction;
}

/** The sentence for a failed read that carried no message of its own. */
export const PROJECT_READ_FAILED = "This project can't be loaded right now — please try again.";

/** The heading a failed read is drawn under — never "Project not found". */
export const PROJECT_READ_FAILED_TITLE = "This project can't be loaded";
// #endregion

// #region Rules
/** Whether a status reports a read that failed, rather than an answer about the engagement. */
export function isReadFailureStatus(status: number): boolean {
	return status === 401 || status === 429 || status >= 500;
}

/**
 * The failure a service result reports, or `null` when the read answered (found, or a real miss).
 * A refusal with no status is a failure too: the read did not answer, so it proves nothing.
 */
export function readFailureOf(
	res: { ok: boolean; status?: number; message?: string },
): ProjectReadFailure | null {
	if (res.ok) return null;
	const status = res.status ?? 0;
	if (status !== 0 && !isReadFailureStatus(status)) return null;
	return {
		status: status === 0 ? 503 : status,
		message: res.message?.trim() || PROJECT_READ_FAILED,
	};
}

/**
 * The way forward from a failed read at `path` (the page's own path and query): a refused session
 * signs in again and comes straight back; anything else tries the same address again.
 */
export function readFailureAction(
	failure: ProjectReadFailure,
	path: string,
): ProjectReadFailureAction {
	return failure.status === 401
		? { href: withRedirect("/login", path), label: "Sign in again" }
		: { href: path, label: "Try again" };
}

/** {@link ProjectReadFailure} with its way forward, ready for a page's data. */
export function readFailureView(
	failure: ProjectReadFailure,
	path: string,
): ProjectReadFailureView {
	return { ...failure, action: readFailureAction(failure, path) };
}
// #endregion
