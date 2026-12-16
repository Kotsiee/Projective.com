import { TWO_STEP_RECOVERY_CODE_MINUTES } from "@projective/types/auth";
import type { EmailDeliveryOutcome } from "@projective/types/org";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";

/**
 * mfa-recovery — a person who lost their authenticator asks for a reset (Decision #612 (A)).
 *
 * The request carries two proofs an operator could not take on trust from a support message: the
 * person's current password (GoTrue's own password grant compares it) and a six-digit code mailed
 * to their sign-in address. Only then is the request recorded, by a service-role-only door
 * (`security.record_mfa_reset_request`), so a session cannot open one by calling the database
 * directly with neither proof. An operator then removes the factors — after a payout-account KYC
 * check when the person has a verified payout account — and the reset starts the 72-hour withdrawal
 * hold (MFA3).
 *
 * The code is never stored. Its proof rides an HttpOnly cookie: an HMAC over the account, the expiry
 * and the code, keyed by a key derived from the service-role key (HKDF, its own label), so a
 * tampered or replayed-to-another-account cookie fails, and so does a guess; the `two_step`
 * throttle counts every wrong code against the account.
 */

// #region Code proof
/** A recovery code's lifetime, in seconds. */
export const RECOVERY_CODE_TTL_SECONDS = TWO_STEP_RECOVERY_CODE_MINUTES * 60;

/** What a presented code proves. */
export type RecoveryCodeCheck = "ok" | "wrong" | "expired" | "invalid";

const LABEL = new TextEncoder().encode("projective:two-step-recovery:v1");

function b64url(bytes: Uint8Array): string {
	return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(
		/=+$/,
		"",
	);
}

function fromB64url(value: string): Uint8Array<ArrayBuffer> | null {
	try {
		const raw = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
		return Uint8Array.from(raw, (c) => c.charCodeAt(0));
	} catch {
		return null;
	}
}

/** The HMAC key, derived from `secret` (the service-role key) with HKDF under its own label. */
export async function recoveryKey(secret: string): Promise<CryptoKey> {
	const base = await crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(secret),
		"HKDF",
		false,
		[
			"deriveKey",
		],
	);
	return crypto.subtle.deriveKey(
		{ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: LABEL },
		base,
		{ name: "HMAC", hash: "SHA-256", length: 256 },
		false,
		["sign", "verify"],
	);
}

/** A uniformly random six-digit code (rejection sampling, so no digit is likelier than another). */
export function newRecoveryCode(
	random: (buffer: Uint32Array<ArrayBuffer>) => Uint32Array = (b) => crypto.getRandomValues(b),
): string {
	const limit = Math.floor(0x1_0000_0000 / 1_000_000) * 1_000_000;
	const buffer = new Uint32Array(1);
	for (;;) {
		const value = random(buffer)[0];
		if (value < limit) return String(value % 1_000_000).padStart(6, "0");
	}
}

function message(userId: string, expiresAt: number, code: string): Uint8Array<ArrayBuffer> {
	return new TextEncoder().encode(`${userId}|${expiresAt}|${code}`);
}

/** Seal a code into the cookie value: account, expiry (epoch seconds) and the HMAC — never the code. */
export async function sealRecoveryCode(
	key: CryptoKey,
	userId: string,
	code: string,
	nowSeconds: number,
): Promise<string> {
	const expiresAt = nowSeconds + RECOVERY_CODE_TTL_SECONDS;
	const mac = new Uint8Array(
		await crypto.subtle.sign("HMAC", key, message(userId, expiresAt, code)),
	);
	return `${b64url(new TextEncoder().encode(JSON.stringify({ u: userId, e: expiresAt })))}.${
		b64url(mac)
	}`;
}

/** Check a typed code against the sealed cookie, for the signed-in `userId`, at `nowSeconds`. */
export async function checkRecoveryCode(
	key: CryptoKey,
	sealed: string | undefined,
	userId: string,
	code: string,
	nowSeconds: number,
): Promise<RecoveryCodeCheck> {
	const [head, macPart] = (sealed ?? "").split(".");
	const headBytes = head ? fromB64url(head) : null;
	const mac = macPart ? fromB64url(macPart) : null;
	if (!headBytes || !mac) return "invalid";
	let claim: { u?: unknown; e?: unknown };
	try {
		claim = JSON.parse(new TextDecoder().decode(headBytes));
	} catch {
		return "invalid";
	}
	if (claim.u !== userId || typeof claim.e !== "number") return "invalid";
	if (claim.e < nowSeconds) return "expired";
	const valid = await crypto.subtle.verify("HMAC", key, mac, message(userId, claim.e, code));
	return valid ? "ok" : "wrong";
}
// #endregion

