import { fail, ok, type ServiceResult, type SessionTokens } from "../ServiceResult.ts";
import {
	CookieStore,
	getAnonClient,
	getOAuthClient,
	getServiceClient,
	getUserClient,
	isAuthBackendLive,
	runWithClientAddress,
	useMocks,
} from "../../core/supabase.ts";
import { serverEnv } from "../../core/env.ts";
import { refuseFixtures } from "../../core/fixture-road.ts";
import { type PublicCopyRefusal, publicCopyRefusal } from "../../core/public-copy.ts";
import {
	type AccessTokenVerifier,
	createAccessTokenVerifier,
	jwksUrlFor,
} from "../../core/access-token.ts";
import {
	mintPendingVerification,
	pendingVerificationKey,
} from "../../core/pending-verification.ts";
export { PENDING_VERIFICATION_TTL_SECONDS } from "../../core/pending-verification.ts";
import {
	resolveVerificationStatus,
	type VerificationPollInput,
	verificationPollLimiter,
} from "./verification-status.ts";
import { refreshFailure, SESSION_EXPIRED_MESSAGE } from "./refresh-outcome.ts";
import { captchaRefused, isGoTrueCaptchaRefusal } from "./captcha.ts";
import {
	credentialCarriesNonce,
	encodeNonceCookie,
	hashNonce,
	isCredentialShape,
	mintOneTapNonce,
	nonceLifeLeft,
	resolveOneTapClientId,
	reusableNonce,
} from "./one-tap.ts";
import { invalidateCatalog } from "../explore/live-catalog.ts";
import { screenPublicText } from "../moderation/public-text-screen.ts";
import { checkPublicName, OWNER_NAME_FIELDS, PERSON_NAME_FIELDS } from "./public-name.ts";
import type { CreateEnterprise, EnterpriseOwner } from "@projective/types/org";
import { handleAlternatives, localHandleRefusal } from "@projective/types/workspace";
import { currentLegalVersions } from "@projective/types/legal";
import {
	AGE_SQLSTATE,
	type AgeBracket,
	bracketFromDob,
	ENTERPRISE_OWNER_MINOR_REFUSAL,
	isJoinable,
	LEGAL_ACCEPTANCE_REQUIRED,
	passwordIssue,
	UNDER_MINIMUM_REASON,
	UNDER_MINIMUM_REFUSAL,
	USERNAME_RE,
} from "@projective/types/auth";

// #region GoTrue mapping helpers
/** A GoTrue session's token subset (the client returns a wider object). */
interface GoTrueSession {
	access_token?: string;
	refresh_token?: string;
	expires_in?: number;
}

/** Map a GoTrue session to the transport {@link SessionTokens}, or `undefined` if incomplete. */
function toSession(session: GoTrueSession | null | undefined): SessionTokens | undefined {
	if (!session?.access_token || !session?.refresh_token) return undefined;
	return {
		accessToken: session.access_token,
		refreshToken: session.refresh_token,
		expiresIn: session.expires_in,
	};
}

/** Coerce an unknown metadata value to a trimmed non-empty string, else undefined. */
function str(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}
// #endregion

// #region Sign-in identifier helpers
/** The one refusal every failed password sign-in gets, whichever half was wrong. */
const INVALID_CREDENTIALS = "Invalid credentials — check your email or username and your password.";
/**
 * The one refusal a sign-up that GoTrue or the database turned down receives (IW-M3). It never says
 * whether the address already has an account, and never carries GoTrue or SQL text.
 */
export const JOIN_REFUSED =
	"We couldn't create an account with those details. If you already have one, sign in or reset your password.";
/** The refusal when the enterprise record itself could not be written (the owner account is undone). */
export const ENTERPRISE_REFUSED =
	"We couldn't register that business. Check its handle and details, then try again.";
/** The refusal when an OAuth identity or a profile-less owner could not finish onboarding. */
export const ONBOARDING_REFUSED =
	"We couldn't finish setting up your account. Check your details and try again.";
/**
 * The one refusal a One Tap credential gets, whatever was wrong with it (a stale prompt's nonce,
 * an expired or foreign token, GoTrue refusing it).
 */
export const ONE_TAP_REFUSED =
	"We couldn't sign you in with Google just now. Try again, or use another way to sign in.";
/** The answer when One Tap is off here or GoTrue cannot be reached. */
const ONE_TAP_UNAVAILABLE = "Google sign-in isn't available right now.";
/** The refusal when provisioning failed on our side. */
const JOIN_UNAVAILABLE =
	"We couldn't finish creating your account just now. Please try again in a moment.";
/** `public.complete_onboarding`'s refusal when the caller already has a profile (also `23505`). */
const ALREADY_ONBOARDED = /already completed onboarding/i;
/** The `ops.log_entries` line a refused owner completion leaves for a person to follow up. */
const MINOR_OWNER_LOG =
	"An enterprise owner without a profile gave a date of birth under 18. The account holds an enterprise, so it was kept without a profile; follow up with the owner.";

/** Whether a sign-in identifier is an email address (carries `@`) rather than a username. */
function isEmailIdentifier(identifier: string): boolean {
	return identifier.includes("@");
}

/** A candidate row from the username lookup. */
export interface UsernameRow {
	user_id: string;
	username: string;
}

/**
 * Pick the account a typed username names from the rows the lookup returned. The lookup asks for the
 * value as typed AND lowercased — `org.users_public.username` is `UNIQUE` but not case-insensitively
 * so, while every handle the join wizard writes is lowercased — and an exact match wins over the
 * canonical one, so a mixed-case row can never be shadowed by its lowercase twin. Pure, and exported
 * for its test.
 */
export function pickUsernameMatch(
	typed: string,
	rows: readonly UsernameRow[],
): UsernameRow | null {
	const exact = rows.find((row) => row.username === typed);
	if (exact) return exact;
	const lower = typed.toLowerCase();
	return rows.find((row) => row.username.toLowerCase() === lower) ?? null;
}

/** The distinct spellings the username lookup queries for. */
export function usernameCandidates(typed: string): string[] {
	return [...new Set([typed, typed.toLowerCase()])];
}
// #endregion

// #region The enterprise owner's @handle
/**
 * The `@handle` candidates for an enterprise owner, best first. Step 1.6 asks for no username
 * (PRODUCT_SPEC §Enterprise onboarding), so it is derived: the name as `first-last` (accents
 * dropped, `owner` when no Latin letter is left), its `handleAlternatives`, then one random variant
 * so a common name always has a way in. Each fits the sign-up shape ({@link USERNAME_RE}) and the
 * namespace rule `public.create_enterprise` re-checks (`org.fn_handle_refusal`). The owner can
 * change it later. Pure, and exported for its test.
 */
export function ownerHandleCandidates(
	firstName: string,
	lastName: string,
	random: string = crypto.randomUUID().slice(0, 6),
): string[] {
	const stem = `${firstName} ${lastName}`.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
		.replace(/[^a-z0-9]+/g, "-").replace(/^[^a-z]+/, "").slice(0, 23).replace(/-+$/, "");
	const base = stem.length >= 3 ? stem : "owner";
	return [base, ...handleAlternatives(base), `${base}-${random}`]
		.filter((handle) => USERNAME_RE.test(handle) && localHandleRefusal(handle) === null);
}
// #endregion

