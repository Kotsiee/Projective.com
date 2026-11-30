import type { TwoStepEnrollment, TwoStepFactor, TwoStepFactorStatus } from "@projective/types/auth";
import { fail, ok, type ServiceResult, type SessionTokens } from "../ServiceResult.ts";

/**
 * mfa — the transport-free half of two-step verification (Decision #336, ruling I3 (a); Decision
 * #612): what GoTrue's factor API answers, mapped onto the app's shapes and refusals.
 *
 * Every call runs under the person's OWN session ({@link TwoStepPorts}, built over their access
 * token), so GoTrue decides what the session may do: it refuses to remove a verified authenticator
 * from an `aal1` session, and that refusal becomes the step-up answer, `401 { stepUp: true }`.
 * Nothing here holds a secret: GoTrue keeps the factor's, and shows it once, at enrolment.
 */

// #region GoTrue shapes
/** One factor as GoTrue's `/user` lists it. */
export interface RawFactor {
	id?: unknown;
	friendly_name?: unknown;
	factor_type?: unknown;
	status?: unknown;
	created_at?: unknown;
}

/** GoTrue's `POST /factors` answer for a TOTP factor. */
export interface RawEnrollment {
	id?: unknown;
	totp?: { qr_code?: unknown; secret?: unknown; uri?: unknown };
}

/** A session GoTrue minted (`POST /factors/:id/verify`). */
export interface RawSession {
	access_token?: unknown;
	refresh_token?: unknown;
	expires_in?: unknown;
}

/** What one GoTrue call answered: its body, or its status and error code. */
export type GoTrueAnswer<T> =
	| { ok: true; data: T }
	| { ok: false; status: number; code: string | null };

/** The factor API, bound to one person's session. Live: `mfa-live.ts`; tests: a fake. */
export interface TwoStepPorts {
	/** `GET /user` → its `factors`. */
	listFactors(): Promise<GoTrueAnswer<{ factors?: RawFactor[] | null }>>;
	/** `POST /factors` `{ factor_type: "totp", friendly_name, issuer }`. */
	enroll(name: string): Promise<GoTrueAnswer<RawEnrollment>>;
	/** `POST /factors/:id/challenge`. */
	challenge(factorId: string): Promise<GoTrueAnswer<{ id?: unknown }>>;
	/** `POST /factors/:id/verify` `{ challenge_id, code }`. */
	verify(factorId: string, challengeId: string, code: string): Promise<GoTrueAnswer<RawSession>>;
	/** `DELETE /factors/:id`. */
	unenroll(factorId: string): Promise<GoTrueAnswer<unknown>>;
}
// #endregion

// #region Copy
/** The person-facing sentences, one per outcome. */
export const TWO_STEP_COPY = {
	wrongCode: "That code didn't work. Check your authenticator app and enter the newest code.",
	expired: "That code timed out. Enter the newest one from your app.",
	stepUp: "Enter a code from your authenticator app first.",
	nameTaken: "You already have an authenticator with that name.",
	tooMany: "Your account already holds as many authenticators as it can. Remove one first.",
	notFound: "That authenticator isn't on your account any more.",
	disabled: "Two-step verification isn't available right now. Try again later.",
	session: "Your session has ended. Sign in again.",
	unavailable: "We couldn't reach the sign-in service. Try again in a moment.",
	stub: "Two-step verification needs the live sign-in service, which this environment doesn't run.",
	added: "Two-step verification is on. We'll ask for a code when you sign in.",
	verified: "Code accepted.",
	removed: "Authenticator removed.",
} as const;
// #endregion

// #region Mapping
/** A refusal GoTrue answered, as the app says it. */
export function twoStepRefusal(status: number, code: string | null): ServiceResult<never> {
	switch (code) {
		case "mfa_verification_failed":
		case "mfa_verification_rejected":
			return fail(422, {
				message: TWO_STEP_COPY.wrongCode,
				errors: { code: TWO_STEP_COPY.wrongCode },
			});
		case "mfa_challenge_expired":
			return fail(422, { message: TWO_STEP_COPY.expired, errors: { code: TWO_STEP_COPY.expired } });
		case "insufficient_aal":
			return stepUpRequired();
		case "mfa_factor_name_conflict":
			return fail(422, {
				message: TWO_STEP_COPY.nameTaken,
				errors: { name: TWO_STEP_COPY.nameTaken },
			});
		case "too_many_enrolled_mfa_factors":
			return fail(409, { message: TWO_STEP_COPY.tooMany });
		case "mfa_factor_not_found":
			return fail(404, { message: TWO_STEP_COPY.notFound });
		case "mfa_totp_enroll_not_enabled":
		case "mfa_totp_verify_not_enabled":
		case "mfa_verify_not_enabled":
			return fail(503, { message: TWO_STEP_COPY.disabled });
		case "bad_jwt":
		case "no_authorization":
		case "session_not_found":
		case "session_expired":
		case "user_not_found":
			return fail(401, { message: TWO_STEP_COPY.session });
	}
	if (status === 401 || status === 403) return fail(401, { message: TWO_STEP_COPY.session });
	if (status === 404) return fail(404, { message: TWO_STEP_COPY.notFound });
	if (status === 422) {
		return fail(422, {
			message: TWO_STEP_COPY.wrongCode,
			errors: { code: TWO_STEP_COPY.wrongCode },
		});
	}
	return fail(503, { message: TWO_STEP_COPY.unavailable });
}

/** The step-up answer: `401 { stepUp: true }` — open the `StepUpDialog`, then retry once. */
export function stepUpRequired(): ServiceResult<never> {
	return fail(401, { message: TWO_STEP_COPY.stepUp, details: { stepUp: true } });
}

