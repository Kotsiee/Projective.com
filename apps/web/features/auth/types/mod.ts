/**
 * Shared vocabulary for the auth/onboarding feature. Imported by both the islands (client) and the
 * route/API layer (server) so the join payload shape is described in exactly one place.
 */

import type { OAuthPrefill } from "../core/oauth.ts";
import type { OneTapConfig } from "../core/gis-js.ts";
import type { ReacceptDocument } from "@features/legal/core/reaccept.ts";

/** The two onboarding shapes: a lean individual account, or a comprehensive enterprise. */
export type AccountType = "individual" | "enterprise";

/**
 * Initial account intent chosen at signup. Personas remain **additive** (PRODUCT_SPEC.md §Additive,
 * Unlockable Personas) — this only seeds the starting active context; a Client can unlock a
 * Freelancer profile later via `/become-partner`, and vice-versa.
 */
export type UserIntent = "client" | "freelancer";

/** Base permission tier for an invited stakeholder (mirrors enterprise RBAC roles). */
export type PermissionTier = "admin" | "manager" | "member" | "observer";

/** A single "invite a stakeholder" row in the Enterprise IAM step. */
export interface StakeholderInvite {
	name: string;
	email: string;
	tier: PermissionTier;
}

/** Registered business address (Enterprise "Contact" step). */
export interface BusinessAddress {
	street: string;
	city: string;
	postcode: string;
	country: string;
}

/** Individual (quick) onboarding payload. */
export interface IndividualJoinPayload {
	type: "individual";
	intent: UserIntent;
	email: string;
	password: string;
	firstName: string;
	lastName: string;
	username: string;
	dob: string;
	/** Derived server-side too; flags a 13–17 account as capability-restricted until 18. */
	restricted: boolean;
	redirectTo: string;
}

/** Enterprise (comprehensive) onboarding payload. */
export interface EnterpriseJoinPayload {
	type: "enterprise";
	/** Enterprises are buyers on Projective — always the client persona, never a seller. */
	intent: "client";
	legalName: string;
	tradingName: string;
	registrationNumber: string;
	/** Optional corporate web footprint — official website / domain. */
	website: string;
	corporateEmail: string;
	phone: string;
	address: BusinessAddress;
	employeeTier: string;
	industry: string;
	/** Free-text sector supplied when `industry` is the `"other"` catch-all (empty otherwise). */
	industryOther: string;
	departments: string[];
	invites: StakeholderInvite[];
	adminFirstName: string;
	adminLastName: string;
	password: string;
	redirectTo: string;
}

export type JoinPayload = IndividualJoinPayload | EnterpriseJoinPayload;

/** Props the `/join` route hands to the JoinExperience island (parsed server-side from the URL). */
export interface JoinFormProps {
	redirectTo: string;
	accountType: AccountType;
	/** Initial intent, or `""` when unchosen (Step 1.2 requires an explicit pick). */
	intent: UserIntent | "";
	prefill: OAuthPrefill | null;
	/**
	 * True when this browser session carries the server's under-13 lock cookie (Decision #208): the page
	 * renders the minimum-age message in place of the form, in every tab (IDENTITY LOW1 item 5).
	 */
	ageLocked?: boolean;
	/**
	 * `"owner"` on `/join?complete=owner`: a signed-in enterprise owner with no profile yet; `"terms"` on
	 * `/join?complete=terms`: a signed-in person accepting a material new version (Decision #446).
	 */
	complete?: "owner" | "terms" | null;
	/** The documents the re-accept step lists; set only with `complete: "terms"`. */
	reaccept?: readonly ReacceptDocument[];
	/** The Turnstile site key the final step's bot check renders with; `null` renders none (#447). */
	captchaSiteKey?: string | null;
	/** The Google One Tap prompt's config; `null` (or absent) renders no prompt. */
	oneTap?: OneTapConfig | null;
}

/** Shape returned by the auth API stubs. */
export interface AuthResult {
	ok: boolean;
	/** Field-keyed error messages on a 422. */
	errors?: Record<string, string>;
	/** A general (non-field) message, e.g. bad credentials. */
	message?: string;
	/** Where the client should navigate on success. */
	redirectTo?: string;
	/** Whether the next step is email verification (`/verify`). */
	requiresVerification?: boolean;
	/**
	 * Whether the next step is the two-step code (Decision #612 (C)): the password was right, and the
	 * session is held until the code is given on `/login?step=two-step`.
	 */
	twoStep?: boolean;
	/**
	 * The account email `/verify` should address, returned with `requiresVerification` — the client
	 * cannot know it when the reader signed in by username.
	 */
	email?: string;
	/**
	 * Whether a new account's confirmation email left, returned by `/api/auth/join` with
	 * `requiresVerification`. `true` opens `/verify` on the resend countdown; `false` opens it with
	 * Resend available at once and says the send failed.
	 */
	verificationSent?: boolean;
	/**
	 * Email-confirmation state, polled by `/verify` (Decision #185). `true` once the account bound to
	 * this browser's pending-verification cookie is confirmed; the poll itself never signs anyone in.
	 */
	verified?: boolean;
	/**
	 * Returned with `verified: true`: whether this browser already holds a session. `false` means the
	 * email was confirmed elsewhere, so `/verify` shows "Email confirmed — sign in".
	 */
	signedIn?: boolean;
	/**
	 * Returned by a `/join` completion by someone already signed in (Decision #666): `false` when the
	 * session was re-issued onto the answer with the new claims, `true` when it could not be and the
	 * browser still holds the token minted before the profile (the dashboard guard renews it there).
	 */
	claimsStale?: boolean;
	/**
	 * An **external** identity-provider authorize URL (Enterprise SSO). Unlike `redirectTo` (a
	 * sanitised same-origin path), this is a cross-origin GoTrue-generated URL the client navigates to
	 * directly to begin the SAML/OIDC handshake.
	 */
	ssoUrl?: string;
	/** `GET /api/auth/oauth/one-tap`: the hashed nonce Google Identity Services signs into its token. */
	nonce?: string;
}