/**
 * AuthBackendService — the FAT server-side auth service.
 *
 * It owns the business logic and (once `AUTH_BACKEND_LIVE` is enabled) the Supabase/GoTrue calls and
 * DB transactions behind account creation, sign-in, email verification, password recovery, and
 * Enterprise-SSO discovery. Thin routes under `apps/web/routes/api/auth/*` do only HTTP parsing,
 * Zod validation, and auth guarding, then delegate here and map the returned {@link ServiceResult}
 * to a `Response`. Islands never reach this — they `fetch` the routes.
 *
 * **Stub mode (default).** Until the real calls are implemented and verified, every method returns
 * the same safe outcome the MVP route stubs returned, so the running app is unchanged. The live
 * paths — gated on {@link isAuthBackendLive} — mark exactly where the Supabase work slots in, and
 * are wired to real client provisioning so implementing them is a fill-in, not a re-architecture.
 *
 * Note on the boundary: account ELIGIBILITY (the DoB age-gate from `@projective/types/auth`,
 * password-required-unless-OAuth) is enforced here, in {@link AuthBackendService.provisionAccount},
 * on both the stub and live paths — the route only parses and delegates, and the client's own flags
 * are never trusted.
 */

// #region Input / output contracts
/** Individual account provisioning input (the server-derived, validated shape). */
export interface ProvisionIndividualInput {
	type: "individual";
	email: string;
	/** Required for email/password signups; absent for an OAuth completion. */
	password?: string;
	/** True when completing an already-authenticated OAuth signup. */
	oauth?: boolean;
	/** The caller's Supabase access token — required to complete an OAuth signup in-context. */
	accessToken?: string;
	firstName: string;
	lastName: string;
	username: string;
	dob: string;
	/** The browser's IANA zone: the profile's `timezone`, and the zone its birthdays are counted in. */
	timeZone?: string;
	intent: "client" | "freelancer";
	skills?: string[];
	/** The onboarding "purpose" tags → `org.users_public.interests`. */
	interests?: string[];
	/** A supported browser locale → `org.user_preferences.locale` (Decision #207). */
	locale?: string;
	/** An offerable display currency → `org.user_preferences.preferred_display_currency`. */
	displayCurrency?: string;
	/** The confirmed country (alpha-2) → `org.user_preferences.country`, which prices what they create. */
	country?: string;
	/** The consent box (Decision #446); the versions are stamped here, never taken from the caller. */
	acceptTerms: true;
	/** Server-sanitised return path. */
	redirectTo: string;
}

/** Enterprise account provisioning input. */
export interface ProvisionEnterpriseInput {
	type: "enterprise";
	corporateEmail: string;
	password: string;
	/** The owner's supported browser locale → their `org.user_preferences.locale` (Decision #207). */
	locale?: string;
	/** An offerable display currency → the owner's `org.user_preferences.preferred_display_currency`. */
	displayCurrency?: string;
	/** The owner as a person; the service derives their `username` ({@link ownerHandleCandidates}). */
	owner: Omit<EnterpriseOwner, "username">;
	/**
	 * The validated enterprise to provision (the {@link CreateEnterprise} SSOT shape from
	 * `@projective/types`). The live path admin-creates the owner identity, then provisions the
	 * owner's profile, inserts `org.enterprises` and seeds the owner's `org.enterprise_members` row via
	 * the `public.create_enterprise` RPC (migrations 0314/0315).
	 */
	enterprise: Omit<CreateEnterprise, "owner">;
	/** The owner's consent box, for the enterprise (Decision #446). */
	acceptTerms: true;
	/** Server-sanitised return path. */
	redirectTo: string;
}

/** Fields the fat service needs to provision an individual or enterprise account. */
export type ProvisionAccountInput = ProvisionIndividualInput | ProvisionEnterpriseInput;

/** A profile-less enterprise owner finishing step 1.6 at their next sign-in (`/join?complete=owner`). */
export interface CompleteOwnerProfileInput {
	/** The caller's access token: the profile is written under their JWT, never the service role. */
	accessToken?: string;
	/** The caller's id from the verified session. It only names the account a refusal is flagged for. */
	userId?: string;
	firstName: string;
	lastName: string;
	dob: string;
	/** The browser's IANA zone: the profile's `timezone`, and the zone its birthdays are counted in. */
	timeZone?: string;
	/** A supported browser locale for the owner's preferences, unless some are seeded already. */
	locale?: string;
	/** An offerable display currency for the owner's preferences, unless some are seeded already. */
	displayCurrency?: string;
	/** The consent box (Decision #446). */
	acceptTerms: true;
	/** Server-sanitised return path. */
	redirectTo: string;
}

/** Credentials for a password sign-in. */
export interface AuthenticateInput {
	/** An email address OR a username — the service tells them apart and resolves the latter. */
	identifier: string;
	password: string;
	/** "Keep me signed in": `false` (the default) ends the session with the browser session. */
	remember?: boolean;
	redirectTo: string;
	/** The Turnstile token GoTrue's password grant requires while its CAPTCHA is on (Decision #447). */
	captchaToken?: string;
}

/** A 6-digit email-confirmation attempt. */
export interface ConfirmEmailInput {
	code: string;
	email?: string;
	redirectTo: string;
}

/** A confirmation-link click: the `token_hash` GoTrue put in the email's button. */
export interface ConfirmEmailLinkInput {
	tokenHash: string;
	redirectTo: string;
}

/** A password-reset completion. */
export interface ResetPasswordInput {
	email: string;
	code: string;
	password: string;
	redirectTo: string;
}

/** The success shape shared by the auth endpoints (mirrors the client `AuthResult` fields). */
export interface AuthPayload {
	redirectTo?: string;
	requiresVerification?: boolean;
	/** The `/verify` poll: whether the account bound to this browser's pending cookie is confirmed. */
	verified?: boolean;
	/**
	 * Set only alongside `verified: true`: whether the polling request already carries a session.
	 * `false` means the email was confirmed elsewhere (another device or browser), so the page asks
	 * the reader to sign in instead of navigating into a guarded route that would bounce them.
	 */
	signedIn?: boolean;
	/**
	 * The account email a verification code was sent to. Returned ONLY on the
	 * `requiresVerification` branch of a password sign-in, so a reader who signed in by USERNAME can
	 * still be routed to `/verify` with the address it needs. Safe to disclose there: GoTrue checks
	 * the password before it reports an unconfirmed email, so the branch is reachable only by
	 * somebody who already holds the account's credentials.
	 */
	email?: string;
	/**
	 * Whether the confirmation email was dispatched when a new account was provisioned. `false`
	 * means the account exists but GoTrue refused the send, so `/verify` must offer Resend at once
	 * rather than open on a countdown for a code that never left.
	 */
	verificationSent?: boolean;
}

/** The outcome of {@link AuthBackendService.verifyAccessToken} that admits the token. */
export interface AccessTokenCheck {
	/** `true` when the signature was checked; `false` when a dev stub session is trusted by presence. */
	verified: boolean;
}
// #endregion

// #region Access-token verification
const SESSION_UNAVAILABLE_MESSAGE =
	"We couldn't check your session right now. Try again in a moment.";

let verifier: { config: string; instance: AccessTokenVerifier } | null = null;

function projectVerifier(): AccessTokenVerifier {
	const { supabaseUrl, supabaseJwtSecret } = serverEnv();
	const jwksUrl = supabaseUrl ? jwksUrlFor(supabaseUrl) : undefined;
	const config = `${jwksUrl ?? ""}\n${supabaseJwtSecret ?? ""}`;
	if (verifier?.config !== config) {
		verifier = {
			config,
			instance: createAccessTokenVerifier({ jwksUrl, hsSecret: supabaseJwtSecret }),
		};
	}
	return verifier.instance;
}
// #endregion

/** Sentinel code the MVP stubs treat as the deterministic failure path. */
const SENTINEL_BAD_CODE = "000000";

function appOrigin(): string {
	return serverEnv().appUrl.replace(/\/+$/, "");
}