// #region Flow
/** How a password check went (GoTrue's password grant, as `sign-in-change.ts` reads it). */
export type RecoveryPasswordCheck = "ok" | "incorrect" | "captcha" | "throttled" | "unavailable";

/** Everything the recovery flow reaches outside itself, bound to one signed-in person. */
export interface RecoveryPorts {
	/** The person's sign-in address and whether they hold a verified authenticator. */
	account(): Promise<{ email: string; twoStep: boolean } | null>;
	/** GoTrue's password grant for that address; the grant's own session is revoked again. */
	checkPassword(
		email: string,
		password: string,
		captchaToken?: string,
	): Promise<RecoveryPasswordCheck>;
	/** Mail the code to the sign-in address. */
	sendCode(to: string, code: string): Promise<EmailDeliveryOutcome>;
	/** Record the reset request (the service-role door), with the proofs it carried. */
	recordRequest(proofs: readonly string[]): Promise<boolean>;
}

/** The person-facing sentences. */
export const RECOVERY_COPY = {
	noTwoStep: "Two-step verification isn't on for this account, so there's nothing to reset.",
	wrongPassword: "That password isn't right.",
	captcha: "Complete the bot check and try again.",
	throttled: "Too many attempts just now. Please wait a few minutes and try again.",
	unavailable: "We couldn't reach the server. Try again in a moment.",
	undeliverable: "We couldn't send the code to your sign-in address. Try again later.",
	sent: "We've emailed a 6-digit code to your sign-in address.",
	wrongCode: "That code didn't work. Check the newest email from us.",
	expired: "That code has expired. Ask for a new one.",
	noCode: "Ask for a code first.",
	requested:
		"Your reset request is with our team. We'll check it's you, then turn two-step verification off so you can sign in and add a new authenticator.",
} as const;

/**
 * Step 1: the password, then a code to the sign-in address. Answers the outcome of the send; the
 * route seals `code` into the cookie (the code itself never leaves the server except in the email).
 */
export async function startRecovery(
	ports: RecoveryPorts,
	input: { password: string; captchaToken?: string },
	code: string,
): Promise<ServiceResult<{ delivery: EmailDeliveryOutcome }>> {
	const account = await ports.account();
	if (!account) return fail(503, { message: RECOVERY_COPY.unavailable });
	if (!account.twoStep) return fail(409, { message: RECOVERY_COPY.noTwoStep });

	switch (await ports.checkPassword(account.email, input.password, input.captchaToken)) {
		case "ok":
			break;
		case "incorrect":
			return fail(422, {
				message: RECOVERY_COPY.wrongPassword,
				errors: { password: RECOVERY_COPY.wrongPassword },
			});
		case "captcha":
			return fail(422, {
				message: RECOVERY_COPY.captcha,
				errors: { captchaToken: RECOVERY_COPY.captcha },
			});
		case "throttled":
			return fail(429, { message: RECOVERY_COPY.throttled });
		default:
			return fail(503, { message: RECOVERY_COPY.unavailable });
	}

	const delivery = await ports.sendCode(account.email, code);
	if (delivery === "unavailable") return fail(503, { message: RECOVERY_COPY.undeliverable });
	return ok({ delivery }, { message: RECOVERY_COPY.sent });
}

/** Step 2: the emailed code, checked against the sealed cookie; success records the request. */
export async function confirmRecovery(
	ports: RecoveryPorts,
	check: RecoveryCodeCheck,
): Promise<ServiceResult<{ requested: true }>> {
	switch (check) {
		case "wrong":
			return fail(422, {
				message: RECOVERY_COPY.wrongCode,
				errors: { code: RECOVERY_COPY.wrongCode },
			});
		case "expired":
			return fail(410, { message: RECOVERY_COPY.expired });
		case "invalid":
			return fail(409, { message: RECOVERY_COPY.noCode });
	}
	const recorded = await ports.recordRequest(["password", "sign_in_address"]);
	return recorded
		? ok({ requested: true as const }, { message: RECOVERY_COPY.requested })
		: fail(503, { message: RECOVERY_COPY.unavailable });
}
// #endregion
