import { z } from "zod";

/**
 * auth/mfa — the Zod SSOT for two-step verification (Decision #336, ruling I3 (a); Decision #612).
 *
 * Anyone may add an authenticator app (TOTP through GoTrue's MFA API). A person who uses one is asked
 * for its code when they sign in, and again before the six sensitive actions (MFA2). A lost
 * authenticator is recovered by a second one added at enrolment, or by an operator reset after the
 * person is re-verified (Decision #612 (A)); the reset starts its own 72-hour withdrawal hold (MFA3).
 *
 * Nothing here is a secret the server keeps: GoTrue holds the factor's secret, and shows it once, at
 * enrolment, so the person can type it into their app when they cannot scan the code.
 */

// #region Constants
/** Digits in an authenticator code (RFC 6238 default; what every authenticator app shows). */
export const TWO_STEP_CODE_LENGTH = 6;

/** The longest name a person may give an authenticator ("Phone", "Backup in 1Password"). */
export const TWO_STEP_NAME_MAX = 40;

/**
 * How many authenticators an account may hold (`[auth.mfa] max_enrolled_factors` in
 * `supabase/config.toml`, pinned by `deno task auth:parity`). Room for a phone, a backup and a spare.
 */
export const TWO_STEP_FACTOR_LIMIT = 5;

/** How long a recovery code mailed to the sign-in address may be used, in minutes. */
export const TWO_STEP_RECOVERY_CODE_MINUTES = 10;
// #endregion

// #region Assurance
/**
 * The session's authenticator assurance level, as GoTrue stamps it on every access token (`aal`):
 * `aal1` after a password or Google sign-in, `aal2` once an authenticator code was verified in this
 * session.
 */
export const AssuranceLevel = z.enum(["aal1", "aal2"]);
export type AssuranceLevel = z.infer<typeof AssuranceLevel>;

/**
 * The Dev Context Switcher's assurance override (`pj.dev.aal`): what a STUB session's `aal` reads as.
 * A stub or `dev:mock` token is hand-made and carries no `aal`, so without this nothing could exercise
 * a step-up locally. Honoured in development only, and only when the token carries no `aal` of its
 * own: a live GoTrue session always says what it proved. Chrome and stub routing only; grants nothing.
 */
export type AalOverride = AssuranceLevel;

/** The cookie that carries {@link AalOverride}. */
export const AAL_OVERRIDE_COOKIE = "pj.dev.aal";

/** Read the override from a cookie value; anything unrecognised means "no override". */
export function parseAalOverride(raw: string | null | undefined): AalOverride | null {
	return AssuranceLevel.safeParse(raw?.trim()).data ?? null;
}

/** The level a request acts at: the token's own `aal`, else (development only) the override. */
export function resolveAal(
	tokenAal: AssuranceLevel | null | undefined,
	override: AalOverride | null,
): AssuranceLevel | null {
	return tokenAal ?? override ?? null;
}

/** One entry of a token's `amr` claim: how and when the session proved who it is. */
export const AuthMethodReferenceSchema = z.object({
	/** `password`, `oauth`, `otp`, `totp`, `recovery`, `sso/saml`, … — GoTrue's own words. */
	method: z.string().min(1).max(40),
	/** Epoch seconds. */
	timestamp: z.number().int().nonnegative(),
});
export type AuthMethodReference = z.infer<typeof AuthMethodReferenceSchema>;
// #endregion

// #region Factors
/** A factor GoTrue has confirmed with a code (`verified`), or one still being added (`unverified`). */
export const TwoStepFactorStatus = z.enum(["verified", "unverified"]);
export type TwoStepFactorStatus = z.infer<typeof TwoStepFactorStatus>;

const FactorId = z.string().uuid();

/** One authenticator on the account. */
export const TwoStepFactorSchema = z.object({
	id: FactorId,
	/** The name the person gave it; GoTrue keeps names unique per account. */
	name: z.string().max(TWO_STEP_NAME_MAX * 2),
	status: TwoStepFactorStatus,
	/** ISO-8601. */
	createdAt: z.string(),
});
export type TwoStepFactor = z.infer<typeof TwoStepFactorSchema>;

/** `GET /api/auth/mfa/factors` — the account's authenticators and the session's assurance level. */
export const TwoStepStateSchema = z.object({
	/** Verified authenticators first, newest first within each status. */
	factors: z.array(TwoStepFactorSchema),
	/** The calling session's level, or `null` when the token did not say. */
	aal: AssuranceLevel.nullable(),
});
export type TwoStepState = z.infer<typeof TwoStepStateSchema>;

/** Whether two-step verification is on: at least one VERIFIED authenticator. */
export function twoStepEnabled(factors: readonly TwoStepFactor[]): boolean {
	return factors.some((factor) => factor.status === "verified");
}
// #endregion

