import type { EmailDeliveryOutcome } from "@projective/types/org";
import type {
	TwoStepEnrollment,
	TwoStepFactor,
	TwoStepResetMethod,
	TwoStepResetRequest,
	TwoStepState,
} from "@projective/types/auth";

/**
 * two-step-client — the islands' side of two-step verification (Decision #336, ruling I3; #612).
 *
 * Plain `fetch` to `/api/auth/mfa/*`; islands never reach GoTrue or the database. Every answer is
 * the routes' flat envelope, read into one {@link TwoStepAnswer}: `stepUp: true` on a `401` means
 * "verify a code first" — {@link runWithStepUp} opens the dialog and retries the action once.
 */

// #region Answers
/** One `/api/auth/mfa/*` answer. */
export interface TwoStepAnswer<T> {
	ok: boolean;
	status: number;
	message?: string;
	errors?: Record<string, string>;
	/** The session must verify a code first (`401 { stepUp: true }`). */
	stepUp?: boolean;
	data?: T;
}

const UNREACHABLE = "We couldn't reach the server. Try again in a moment.";

async function call<T>(
	method: "GET" | "POST",
	url: string,
	body?: unknown,
): Promise<TwoStepAnswer<T>> {
	try {
		const res = await fetch(url, {
			method,
			headers: body === undefined ? undefined : { "content-type": "application/json" },
			body: body === undefined ? undefined : JSON.stringify(body),
			credentials: "same-origin",
		});
		const json = await res.json().catch(() => ({})) as Record<string, unknown>;
		const { ok: _ok, message, errors, stepUp, ...data } = json;
		return {
			ok: res.ok && json.ok !== false,
			status: res.status,
			message: typeof message === "string" ? message : undefined,
			errors: errors && typeof errors === "object" ? errors as Record<string, string> : undefined,
			stepUp: stepUp === true,
			data: data as T,
		};
	} catch {
		return { ok: false, status: 0, message: UNREACHABLE };
	}
}
// #endregion

// #region Calls
/** The `/api/auth/mfa/*` routes. */
export const TwoStepClient = {
	/** The person's authenticators and the session's level. */
	state: () => call<TwoStepState>("GET", "/api/auth/mfa/factors"),
	/** Start adding an authenticator: the QR code and the secret, once. */
	enroll: (name: string) => call<TwoStepEnrollment>("POST", "/api/auth/mfa/enroll", { name }),
	/** One code: confirm an authenticator, answer the sign-in step, or step up. */
	verify: (factorId: string, code: string) =>
		call<{ verified: true }>("POST", "/api/auth/mfa/verify", { factorId, code }),
	/** Remove one authenticator (a verified one asks for a step-up). */
	unenroll: (factorId: string) =>
		call<{ factors: TwoStepFactor[] }>("POST", "/api/auth/mfa/unenroll", { factorId }),
	/** Recovery step 1: the password; a code goes to the sign-in address. */
	startRecovery: (password: string, captchaToken?: string) =>
		call<{ delivery: EmailDeliveryOutcome }>("POST", "/api/auth/mfa/recovery", {
			password,
			captchaToken,
		}),
	/** Recovery step 2: the emailed code; opens the reset request. */
	confirmRecovery: (code: string) =>
		call<{ requested: true }>("POST", "/api/auth/mfa/recovery/confirm", { code }),
	/** Operators: every open reset request. */
	resetRequests: () => call<{ requests: TwoStepResetRequest[] }>("GET", "/api/auth/mfa/resets"),
	/** Operators: reset one person after re-verifying them. */
	reset: (userId: string, method: TwoStepResetMethod) =>
		call<{ removed: number }>("POST", `/api/auth/mfa/resets/${encodeURIComponent(userId)}`, {
			method,
			reverified: true,
		}),
};
// #endregion

// #region Step-up
/**
 * Run an action; when it answers `stepUp`, ask for a code (`stepUp()` opens the `StepUpDialog` and
 * resolves `true` once a code verified) and retry the action ONCE. A dismissed dialog answers the
 * first refusal, so the caller shows its message.
 */
export async function runWithStepUp<T>(
	action: () => Promise<TwoStepAnswer<T>>,
	stepUp: () => Promise<boolean>,
): Promise<TwoStepAnswer<T>> {
	const first = await action();
	if (!first.stepUp) return first;
	return (await stepUp()) ? action() : first;
}
// #endregion