export class AuthBackendService {
	// #region Request scope
	/**
	 * Run `fn` with `address` as the client address every GoTrue call inside it forwards
	 * (`X-Forwarded-For`), so GoTrue's per-IP limits count the client, not this server (IW-H3).
	 */
	static withClientAddress<T>(address: string, fn: () => T): T {
		return runWithClientAddress(address, fn);
	}
	// #endregion

	// #region Account creation & sign-in
	/**
	 * Provision a new account.
	 *
	 * Live paths (`AUTH_BACKEND_LIVE=true`):
	 *  - **Individual, email/password** — admin-create the `auth.users` identity with the onboarding
	 *    metadata; the `on_auth_user_created` trigger (migration 0304) provisions `org.users_public`,
	 *    the email row, the persona profile, session context, and the audit entry. Email unconfirmed →
	 *    the confirmation email is dispatched, then `requiresVerification: true`.
	 *  - **Individual, OAuth completion** — the caller is already authenticated (they OAuth'd, landed
	 *    profile-less on `/join`), so provision in-context via the `complete_onboarding` RPC. OAuth
	 *    email is pre-verified → `requiresVerification: false`.
	 *  - **Enterprise** — an owner under 18 is refused before anything is written. Otherwise admin-create
	 *    the owner identity, then provision the owner's profile, the enterprise and the owner membership
	 *    atomically via the `create_enterprise` RPC (migrations 0314/0315), under the first derived
	 *    `@handle` it does not refuse as taken (`23505`). When the RPC fails, the owner identity is
	 *    deleted again. Email unconfirmed → the confirmation email is dispatched, then
	 *    `requiresVerification: true`.
	 *
	 * Before any live path writes, a name the public-copy floor refuses is answered under its field
	 * (`org.check_public_name`; PRD-D24, Decision #748), and an enterprise's legal and trading names are
	 * screened (Sightengine; PRD-D23). Only a path that skips this form meets provisioning's fallback,
	 * which withholds a refused name rather than failing the sign-up.
	 *
	 * Every refusal GoTrue or the database returns is answered with {@link JOIN_REFUSED} (or its
	 * enterprise / onboarding sibling), never the raw text, so `/join` does not reveal whether an
	 * address already has an account.
	 *
	 * The admin create sends no mail of its own, so both unconfirmed paths dispatch explicitly through
	 * {@link dispatchConfirmation}, with the service role, because the route already spent the
	 * request's Turnstile token verifying the sign-up (Decision #447). A refused send does not fail the
	 * signup — the account already exists, and a retry would only meet "already registered" — it is
	 * reported as `verificationSent: false` so `/verify` offers Resend immediately.
	 *
	 * Stub path (default): reports `requiresVerification: true` and a simulated send without touching
	 * Supabase.
	 */
	/**
	 * Refuse an under-13 date of birth and keep nothing (Decision #208). An email sign-up has written
	 * nothing yet; an OAuth sign-up's identity already exists, so it is deleted through
	 * `public.discard_underage_signup` — the caller's own, profile-less identity only. The refusal
	 * carries {@link UNDER_MINIMUM_REASON} (the route locks this browser session) and whether the
	 * identity went (the route then clears its session cookies). Nothing about the person is logged.
	 */
	static async refuseUnderMinimum(
		input: Pick<ProvisionIndividualInput, "oauth" | "accessToken" | "dob" | "timeZone">,
	): Promise<ServiceResult<AuthPayload>> {
		let discarded = false;
		if (input.oauth && input.accessToken && isAuthBackendLive()) {
			const { data, error } = await getUserClient(input.accessToken).rpc(
				"discard_underage_signup",
				{
					p_dob: input.dob,
					p_zone: input.timeZone ?? null,
				},
			);
			if (error) {
				console.error("[auth:discard-underage]", error.code);
				return fail(503, {
					message: "We couldn't finish this just now. Please try again in a moment.",
				});
			}
			discarded = data === true;
		}
		return fail(422, {
			errors: { dob: UNDER_MINIMUM_REFUSAL },
			details: { reason: UNDER_MINIMUM_REASON, discarded },
		});
	}

	static async provisionAccount(input: ProvisionAccountInput): Promise<ServiceResult<AuthPayload>> {
		// Age-gate is re-derived server-side; the client's `restricted` flag is never trusted.
		const person = input.type === "individual" ? input : input.owner;
		const bracket = bracketFromDob(person.dob, person.timeZone);
		if (!isJoinable(bracket)) {
			return AuthBackendService.refuseUnderMinimum(person);
		}
		if (input.type === "individual") {
			// Password is required unless this is an SSO/OAuth signup (which sets its own credential).
			const passwordProblem = input.oauth ? null : passwordIssue(input.password ?? "");
			if (passwordProblem) return fail(422, { errors: { password: passwordProblem } });
		} else if (bracket === "restricted") {
			// The owner holds the enterprise's seat, and no minor holds one (Decision #208).
			return fail(422, { errors: { dob: ENTERPRISE_OWNER_MINOR_REFUSAL } });
		}
		if (input.acceptTerms !== true) {
			return fail(422, { errors: { acceptTerms: LEGAL_ACCEPTANCE_REQUIRED } });
		}

		if (!isAuthBackendLive()) {
			const closed = refuseFixtures("auth");
			if (closed) return closed;
			return ok({
				requiresVerification: true,
				verificationSent: true,
				redirectTo: input.redirectTo,
			});
		}

		// A name the public-copy floor refuses is answered under its field before anything is created
		// (PRD-D24, Decision #748); provisioning would only withhold it.
		const refusedName = await checkPublicName(
			person.firstName,
			person.lastName,
			input.type === "enterprise" ? OWNER_NAME_FIELDS : PERSON_NAME_FIELDS,
		);
		if (refusedName) return refusedName;
		if (input.type === "enterprise") {
			// The enterprise's names are public copy: screened (Sightengine) before the owner exists,
			// as every organisation's name is (PRD-D23, Decision #748).
			const screened = await screenPublicText("profile", {
				legalName: input.enterprise.legalName,
				tradingName: input.enterprise.tradingName,
			}, undefined);
			if (!screened.ok) return screened as ServiceResult<never>;
		}

		try {
			if (input.type === "enterprise") {
				const admin = getServiceClient();
				const { data: created, error } = await admin.auth.admin.createUser({
					email: input.corporateEmail,
					password: input.password,
					email_confirm: false,
					user_metadata: {
						objective: "enterprise",
						locale: input.locale ?? null,
						display_currency: input.displayCurrency ?? null,
					},
				});
				if (error || !created?.user) {
					console.error("[auth:join]", error?.code ?? error?.status ?? "no-user");
					return fail(422, { message: JOIN_REFUSED });
				}
				// The owner account and the enterprise are two writes. When the second fails (a taken
				// handle surfaces as a unique_violation), the first is undone, so a retry with the same
				// address is not refused as "already registered" (IW-H8). The RPC's own re-check is the
				// owner's handle probe: a taken one (23505) unwinds the call whole, and the next derived
				// handle is tried.
				const usernames = ownerHandleCandidates(input.owner.firstName, input.owner.lastName);
				let rpcFailed = true;
				let websiteRefusal: PublicCopyRefusal | null = null;
				try {
					for (const username of usernames) {
						const { error: rpcError } = await admin.rpc("create_enterprise", {
							p_owner: created.user.id,
							p_payload: {
								...input.enterprise,
								owner: { ...input.owner, username },
								legalAcceptance: currentLegalVersions(),
							},
						});
						if (rpcError) console.error("[auth:create-enterprise]", rpcError.code);
						rpcFailed = !!rpcError;
						// A website on a payment, messaging or booking host (T&S P2a, #634): say which field.
						websiteRefusal = publicCopyRefusal(rpcError);
						if (rpcError?.code !== "23505") break;
					}
				} catch (e) {
					console.error("[auth:create-enterprise]", e instanceof Error ? e.name : "error");
				}
				if (rpcFailed) {
					await AuthBackendService.discardOrphanedOwner(created.user.id);
					return fail(
						422,
						websiteRefusal
							? {
								message: websiteRefusal.message,
								errors: { [websiteRefusal.field]: websiteRefusal.message },
							}
							: { message: ENTERPRISE_REFUSED },
					);
				}
				return ok({
					requiresVerification: true,
					verificationSent:
						await AuthBackendService.dispatchConfirmation(input.corporateEmail, "provisioned") ===
							"sent",
					redirectTo: input.redirectTo,
				}, { pendingVerification: await AuthBackendService.pendingTokenFor(created.user.id) });
			}

			// Individual — build the profile metadata the 0304 provisioning reads.
			const meta = {
				first_name: input.firstName,
				last_name: input.lastName,
				username: input.username,
				dob: input.dob,
				timezone: input.timeZone ?? null,
				objective: input.intent === "freelancer" ? "freelancer" : "client",
				skills: input.skills ?? [],
				interests: input.interests ?? [],
				locale: input.locale ?? null,
				display_currency: input.displayCurrency ?? null,
				country: input.country ?? null,
				// The versions in effect today, re-checked by the database (Decision #446).
				legal_acceptance: currentLegalVersions(),
			};

			if (input.oauth) {
				if (!input.accessToken) {
					return fail(401, { message: "Your session has expired. Please sign in again." });
				}
				const user = getUserClient(input.accessToken);
				const { error } = await user.rpc("complete_onboarding", { p_payload: meta });
				if (error?.code === AGE_SQLSTATE.underMinimum) {
					return AuthBackendService.refuseUnderMinimum(input);
				}
				if (error?.code === "23505" && ALREADY_ONBOARDED.test(error.message)) {
					return ok({ requiresVerification: false, redirectTo: input.redirectTo });
				}
				if (error) {
					console.error("[auth:complete-onboarding]", error.code);
					return fail(422, { message: ONBOARDING_REFUSED });
				}
				// The new profile is unlisted, so `org.profiles_index` and every isolate's catalogue hold it.
				invalidateCatalog();
				return ok({ requiresVerification: false, redirectTo: input.redirectTo });
			}

			const admin = getServiceClient();
			const { data: created, error } = await admin.auth.admin.createUser({
				email: input.email,
				password: input.password,
				email_confirm: false,
				user_metadata: meta,
			});
			if (error || !created?.user) {
				console.error("[auth:join]", error?.code ?? error?.status ?? "no-user");
				return fail(422, { message: JOIN_REFUSED });
			}
			// `public.handle_new_user` wrote an unlisted profile with the identity: the catalogue holds it.
			invalidateCatalog();
			return ok({
				requiresVerification: true,
				verificationSent:
					await AuthBackendService.dispatchConfirmation(input.email, "provisioned") === "sent",
				redirectTo: input.redirectTo,
			}, { pendingVerification: await AuthBackendService.pendingTokenFor(created.user.id) });
		} catch (e) {
			console.error("[auth:join]", e instanceof Error ? e.name : "error");
			return fail(500, { message: JOIN_UNAVAILABLE });
		}
	}

