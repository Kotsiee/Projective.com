import { fail, type ServiceResult } from "../ServiceResult.ts";
import { AUTH_THROTTLED_MESSAGE } from "../auth/auth-throttle.ts";
import { captchaRefused } from "../auth/captcha.ts";
import { credentialCarriesNonce, credentialSubject, isCredentialShape } from "../auth/one-tap.ts";
import type { PasswordCheck } from "./sign-in-change.ts";

/**
 * erasure-reauth — how an erasure by a person WITHOUT an authenticator proves it is them (Decision
 * #729 (B), narrowed by Decision #743), as an order of steps over injected {@link ErasureReauthPorts},
 * so every refusal is testable without GoTrue. The live ports are `erasure-reauth-live.ts`;
 * {@link AccountLifecycleBackendService.schedule} wires them.
 *
 * The order is the security argument:
 *
 * 1. **Read the account**: its sign-in address and its Google identity's subject, by GoTrue's admin
 *    read of the VERIFIED session's subject, never request input.
 * 2. **Sign in again**, through GoTrue, which stays the only thing that compares a password or
 *    verifies a Google token:
 *    - the password grant: the current password against the current sign-in address, with the bot
 *      check's token;
 *    - the ID-token grant: a Google ID token whose `nonce` is this browser's (the dialog's
 *      `HttpOnly` cookie) and whose `sub` is the account's own Google identity. Both are read before
 *      GoTrue is asked, because GoTrue's grant creates an identity for a Google account it has not
 *      seen: a token for another Google account is refused here and never reaches it.
 *
 *    The session the grant mints must be the caller's.
 * 3. **Run the erasure door with that session's token.** Its `amr` carries the sign-in just made,
 *    which `security.fn_assert_erasure_reauth` asks of a person without an authenticator, so the door
 *    is the gate and a token of a session that signed in earlier is refused wherever it is sent from.
 * 4. **Revoke the session the check minted**, whatever the door answered.
 */

// #region Ports
/** What an erasure's confirmation carries for a person without an authenticator. */
export type ErasureProof =
	| { kind: "password"; password: string; captchaToken?: string }
	| { kind: "google"; credential: string; nonce: string | null };

/** An erasure's confirmation, with the subject of the caller's VERIFIED token. */
export interface ErasureReauth {
	subject: string;
	proof: ErasureProof;
}

/** A session a grant minted: who it signs in, and its access token. */
export interface FreshSession {
	userId: string;
	accessToken: string;
}

/** What a grant said: a session, or why not (the password grant's reasons; `incorrect` for Google too). */
export type GrantOutcome =
	| { kind: "ok"; session: FreshSession }
	| { kind: Exclude<PasswordCheck, "ok"> };

/** The account facts the confirmation is checked against. */
export interface ErasureAccount {
	/** The address the account signs in with. */
	email: string | null;
	/** The `sub` of the account's Google identity, when it has one. */
	googleSubject: string | null;
}

/** The side effects one confirmation needs. */
export interface ErasureReauthPorts {
	/** The caller's account, or `null` when GoTrue could not be reached. */
	account(): Promise<ErasureAccount | null>;
	passwordGrant(
		email: string,
		password: string,
		captchaToken: string | undefined,
	): Promise<GrantOutcome>;
	idTokenGrant(credential: string, nonce: string): Promise<GrantOutcome>;
	/** Revoke a session a grant minted. Never rejects. */
	revoke(accessToken: string): Promise<void>;
}
// #endregion

// #region Refusals
/** Why a confirmation was refused before the door was asked (`details.refusal`). */
export type ErasureReauthRefusal =
	| "password_incorrect"
	| "google_refused"
	| "google_mismatch"
	| "google_not_linked";

const COPY: Readonly<Record<ErasureReauthRefusal, string>> = {
	password_incorrect: "That password isn't right.",
	google_refused: "We couldn't confirm it's you with Google. Try again.",
	google_mismatch:
		"That's a different Google account from the one you sign in with. Choose that one instead.",
	google_not_linked:
		"Your account doesn't sign in with Google. Confirm with your current password instead.",
};

/**
 * A refusal of the proof. Never a `401`, which `apiFetch` reads as an expired token: `422`, with the
 * password's sentence on `errors.password` so the dialog shows it beside the field.
 */
function refused(code: ErasureReauthRefusal): ServiceResult<never> {
	const message = COPY[code];
	return fail(422, {
		message,
		...(code === "password_incorrect" ? { errors: { password: message } } : {}),
		details: { refusal: code },
	});
}

/**
 * Whether an answer refused the proof itself (a wrong password, a Google token refused or for another
 * account): what the route counts against the `reauth` throttle. A door's own refusal after the proof
 * passed (a mistyped CONFIRM, a blocker) is not a guess.
 */
export function isProofRefusal(result: ServiceResult<unknown>): boolean {
	const code = result.details?.refusal;
	return !result.ok && typeof code === "string" && code in COPY;
}

function unreachable(): ServiceResult<never> {
	return fail(503, { message: "We couldn't reach the server. Try again in a moment." });
}

function grantRefusal(
	outcome: Exclude<GrantOutcome, { kind: "ok" }>,
	proof: ErasureProof,
): ServiceResult<never> {
	switch (outcome.kind) {
		case "incorrect":
			return refused(proof.kind === "password" ? "password_incorrect" : "google_refused");
		case "captcha":
			return captchaRefused();
		case "throttled":
			return fail(429, { message: AUTH_THROTTLED_MESSAGE });
		case "unavailable":
			return unreachable();
	}
}
// #endregion

// #region Run
/** Sign the account in again with the proof, or the refusal. */
async function signInAgain(
	ports: ErasureReauthPorts,
	account: ErasureAccount,
	proof: ErasureProof,
): Promise<GrantOutcome | ServiceResult<never>> {
	if (proof.kind === "password") {
		if (!account.email) return refused("password_incorrect");
		return await ports.passwordGrant(account.email, proof.password, proof.captchaToken);
	}
	if (!account.googleSubject) return refused("google_not_linked");
	if (!proof.nonce || !isCredentialShape(proof.credential)) return refused("google_refused");
	if (!await credentialCarriesNonce(proof.credential, proof.nonce)) {
		return refused("google_refused");
	}
	if (credentialSubject(proof.credential) !== account.googleSubject) {
		return refused("google_mismatch");
	}
	return await ports.idTokenGrant(proof.credential, proof.nonce);
}

function isOutcome(value: GrantOutcome | ServiceResult<never>): value is GrantOutcome {
	return "kind" in value;
}

/**
 * Prove it is the caller (`subject`, the verified token's) with `proof`, then run the erasure door with
 * the token of the session that proof minted, and revoke that session. The door's own answer is
 * returned as it is; a refused proof never reaches the door.
 */
export async function withErasureReauth<T>(
	ports: ErasureReauthPorts,
	{ subject, proof }: ErasureReauth,
	door: (accessToken: string) => Promise<ServiceResult<T>>,
): Promise<ServiceResult<T>> {
	const account = await ports.account();
	if (!account) return unreachable();
	const outcome = await signInAgain(ports, account, proof);
	if (!isOutcome(outcome)) return outcome;
	if (outcome.kind !== "ok") return grantRefusal(outcome, proof);
	const { session } = outcome;
	try {
		if (session.userId !== subject) {
			return refused(proof.kind === "password" ? "password_incorrect" : "google_mismatch");
		}
		return await door(session.accessToken);
	} finally {
		await ports.revoke(session.accessToken);
	}
}
// #endregion