/** Map GoTrue's factor list: TOTP only, verified first, newest first within each status. */
export function toFactors(raw: readonly RawFactor[] | null | undefined): TwoStepFactor[] {
	const factors = (raw ?? []).flatMap((factor): TwoStepFactor[] => {
		if (factor.factor_type !== "totp" || typeof factor.id !== "string") return [];
		const status: TwoStepFactorStatus = factor.status === "verified" ? "verified" : "unverified";
		return [{
			id: factor.id,
			name: typeof factor.friendly_name === "string" ? factor.friendly_name : "Authenticator",
			status,
			createdAt: typeof factor.created_at === "string" ? factor.created_at : "",
		}];
	});
	return factors.sort((a, b) =>
		a.status === b.status
			? b.createdAt.localeCompare(a.createdAt)
			: a.status === "verified"
			? -1
			: 1
	);
}

/**
 * The QR code as an `<img>` source. GoTrue answers the SVG markup itself; a `data:` URI must
 * percent-encode it (`#` and `%` would end or break the URI). One already a data URI passes as is.
 *
 * GoTrue draws the modules inside a margin (the quiet zone) it leaves TRANSPARENT, so on a dark theme
 * the zone a scanner needs to find the code would be dark. The code is therefore given its own light
 * backing, the first thing inside `<svg>`: a QR code is read by a camera, so this one colour is
 * functional, not a theme choice.
 */
export function qrDataUri(qr: string): string {
	if (qr.startsWith("data:image/svg+xml")) return qr;
	const open = qr.indexOf("<svg");
	const close = open < 0 ? -1 : qr.indexOf(">", open);
	const backed = close < 0
		? qr
		: `${qr.slice(0, close + 1)}<rect width="100%" height="100%" fill="white"/>${
			qr.slice(close + 1)
		}`;
	return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(backed)}`;
}

/** Map GoTrue's enrolment answer, or `null` when it is not the TOTP shape the app expects. */
export function toEnrollment(raw: RawEnrollment): TwoStepEnrollment | null {
	const { id, totp } = raw;
	if (typeof id !== "string" || !totp) return null;
	const { qr_code: qr, secret, uri } = totp;
	if (typeof qr !== "string" || typeof secret !== "string" || typeof uri !== "string") return null;
	return { factorId: id, qrCode: qrDataUri(qr), secret, uri };
}

/** Map a session GoTrue minted onto the tokens the route turns into cookies. */
export function toSession(raw: RawSession): SessionTokens | null {
	if (typeof raw.access_token !== "string" || typeof raw.refresh_token !== "string") return null;
	return {
		accessToken: raw.access_token,
		refreshToken: raw.refresh_token,
		expiresIn: typeof raw.expires_in === "number" ? raw.expires_in : undefined,
	};
}
// #endregion

// #region Flows
/** The person's authenticators. */
export async function listTwoStepFactors(
	ports: TwoStepPorts,
): Promise<ServiceResult<{ factors: TwoStepFactor[] }>> {
	const answer = await ports.listFactors();
	if (!answer.ok) return twoStepRefusal(answer.status, answer.code);
	return ok({ factors: toFactors(answer.data.factors) });
}

/**
 * Start adding an authenticator. An earlier attempt the person abandoned (an UNVERIFIED factor)
 * is removed first, so a second try under the same name is not refused as a duplicate; removing an
 * unverified factor needs no step-up.
 */
export async function enrollTwoStepFactor(
	ports: TwoStepPorts,
	name: string,
): Promise<ServiceResult<TwoStepEnrollment>> {
	const listed = await ports.listFactors();
	if (!listed.ok) return twoStepRefusal(listed.status, listed.code);
	for (const stale of toFactors(listed.data.factors).filter((f) => f.status === "unverified")) {
		const removed = await ports.unenroll(stale.id);
		if (!removed.ok && removed.code !== "mfa_factor_not_found") {
			return twoStepRefusal(removed.status, removed.code);
		}
	}
	const answer = await ports.enroll(name);
	if (!answer.ok) return twoStepRefusal(answer.status, answer.code);
	const enrollment = toEnrollment(answer.data);
	return enrollment ? ok(enrollment) : fail(503, { message: TWO_STEP_COPY.unavailable });
}

/**
 * Verify a code for one factor: GoTrue's challenge, then its verify. The answer carries the
 * `aal2` session GoTrue minted, which the route turns into cookies — the session is re-issued on
 * the same response, so the very next request already carries the stronger token.
 */
export async function verifyTwoStepCode(
	ports: TwoStepPorts,
	factorId: string,
	code: string,
	message: string = TWO_STEP_COPY.verified,
): Promise<ServiceResult<{ verified: true }>> {
	const challenge = await ports.challenge(factorId);
	if (!challenge.ok) return twoStepRefusal(challenge.status, challenge.code);
	if (typeof challenge.data.id !== "string") {
		return fail(503, { message: TWO_STEP_COPY.unavailable });
	}
	const answer = await ports.verify(factorId, challenge.data.id, code);
	if (!answer.ok) return twoStepRefusal(answer.status, answer.code);
	const session = toSession(answer.data);
	if (!session) return fail(503, { message: TWO_STEP_COPY.unavailable });
	return ok({ verified: true as const }, { message, session });
}

/** Remove one authenticator. A verified one needs an `aal2` session, which GoTrue enforces. */
export async function unenrollTwoStepFactor(
	ports: TwoStepPorts,
	factorId: string,
): Promise<ServiceResult<{ factors: TwoStepFactor[] }>> {
	const answer = await ports.unenroll(factorId);
	if (!answer.ok) return twoStepRefusal(answer.status, answer.code);
	const listed = await listTwoStepFactors(ports);
	return listed.ok ? ok(listed.data!, { message: TWO_STEP_COPY.removed }) : listed;
}
// #endregion