	/**
	 * Delete an enterprise owner's GoTrue user whose enterprise could not be written. The account was
	 * created moments ago in this request and has never signed in, and it holds no profile:
	 * `create_enterprise` writes the owner's `users_public` row in the enterprise's own transaction,
	 * so a refused call leaves none. Nothing else references it. A failed delete is logged, not
	 * surfaced: the sign-up is refused either way.
	 */
	private static async discardOrphanedOwner(userId: string): Promise<void> {
		try {
			const { error } = await getServiceClient().auth.admin.deleteUser(userId);
			if (error) console.error("[auth:orphan-cleanup]", error.code ?? error.status);
		} catch (e) {
			console.error("[auth:orphan-cleanup]", e instanceof Error ? e.name : "error");
		}
	}

	/**
	 * Give a profile-less enterprise owner their profile (Decision #336, ruling I2). An owner created
	 * before step 1.6 asked for a person holds an account and an enterprise but no `org.users_public`
	 * row, so `org.fn_is_minor` fails closed for them. The dashboard guard sends them to
	 * `/join?complete=owner` at their next sign-in, and that step posts here. Every write runs under the
	 * owner's JWT, never the service role; only the read-only name check before it
	 * (`org.check_public_name`, PRD-D24) is the service role's, and a refused name is a 422 under its field.
	 *
	 * - **Under 18:** the sign-up refusals (under 13 also locks the browser session). The account is
	 *   never deleted, because it holds the enterprise: it stays profile-less, which fails closed, and
	 *   one `ops.log_entries` row names it so a person follows up ({@link flagMinorOwner}).
	 * - **18 or over:** the first derived `@handle` ({@link ownerHandleCandidates}) that
	 *   `org.check_handle` reports free, across the one handle namespace, goes to
	 *   `public.complete_onboarding` as a private client profile, as `create_enterprise` writes a new
	 *   owner's. A handle claimed between the check and the write moves on to the next, and a profile
	 *   that already exists (a second tab) is a success. A private profile is outside
	 *   `org.profiles_index`, so the catalogue is not invalidated.
	 *
	 * The token still says `onboarded: false` afterwards: `/api/auth/join` re-issues the session onto its
	 * answer (Decision #666), and the dashboard guard renews a stale one before acting on it (Decision
	 * #87 (C)). Stub: the age refusals hold; success touches nothing.
	 */
	static async completeOwnerProfile(
		input: CompleteOwnerProfileInput,
	): Promise<ServiceResult<AuthPayload>> {
		const bracket = bracketFromDob(input.dob, input.timeZone);
		if (bracket === "unknown") return fail(422, { errors: { dob: "Enter a real date of birth." } });
		if (input.acceptTerms !== true) {
			return fail(422, { errors: { acceptTerms: LEGAL_ACCEPTANCE_REQUIRED } });
		}
		if (!isAuthBackendLive()) {
			const closed = refuseFixtures("auth");
			if (closed) return closed;
			return bracket === "full"
				? ok({ requiresVerification: false, redirectTo: input.redirectTo })
				: AuthBackendService.refuseMinorOwner(bracket);
		}
		if (!input.accessToken) return fail(401, { message: SESSION_EXPIRED_MESSAGE });
		if (bracket !== "full") {
			await AuthBackendService.flagMinorOwner(input.accessToken, input.userId, bracket);
			return AuthBackendService.refuseMinorOwner(bracket);
		}
		// The owner's name meets the public-copy floor under its field first (PRD-D24, Decision #748).
		const refusedName = await checkPublicName(input.firstName, input.lastName, PERSON_NAME_FIELDS);
		if (refusedName) return refusedName;

		const user = getUserClient(input.accessToken);
		const meta = {
			first_name: input.firstName,
			last_name: input.lastName,
			dob: input.dob,
			timezone: input.timeZone ?? null,
			objective: "client",
			visibility: "private",
			locale: input.locale ?? null,
			display_currency: input.displayCurrency ?? null,
			legal_acceptance: currentLegalVersions(),
		};
		try {
			for (const username of ownerHandleCandidates(input.firstName, input.lastName)) {
				const { data: probe, error: probeError } = await user.schema("org").rpc("check_handle", {
					p_handle: username,
				});
				if (probeError) {
					console.error("[auth:owner-completion]", probeError.code);
					return fail(422, { message: ONBOARDING_REFUSED });
				}
				if ((probe as { available?: unknown } | null)?.available !== true) continue;

				const { error } = await user.rpc("complete_onboarding", {
					p_payload: { ...meta, username },
				});
				if (!error || (error.code === "23505" && ALREADY_ONBOARDED.test(error.message))) {
					return ok({ requiresVerification: false, redirectTo: input.redirectTo });
				}
				if (error.code !== "23505") {
					console.error("[auth:owner-completion]", error.code);
					return fail(422, { message: ONBOARDING_REFUSED });
				}
			}
		} catch (e) {
			console.error("[auth:owner-completion]", e instanceof Error ? e.name : "error");
			return fail(500, { message: JOIN_UNAVAILABLE });
		}
		return fail(422, { message: ONBOARDING_REFUSED });
	}

