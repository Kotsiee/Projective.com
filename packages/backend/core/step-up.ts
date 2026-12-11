import {
	STEP_UP_COPY,
	STEP_UP_SQLSTATE,
	type StepUpAskReason,
	StepUpReason,
} from "@projective/types/auth";
import { lastProvedAt, type SessionAssurance } from "./access-token.ts";

/**
 * step-up — the sensitive-action guard's two halves that need no I/O (IDENTITY MFA2, Decision #729):
 * reading `security.fn_assert_step_up`'s refusal off a PostgREST error, and the route's own copy of
 * that function's rule, decided from a verified token's claims.
 *
 * One answer, wherever it was refused: a service that meets the SQL door's refusal returns
 * {@link stepUpFailure}'s envelope, and the route guard builds the same one before it calls the
 * service, so an island sees `401 { stepUp, reason }` either way (`apps/web/utils/sensitive-guard.ts`).
 */

// #region Refusal mapping
/** The parts of a PostgREST error the step-up helper fills. */
export interface StepUpError {
	code?: string;
	message?: string;
	details?: string | null;
}

/** The envelope every sensitive door answers a step-up refusal with (`ServiceResult` fields). */
export interface StepUpRefusal {
	status: 401;
	message: string;
	details: { reason: StepUpReason; stepUp?: true };
}

const PREFIX = /^(?:ERROR:\s*)?(step_up_required|two_step_required|session_revoked)\b/i;

/**
 * The reason `security.fn_assert_step_up` refused with (SQLSTATE `PT401`, the MESSAGE prefixed by the
 * reason, DETAIL the bare reason), or `null` when this is not its refusal. A `PT401` naming no reason
 * the app knows is not guessed at.
 */
export function stepUpReasonOf(error: StepUpError | null | undefined): StepUpReason | null {
	if (error?.code !== STEP_UP_SQLSTATE) return null;
	const prefixed = PREFIX.exec(error.message ?? "")?.[1]?.toLowerCase();
	return StepUpReason.safeParse(prefixed).data ??
		StepUpReason.safeParse(error.details?.trim().toLowerCase()).data ?? null;
}

/**
 * The 401 a sensitive door answers with. `stepUp: true` rides only the reasons the person can answer
 * in place (a code; turning two-step on); a revoked session is told to sign in again.
 */
export function stepUpFailure(reason: StepUpReason): StepUpRefusal {
	return {
		status: 401,
		message: STEP_UP_COPY[reason],
		details: reason === "session_revoked" ? { reason } : { reason, stepUp: true },
	};
}

/** {@link stepUpFailure} for a PostgREST error, or `null` when it is not the step-up helper's. */
export function stepUpRefusalOf(error: StepUpError | null | undefined): StepUpRefusal | null {
	const reason = stepUpReasonOf(error);
	return reason ? stepUpFailure(reason) : null;
}
// #endregion

// #region Route verdict
/** What the route knows when it decides a step-up, all from the VERIFIED access token. */
export interface StepUpFacts {
	/** The token's `aal`, `amr` and `session_id` (`readSessionAssurance`). */
	assurance: SessionAssurance;
	/**
	 * The access-token hook's `twoStep` fact (a verified authenticator at mint time); `undefined` when
	 * the token did not say.
	 */
	twoStep: boolean | undefined;
	/** `step_up_window_minutes`, already read through `stepUpWindowMinutes`. */
	windowMinutes: number;
	/** The clock, epoch milliseconds. */
	nowMs: number;
	/**
	 * The action admits a person with no authenticator (erasure, the sign-in address change: their
	 * password re-check stands in, Decision #729 (B)).
	 */
	factorlessOk: boolean;
}

/**
 * Whether the person has an authenticator, as far as the verified token says: the access-token hook's
 * `twoStep` fact, or a session that has used one (`aal2`, or a `totp` entry in `amr`), since a session
 * only reaches `aal2` through a verified factor. The SQL doors read `auth.mfa_factors` themselves.
 */
export function hasAuthenticator(
	assurance: SessionAssurance,
	twoStep: boolean | undefined,
): boolean {
	return twoStep === true || assurance.aal === "aal2" || lastProvedAt(assurance, ["totp"]) !== null;
}

/**
 * The route's copy of `security.fn_assert_step_up`'s rule (Decision #729 (A), (B)): `null` to go on,
 * else the reason to refuse with.
 *
 * - The person has an authenticator when the token says so (`twoStep`) or the session has used one
 *   (`aal2`, or a `totp` entry in `amr`): a session only reaches `aal2` through a verified factor.
 * - With one, the newest `totp` proof must be at most `windowMinutes` old and the session `aal2`.
 *   A proof dated ahead of the clock (skew) counts as fresh.
 * - Without one, `factorlessOk` lets the action through (its password re-check stands);
 *   otherwise two-step must be turned on first.
 */
export function stepUpVerdict(facts: StepUpFacts): StepUpAskReason | null {
	const { assurance } = facts;
	const proved = lastProvedAt(assurance, ["totp"]);
	if (!hasAuthenticator(assurance, facts.twoStep)) {
		return facts.factorlessOk ? null : "two_step_required";
	}
	const fresh = assurance.aal === "aal2" && proved !== null &&
		facts.nowMs / 1000 - proved <= facts.windowMinutes * 60;
	return fresh ? null : "step_up_required";
}
// #endregion