// #region Requests
/** A six-digit authenticator code. Spaces a person pastes ("123 456") are dropped first. */
export const TwoStepCode = z.string()
	.transform((value) => value.replace(/\s+/g, ""))
	.pipe(z.string().regex(/^\d{6}$/, "Enter the 6-digit code."));

/** `POST /api/auth/mfa/enroll` — start adding an authenticator under a name. */
export const TwoStepEnrollInputSchema = z.object({
	name: z.string().trim().min(1, "Give this authenticator a name.").max(
		TWO_STEP_NAME_MAX,
		`Keep the name under ${TWO_STEP_NAME_MAX} characters.`,
	),
});
export type TwoStepEnrollInput = z.infer<typeof TwoStepEnrollInputSchema>;

/** What enrolment hands back, once: the QR code, and the secret for a person who cannot scan it. */
export const TwoStepEnrollmentSchema = z.object({
	factorId: FactorId,
	/** A `data:image/svg+xml` URI of the `otpauth://` QR code (the CSP allows `data:` images). */
	qrCode: z.string().startsWith("data:image/svg+xml"),
	/** The base32 shared secret, for typing into an app by hand. */
	secret: z.string().regex(/^[A-Z2-7]+=*$/),
	/** The `otpauth://totp/…` URI the QR code encodes. */
	uri: z.string().startsWith("otpauth://"),
});
export type TwoStepEnrollment = z.infer<typeof TwoStepEnrollmentSchema>;

/**
 * `POST /api/auth/mfa/verify` — a code for one factor. Confirms an authenticator being added, steps a
 * session up to `aal2`, and answers the sign-in code step; all three are the same GoTrue call.
 */
export const TwoStepVerifyInputSchema = z.object({
	factorId: FactorId,
	code: TwoStepCode,
});
export type TwoStepVerifyInput = z.infer<typeof TwoStepVerifyInputSchema>;

/** `POST /api/auth/mfa/unenroll` — remove one authenticator. A verified one needs an `aal2` session. */
export const TwoStepUnenrollInputSchema = z.object({ factorId: FactorId });
export type TwoStepUnenrollInput = z.infer<typeof TwoStepUnenrollInputSchema>;

/**
 * The answer that asks the caller to step up first: `401 { stepUp: true }`. The island opens the
 * `StepUpDialog`, then retries the same request once.
 */
export const StepUpAnswerSchema = z.object({ stepUp: z.literal(true) });
export type StepUpAnswer = z.infer<typeof StepUpAnswerSchema>;
// #endregion

// #region Recovery (Decision #612 (A))
/**
 * `POST /api/auth/mfa/recovery` — a person who lost their authenticator proves their password; a
 * code then goes to their sign-in address.
 */
export const TwoStepRecoveryStartSchema = z.object({
	password: z.string().min(1, "Enter your password.").max(256),
	captchaToken: z.string().max(4096).optional(),
});
export type TwoStepRecoveryStart = z.infer<typeof TwoStepRecoveryStartSchema>;

/** `POST /api/auth/mfa/recovery/confirm` — the code from that email; success opens a reset request. */
export const TwoStepRecoveryConfirmSchema = z.object({ code: TwoStepCode });
export type TwoStepRecoveryConfirm = z.infer<typeof TwoStepRecoveryConfirmSchema>;

/**
 * How an operator re-verified a person before resetting their two-step verification:
 * `payout_kyc` when the person has a verified payout account (the operator checks them against its
 * KYC), else `sign_in_address` (the request itself carries the password and the emailed code).
 */
export const TwoStepResetMethod = z.enum(["payout_kyc", "sign_in_address"]);
export type TwoStepResetMethod = z.infer<typeof TwoStepResetMethod>;

/** One open reset request, as the operator console lists it (`security.list_mfa_reset_requests`). */
export const TwoStepResetRequestSchema = z.object({
	userId: z.guid(),
	handle: z.string().nullable(),
	name: z.string().nullable(),
	/** ISO-8601. */
	requestedAt: z.string(),
	/** The proofs the request carried (`password`, `sign_in_address`). */
	proofs: z.array(z.string()),
	/** Which re-verification the reset must use. */
	method: TwoStepResetMethod,
});
export type TwoStepResetRequest = z.infer<typeof TwoStepResetRequestSchema>;

/** `POST /api/auth/mfa/resets/:userId` — the operator records how they re-verified the person. */
export const TwoStepResetInputSchema = z.object({
	method: TwoStepResetMethod,
	/** The operator's own confirmation that they did the re-verification the method names. */
	reverified: z.literal(true, { error: "Confirm you re-verified this person." }),
});
export type TwoStepResetInput = z.infer<typeof TwoStepResetInputSchema>;
// #endregion