	/**
	 * The sign-up refusals for an owner under 18: under 13 carries {@link UNDER_MINIMUM_REASON}, so the
	 * route locks the browser session, and nothing is discarded (the account holds the enterprise).
	 */
	private static refuseMinorOwner(bracket: AgeBracket): ServiceResult<AuthPayload> {
		return bracket === "blocked"
			? fail(422, {
				errors: { dob: UNDER_MINIMUM_REFUSAL },
				details: { reason: UNDER_MINIMUM_REASON, discarded: false },
			})
			: fail(422, { errors: { dob: ENTERPRISE_OWNER_MINOR_REFUSAL } });
	}

	/**
	 * Leave one `ops.log_entries` row for a person to follow up: a profile-less owner gave a date of
	 * birth under 18, and their account can neither be deleted (it holds the enterprise) nor act (it
	 * has no profile). Written as the owner. `user_id` stays NULL because it keys onto a profile they do
	 * not have, so the account's id rides in `data`; the date of birth is never written. A failed write
	 * goes to the console instead and is never surfaced: the refusal stands either way.
	 */
	private static async flagMinorOwner(
		accessToken: string,
		userId: string | undefined,
		bracket: AgeBracket,
	): Promise<void> {
		const data = { owner: userId ?? null, bracket };
		try {
			const { error } = await getUserClient(accessToken).schema("ops").from("log_entries")
				.insert({
					client_id: crypto.randomUUID(),
					level: "warn",
					message: MINOR_OWNER_LOG,
					occurred_at: new Date().toISOString(),
					source: "server",
					scope: "auth.owner-completion",
					data,
					user_id: null,
				});
			if (error) console.error("[auth:owner-completion] flag not stored", error.code, data);
		} catch (e) {
			console.error(
				"[auth:owner-completion] flag not stored",
				e instanceof Error ? e.name : e,
				data,
			);
		}
	}

	/**
	 * Authenticate with an email OR username plus password. Live: a username is resolved to the
	 * account's email first ({@link resolveUsernameEmail}), then the GoTrue password grant → return
	 * the session (the route mints the cookie); flag `requiresVerification` when the identity's email
	 * is unconfirmed. Stub: succeeds without a session.
	 *
	 * Every failure — unknown username, unknown email, wrong password — answers with ONE generic
	 * refusal. A distinct "no such username" would turn the sign-in form into a handle-enumeration
	 * oracle, and the discovery surfaces already decide which handles are public. GoTrue's CAPTCHA
	 * refusal is the one exception: it is decided before any account is looked at, so it reveals
	 * nothing, and it answers with the retryable CAPTCHA message.
	 */
	static async authenticate(input: AuthenticateInput): Promise<ServiceResult<AuthPayload>> {
		if (!isAuthBackendLive()) {
			const closed = refuseFixtures("auth");
			if (closed) return closed;
			return ok({ requiresVerification: false, redirectTo: input.redirectTo });
		}
		try {
			const email = isEmailIdentifier(input.identifier)
				? input.identifier
				: await AuthBackendService.resolveUsernameEmail(input.identifier);
			if (!email) return fail(401, { message: INVALID_CREDENTIALS });

			const anon = getAnonClient();
			const { data, error } = await anon.auth.signInWithPassword({
				email,
				password: input.password,
				options: { captchaToken: input.captchaToken },
			});
			if (isGoTrueCaptchaRefusal(error)) return captchaRefused();
			if (error) {
				// GoTrue reports an unconfirmed email distinctly (and only AFTER the password checks
				// out); everything else is a credential failure, kept generic.
				if (/confirm/i.test(error.message)) {
					const userId = await AuthBackendService.resolveSignInUserId(email);
					return ok(
						{ requiresVerification: true, redirectTo: input.redirectTo, email },
						{
							pendingVerification: userId
								? await AuthBackendService.pendingTokenFor(userId)
								: undefined,
						},
					);
				}
				return fail(401, { message: INVALID_CREDENTIALS });
			}
			const session = toSession(data.session);
			return ok(
				{ requiresVerification: false, redirectTo: input.redirectTo },
				{ session: session && { ...session, remember: input.remember ?? false } },
			);
		} catch (e) {
			return fail(500, { message: e instanceof Error ? e.message : "Sign-in failed." });
		}
	}

	/**
	 * Resolve a username to the email GoTrue authenticates. An administrative read on purpose: the
	 * caller holds no session yet, so an RLS-scoped read would (correctly) show them nothing. The
	 * email comes from the GoTrue identity rather than `org.user_emails`, because it is the identity's
	 * address the password grant is checked against. `null` for an unknown username; the caller owes
	 * that the same refusal as a wrong password.
	 */
	private static async resolveUsernameEmail(username: string): Promise<string | null> {
		const db = getServiceClient();
		const { data, error } = await db
			.schema("org")
			.from("users_public")
			.select("user_id, username")
			.in("username", usernameCandidates(username))
			.limit(2);
		if (error || !data) return null;
		const match = pickUsernameMatch(username, data as UsernameRow[]);
		if (!match) return null;
		const { data: found } = await db.auth.admin.getUserById(match.user_id);
		return str(found?.user?.email) ?? null;
	}

	/**
	 * Verify a presented access token locally — signature (project JWKS, or HS256 with
	 * `SUPABASE_JWT_SECRET`), expiry, and that it is a signed-in user's session token
	 * (`core/access-token.ts`). No GoTrue round trip on the common path: the JWKS is cached.
	 *
	 * `ok` with `verified: true` → trust it. `401` → refused (tampered, expired, foreign, or no key to
	 * check it with). `503` → the keys could not be obtained; nothing is known about the token.
	 *
	 * Stub (auth backend not live, outside production): `ok` with `verified: false` — there is no
	 * issuer to verify against, and the stub and `dev:mock` sessions are opaque or hand-made tokens, so
	 * presence is all there is. Production always verifies, whatever the gate says.
	 */
	static async verifyAccessToken(token: string): Promise<ServiceResult<AccessTokenCheck>> {
		if (!token) return fail(401, { message: SESSION_EXPIRED_MESSAGE });
		if (!isAuthBackendLive() && serverEnv().appEnv !== "production") {
			return ok({ verified: false });
		}
		const verdict = await projectVerifier().verify(token);
		if (verdict.status === "valid") return ok({ verified: true });
		if (verdict.status === "unavailable") {
			return fail(503, { message: SESSION_UNAVAILABLE_MESSAGE });
		}
		return fail(401, { message: SESSION_EXPIRED_MESSAGE, details: { reason: verdict.reason } });
	}

	/**
	 * Renew a session from its refresh token — the previously-missing half of the session lifecycle.
	 *
	 * The access token is short-lived (~1h; GoTrue's `expires_in`) while the refresh token lives 30
	 * days, so an active session must be **silently renewed** rather than dropped the moment the access
	 * token expires. This is the single renewal primitive behind both the dashboard guard's
	 * refresh-before-redirect and the `/api/auth/refresh` endpoint the client 401-interceptor calls; on
	 * success the caller mints fresh `sb-*` cookies from the returned {@link SessionTokens}.
	 *
	 * Live (`AUTH_BACKEND_LIVE=true`): GoTrue `refreshSession({ refresh_token })` → rotated tokens; a
	 * spent/revoked refresh token yields a 401 so the caller clears the session and bounces to sign-in,
	 * while an unreachable or failing GoTrue yields a 503 and the caller keeps the cookies
	 * ({@link refreshFailure}). Stub (default): re-mints the (opaque) session so the silent-refresh
	 * path is exercisable without a wired GoTrue. It grants **no access** — RLS + the `(dashboard)` guard remain the real gates — and
	 * is only ever reached when a `sb-refresh-token` cookie is actually presented (the stub sign-in
	 * sets none), so a normal dev session never triggers it.
	 */
	static async refreshSession(refreshToken: string): Promise<ServiceResult<AuthPayload>> {
		if (!refreshToken) {
			return fail(401, { message: SESSION_EXPIRED_MESSAGE });
		}
		if (!isAuthBackendLive()) {
			const closed = refuseFixtures("auth");
			if (closed) return closed;
			return ok({}, {
				session: { accessToken: refreshToken, refreshToken, expiresIn: 3600 },
			});
		}
		try {
			const anon = getAnonClient();
			const { data, error } = await anon.auth.refreshSession({ refresh_token: refreshToken });
			const session = toSession(data?.session);
			if (error || !session) return refreshFailure(error);
			return ok({}, { session });
		} catch (e) {
			console.error("[auth:refresh]", e instanceof Error ? e.message : e);
			return refreshFailure(e);
		}
	}

	/**
	 * Sign out — revoke the session server-side. The authoritative sign-out is the thin route clearing
	 * the HttpOnly `sb-*` cookies (the browser can no longer present a session); this call is
	 * best-effort defence-in-depth on top: when live, it revokes the refresh token at GoTrue so a
	 * copied token can't be silently refreshed later.
	 *
	 * Live (`AUTH_BACKEND_LIVE=true`): admin `signOut(accessToken, "global")` revokes every session for
	 * the identity. Stub (default) / no token: a no-op success — cookie clearing alone ends the session.
	 * Always succeeds: a failed revocation must never block the user from signing out (the cookies are
	 * cleared regardless), so any error is swallowed.
	 */
	static async signOut(input: { accessToken?: string }): Promise<ServiceResult<AuthPayload>> {
		if (!isAuthBackendLive() || !input.accessToken) {
			return ok({});
		}
		try {
			await getServiceClient().auth.admin.signOut(input.accessToken, "global");
		} catch {
			// Non-blocking: cookie clearing (in the route) is the real sign-out; revocation is a bonus.
		}
		return ok({});
	}
	// #endregion

	// #region Email verification
	/**
	 * Confirm an email with the 6-digit code. Live: exchange the code with GoTrue (`verifyOtp`) and
	 * mint the session cookie. Stub: rejects the sentinel `000000`, accepts any other 6-digit code.
	 */
	static async confirmEmail(input: ConfirmEmailInput): Promise<ServiceResult<AuthPayload>> {
		if (input.code === SENTINEL_BAD_CODE) {
			return fail(422, { message: "That code didn't match. Check the digits and try again." });
		}
		if (!isAuthBackendLive()) {
			const closed = refuseFixtures("auth");
			if (closed) return closed;
			return ok({ redirectTo: input.redirectTo });
		}
		try {
			if (!input.email) {
				return fail(422, {
					message: "We couldn't verify the code without your email. Please retry.",
				});
			}
			const anon = getAnonClient();
			const { data, error } = await anon.auth.verifyOtp({
				email: input.email,
				token: input.code,
				type: "email",
			});
			if (error) {
				return fail(422, { message: "That code didn't match. Check the digits and try again." });
			}
			return ok({ redirectTo: input.redirectTo }, { session: toSession(data.session) });
		} catch (e) {
			return fail(500, { message: e instanceof Error ? e.message : "Verification failed." });
		}
	}

	/**
	 * Confirm an email from the link in the confirmation email. Live: exchange the `token_hash` with
	 * GoTrue (`verifyOtp`) and mint the session cookie on whichever device opened the link — the
	 * `/verify` tab that started the signup picks the confirmation up through its status poll. Stub:
	 * succeeds without a session.
	 */
	static async confirmEmailLink(input: ConfirmEmailLinkInput): Promise<ServiceResult<AuthPayload>> {
		if (!isAuthBackendLive()) {
			const closed = refuseFixtures("auth");
			if (closed) return closed;
			return ok({ redirectTo: input.redirectTo });
		}
		try {
			const { data, error } = await getAnonClient().auth.verifyOtp({
				token_hash: input.tokenHash,
				type: "email",
			});
			if (error) {
				return fail(422, { message: "That confirmation link has expired or was already used." });
			}
			return ok({ redirectTo: input.redirectTo }, { session: toSession(data.session) });
		} catch (e) {
			return fail(500, { message: e instanceof Error ? e.message : "Verification failed." });
		}
	}

	/**
	 * The `/verify` confirmation poll (Decision #185). Answers only for the account named by this
	 * browser's signed pending-verification cookie; any other caller gets the uniform
	 * `{ verified: false }`, and every poll is rate-limited (see {@link resolveVerificationStatus}).
	 * Live: confirmation is GoTrue's `email_confirmed_at` on that account. Stub: never confirmed.
	 */
	static async getVerificationStatus(
		input: VerificationPollInput,
	): Promise<ServiceResult<AuthPayload>> {
		return resolveVerificationStatus(input, {
			key: await AuthBackendService.pendingKey(),
			limiter: verificationPollLimiter,
			isConfirmed: (userId) => AuthBackendService.isEmailConfirmed(userId),
		});
	}

	private static async isEmailConfirmed(userId: string): Promise<boolean> {
		if (!isAuthBackendLive()) return false;
		const { data, error } = await getServiceClient().auth.admin.getUserById(userId);
		if (error) {
			if (error.status === 404) return false;
			throw new Error(`Confirmation lookup failed: ${error.message}`, { cause: error });
		}
		return Boolean(data.user?.email_confirmed_at);
	}

	private static pendingKey(): Promise<CryptoKey | null> {
		const root = serverEnv().supabaseServiceRoleKey;
		return root ? pendingVerificationKey(root) : Promise.resolve(null);
	}

	private static async pendingTokenFor(userId: string): Promise<string | undefined> {
		const key = await AuthBackendService.pendingKey();
		return key ? await mintPendingVerification(userId, key) : undefined;
	}

	/**
	 * The account whose GoTrue sign-in address is `email`, for an unconfirmed sign-in whose password
	 * GoTrue already accepted. `org.user_emails` narrows the candidates (an address can also be another
	 * person's secondary); the GoTrue identity decides. `null` when nothing matches or a read fails —
	 * the caller then sets no pending cookie, and the code on `/verify` still works.
	 */
	private static async resolveSignInUserId(email: string): Promise<string | null> {
		try {
			const db = getServiceClient();
			const { data, error } = await db
				.schema("org")
				.from("user_emails")
				.select("user_id")
				.in("email", [...new Set([email, email.toLowerCase()])])
				.limit(5);
			if (error || !data) return null;
			const wanted = email.toLowerCase();
			for (const row of data as Array<{ user_id: string }>) {
				const { data: found } = await db.auth.admin.getUserById(row.user_id);
				if (found?.user?.email?.toLowerCase() === wanted) return row.user_id;
			}
			return null;
		} catch {
			return null;
		}
	}

	/**
	 * Re-issue the verification email. Live: GoTrue resend, carrying the person's Turnstile token.
	 * Reports success whatever the send did — a distinct refusal (e.g. GoTrue's per-user frequency
	 * limit) exists only for a real account, so surfacing it would make this endpoint an
	 * account-enumeration oracle. A CAPTCHA refusal is decided before any account is looked at, so it
	 * alone is answered (Decision #447).
	 */
	static async resendVerification(
		input: { email?: string; captchaToken?: string },
	): Promise<ServiceResult<AuthPayload>> {
		if (!isAuthBackendLive()) {
			const closed = refuseFixtures("auth");
			if (closed) return closed;
		}
		if (isAuthBackendLive() && input.email) {
			const sent = await AuthBackendService.dispatchConfirmation(input.email, {
				captchaToken: input.captchaToken,
			});
			if (sent === "captcha") return captchaRefused();
		}
		return ok({});
	}

	/**
	 * Send the signup confirmation email (the 6-digit code) for an unconfirmed account through GoTrue's
	 * mailer. The admin `createUser` that provisions accounts never sends mail — only GoTrue's public
	 * endpoints do — so this is the one door every confirmation email leaves through. supabase-js
	 * RETURNS a refused send as `{ error }` rather than throwing, so the result is read, not assumed.
	 *
	 * GoTrue's resend is CAPTCHA-gated (Decision #447). A person's resend carries their token through
	 * the anon client. The send that follows `/join` (`"provisioned"`) goes through the service client
	 * instead: the app already spent that request's single-use token verifying the sign-up, and
	 * GoTrue's check skips admin credentials.
	 *
	 * `emailRedirectTo` is the app's bare origin: `confirmation.html` builds its button and logo URLs
	 * on `{{ .RedirectTo }}`, and GoTrue substitutes `site_url` (also a bare origin) when it refuses a
	 * redirect, so either value yields a working link.
	 */
	private static async dispatchConfirmation(
		email: string,
		via: "provisioned" | { captchaToken: string | undefined },
	): Promise<"sent" | "failed" | "captcha"> {
		try {
			const client = via === "provisioned" ? getServiceClient() : getAnonClient();
			const { error } = await client.auth.resend({
				type: "signup",
				email,
				options: {
					emailRedirectTo: appOrigin(),
					captchaToken: via === "provisioned" ? undefined : via.captchaToken,
				},
			});
			if (isGoTrueCaptchaRefusal(error)) return "captcha";
			if (error) console.error("[auth:confirmation-send]", error.code ?? error.status);
			return error ? "failed" : "sent";
		} catch (e) {
			console.error("[auth:confirmation-send]", e instanceof Error ? e.name : "error");
			return "failed";
		}
	}
	// #endregion

	// #region Password recovery
	/**
	 * Begin password recovery. Anti-enumeration: reports success regardless of whether the address
	 * has an account. Live: GoTrue sends the recovery email (recovery.html template), whose links hang
	 * off the bare origin passed as `redirectTo` (see {@link dispatchConfirmation}). GoTrue's recover is
	 * CAPTCHA-gated, so the person's Turnstile token rides along; its refusal is decided before any
	 * account is looked at, so it alone is answered (Decision #447).
	 *
	 * `signedInUserId` is a verified session's user (Settings → Password's "Email me a link"). When the
	 * address is that account's own sign-in email, the link goes out through the service client, which
	 * GoTrue's CAPTCHA skips: the person already passed it at sign-in. Any other address still needs
	 * a token.
	 */
	static async requestPasswordReset(
		input: { email: string; redirectTo: string; captchaToken?: string; signedInUserId?: string },
	): Promise<ServiceResult<AuthPayload>> {
		if (!isAuthBackendLive()) {
			const closed = refuseFixtures("auth");
			if (closed) return closed;
		}
		if (isAuthBackendLive()) {
			try {
				const ownAddress = input.signedInUserId
					? await AuthBackendService.isSignInEmailOf(input.signedInUserId, input.email)
					: false;
				const client = ownAddress ? getServiceClient() : getAnonClient();
				const { error } = await client.auth.resetPasswordForEmail(input.email, {
					redirectTo: appOrigin(),
					captchaToken: ownAddress ? undefined : input.captchaToken,
				});
				if (isGoTrueCaptchaRefusal(error)) return captchaRefused();
				if (error) console.error("[auth:recover]", error.code ?? error.status);
			} catch (e) {
				console.error("[auth:recover]", e instanceof Error ? e.name : "error");
			}
		}
		return ok({});
	}

	/** Whether `email` is the GoTrue identity email of `userId` (case-insensitive). */
	private static async isSignInEmailOf(userId: string, email: string): Promise<boolean> {
		const { data, error } = await getServiceClient().auth.admin.getUserById(userId);
		if (error || !data.user?.email) return false;
		return data.user.email.trim().toLowerCase() === email.trim().toLowerCase();
	}

	/**
	 * Complete password recovery: verify the recovery code, then set the new password as the
	 * now-authenticated user. Live: GoTrue `verifyOtp(type:"recovery")` → `updateUser` on the same
	 * per-call client, the only one holding the fresh recovery session (`updateUser` reads the
	 * client's own session, never a bearer header). Stub: rejects the sentinel `000000`. No session
	 * cookie is minted — the flow returns to `/login` to sign in fresh.
	 */
	static async resetPassword(input: ResetPasswordInput): Promise<ServiceResult<AuthPayload>> {
		if (input.code === SENTINEL_BAD_CODE) {
			return fail(422, { message: "That code didn't match or has expired." });
		}
		if (!isAuthBackendLive()) {
			const closed = refuseFixtures("auth");
			if (closed) return closed;
			return ok({ redirectTo: input.redirectTo });
		}
		try {
			const recovery = getAnonClient();
			const { data, error } = await recovery.auth.verifyOtp({
				email: input.email,
				token: input.code,
				type: "recovery",
			});
			if (error || !data.session) {
				return fail(422, { message: "That code didn't match or has expired." });
			}
			const { error: updateError } = await recovery.auth.updateUser({ password: input.password });
			if (updateError) {
				return fail(422, { message: updateError.message ?? "We couldn't update your password." });
			}
			return ok({ redirectTo: input.redirectTo });
		} catch (e) {
			return fail(500, { message: e instanceof Error ? e.message : "Password reset failed." });
		}
	}
	// #endregion

	// #region Google OAuth (PKCE)
	/**
	 * Begin the Google OAuth handshake. Returns the provider authorize URL and the {@link CookieStore}
	 * holding the PKCE code-verifier the route must persist (as a short-lived cookie) so the callback
	 * can complete the exchange. Non-live: no URL (the route falls back to its simulated prefill).
	 */
	static async startGoogleOAuth(
		input: { callbackUrl: string },
	): Promise<{ url: string | null; store: CookieStore; error?: string }> {
		const store = new CookieStore();
		if (!isAuthBackendLive()) return { url: null, store };
		const client = getOAuthClient(store);
		const { data, error } = await client.auth.signInWithOAuth({
			provider: "google",
			options: { redirectTo: input.callbackUrl, skipBrowserRedirect: true },
		});
		return { url: data?.url ?? null, store, error: error?.message };
	}

	/**
	 * Complete the Google OAuth handshake: exchange the `code` (with the round-tripped PKCE verifier
	 * in `cookies`) for a session, resolve whether the identity has a Projective profile yet, and
	 * surface the Google-provided identity for pre-filling `/join`. The returned {@link CookieStore}'s
	 * `diff()` lets the route clear the spent verifier cookie.
	 */
	static async exchangeOAuthCode(
		input: { code: string; cookies: Record<string, string> },
	): Promise<{
		session?: SessionTokens;
		identity?: { firstName?: string; lastName?: string; email?: string; avatar?: string };
		isNewUser: boolean;
		store: CookieStore;
		error?: string;
	}> {
		const store = new CookieStore(input.cookies);
		if (useMocks()) {
			return {
				isNewUser: true,
				store,
				error: "Google sign-in isn't available in this environment.",
			};
		}
		const client = getOAuthClient(store);
		const { data, error } = await client.auth.exchangeCodeForSession(input.code);
		if (error || !data.session) {
			return { isNewUser: true, store, error: error?.message ?? "OAuth exchange failed." };
		}

		const user = data.session.user;
		const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
		const fullName = str(meta.full_name) ?? str(meta.name);
		const identity = {
			firstName: str(meta.given_name) ?? fullName?.split(/\s+/)[0],
			lastName: str(meta.family_name) ??
				(fullName ? str(fullName.split(/\s+/).slice(1).join(" ")) : undefined),
			email: user.email ?? str(meta.email),
			avatar: str(meta.avatar_url) ?? str(meta.picture),
		};

		const isNewUser = await AuthBackendService.isNewIdentity(data.session.access_token, user.id);
		return { session: toSession(data.session), identity, isNewUser, store };
	}

	/**
	 * Whether a just-signed-in federated identity has no Projective profile yet (no
	 * `org.users_public` row), so it goes to `/join` to finish onboarding.
	 *
	 * Defaults to EXISTING: `/join` is only for a CONFIRMED brand-new identity, so a transient lookup
	 * failure must never bounce a returning user back through onboarding (root CLAUDE.md — never
	 * re-onboard an existing user; Decision #46). A genuine new user is still caught by the
	 * successful `!profile` read. The read runs as the user, and a refused read comes back in `error`
	 * rather than throwing.
	 */
	private static async isNewIdentity(accessToken: string, userId: string): Promise<boolean> {
		try {
			const { data: profile, error: readError } = await getUserClient(accessToken)
				.schema("org")
				.from("users_public")
				.select("user_id")
				.eq("user_id", userId)
				.maybeSingle();
			return !readError && !profile;
		} catch {
			// Keep the safe default (existing): we could not CONFIRM new-ness, so we do not force /join.
			return false;
		}
	}
	// #endregion

	// #region Google One Tap (ID-token grant)
	/**
	 * The One Tap client id the `/login` and `/join` page handlers hand their islands, or `null` to
	 * render no prompt: the auth backend is not live (stub or mock mode has no GoTrue to exchange
	 * with), or `GOOGLE_ONE_TAP_CLIENT_ID` is unset, the placeholder, or not a Google client id.
	 */
	static googleOneTapClientId(): string | null {
		if (!isAuthBackendLive()) return null;
		return resolveOneTapClientId(serverEnv().googleOneTapClientId);
	}

	/**
	 * Begin a One Tap prompt: the hashed nonce Google Identity Services signs into the ID token, and
	 * the cookie that keeps the raw one on the server (`services/auth/one-tap.ts`). A nonce still in
	 * the first half of its life is reused, so every open tab signs against the same one; `cookie` is
	 * then `null` and nothing is re-set. `null` overall when One Tap is off
	 * ({@link googleOneTapClientId}).
	 */
	static async beginGoogleOneTap(
		input: { cookieValue: string | undefined; nowMs?: number },
	): Promise<
		{ nonce: string; cookie: { value: string; maxAge: number } | null } | null
	> {
		if (!AuthBackendService.googleOneTapClientId()) return null;
		const nowMs = input.nowMs ?? Date.now();
		const reused = reusableNonce(input.cookieValue, nowMs);
		const nonce = reused ?? mintOneTapNonce(nowMs);
		return {
			nonce: await hashNonce(nonce.raw),
			cookie: reused
				? null
				: { value: encodeNonceCookie(nonce), maxAge: nonceLifeLeft(nonce, nowMs) },
		};
	}

	/**
	 * Exchange a One Tap ID token for a session.
	 *
	 * `nonce` is the raw value from this browser's `HttpOnly` nonce cookie (`null` when it is missing
	 * or expired). A token whose `nonce` claim is not that value's hash is refused before GoTrue is
	 * asked; GoTrue then verifies Google's signature, the audience and the nonce again
	 * (`signInWithIdToken`, `skip_nonce_check = false`). GoTrue creates the identity when it is new;
	 * whether it has a Projective profile is read exactly as the PKCE callback reads it
	 * ({@link isNewIdentity}), so a new identity finishes on `/join?oauth=google` and a returning one
	 * lands on its return path.
	 *
	 * No Turnstile token: GoTrue's CAPTCHA covers the password grant only, never the `id_token` grant,
	 * and a Google-signed token for this client is itself the proof a person signed in at Google, as
	 * the PKCE redirect is. The route's `one_tap` throttle bounds the attempts per client address.
	 *
	 * Every refusal is the one {@link ONE_TAP_REFUSED}; GoTrue's text never reaches the browser.
	 */
	static async exchangeGoogleIdToken(
		input: { credential: string; nonce: string | null },
	): Promise<ServiceResult<{ isNewUser: boolean }>> {
		if (!AuthBackendService.googleOneTapClientId()) {
			return fail(404, { message: ONE_TAP_UNAVAILABLE });
		}
		if (!input.nonce || !isCredentialShape(input.credential)) {
			return fail(401, { message: ONE_TAP_REFUSED });
		}
		if (!await credentialCarriesNonce(input.credential, input.nonce)) {
			return fail(401, { message: ONE_TAP_REFUSED });
		}
		try {
			const { data, error } = await getAnonClient().auth.signInWithIdToken({
				provider: "google",
				token: input.credential,
				nonce: input.nonce,
			});
			const session = toSession(data?.session);
			if (error || !data?.session || !session) return fail(401, { message: ONE_TAP_REFUSED });
			const isNewUser = await AuthBackendService.isNewIdentity(
				data.session.access_token,
				data.session.user.id,
			);
			return ok({ isNewUser }, { session });
		} catch {
			return fail(503, { message: ONE_TAP_UNAVAILABLE });
		}
	}
	// #endregion

	// #region Enterprise SSO (SAML/OIDC)
	/**
	 * Resolve a corporate email domain to its registered SAML/OIDC identity provider and begin the
	 * handshake. Live: `signInWithSSO({ domain })` returns the IdP authorize URL; the PKCE verifier is
	 * written to the {@link CookieStore} (the route persists it as a short-lived cookie) so the shared
	 * `/api/auth/callback` can complete the exchange — SSO and OAuth converge on the same callback.
	 *
	 * Returns `{ url: null, message }` when no provider is configured for the domain (or non-live), so
	 * the login panel shows a friendly note instead of redirecting.
	 *
	 * `enabled` is the caller's `isSsoEnabled(req)` (`core/sso-gate.ts`; Decision #336, ruling S7
	 * (b)). While it is false the entry does not exist: the answer is `{ url: null, disabled: true }`,
	 * GoTrue is never asked, and the route answers 404.
	 */
	static async resolveSso(
		input: { domain: string; callbackUrl: string; enabled: boolean },
	): Promise<{ url: string | null; store: CookieStore; message?: string; disabled?: true }> {
		const store = new CookieStore();
		if (!input.enabled) return { url: null, store, disabled: true };
		const notConfigured = `No SSO provider is configured for ${input.domain} yet.`;
		if (!isAuthBackendLive()) return { url: null, store, message: notConfigured };
		try {
			const client = getOAuthClient(store);
			const { data, error } = await client.auth.signInWithSSO({
				domain: input.domain,
				options: { redirectTo: input.callbackUrl },
			});
			if (error || !data?.url) return { url: null, store, message: notConfigured };
			return { url: data.url, store };
		} catch {
			return { url: null, store, message: notConfigured };
		}
	}
	// #endregion
}
