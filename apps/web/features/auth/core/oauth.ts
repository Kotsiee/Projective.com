import type { AccessTokenClaims } from "@projective/types/auth";
import { oauthAvatarFromMetadata, safeOAuthAvatarUrl } from "@projective/types/user";
import { MOCK_OAUTH_AVATAR } from "@web/utils/mock-assets.ts";

/**
 * OAuth pre-fill resolution.
 *
 * MVP auth supports Google OAuth (SYSTEM_ARCHITECTURE.md §Authentication). When a Google sign-in
 * succeeds but no Projective profile exists yet, the OAuth callback sends the user to `/join?oauth=google`
 * to finish onboarding. The address carries only that marker and the return path: the person's name,
 * email and picture are personal data, which a URL leaks into history, logs and the `Referer`, so
 * `/join` reads them on the server from the session the callback just signed in (IDENTITY LOW1 item 4).
 * Names are length-clamped and the avatar URL is host-allowlisted, because a token this app decodes
 * without verifying its signature is still untrusted input.
 */

/** Supported identity providers (MVP: Google only; Microsoft/GitHub/Apple are post-MVP). */
export type OAuthProvider = "google";

/** Identity fields a provider can pre-fill on the join form. */
export interface OAuthPrefill {
	provider: OAuthProvider;
	firstName?: string;
	lastName?: string;
	email?: string;
	avatar?: string;
}

function clampName(value: string | null): string | undefined {
	if (!value) return undefined;
	const trimmed = value.trim().slice(0, 60);
	return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * The sample Google identity the NON-LIVE OAuth simulation completes `/join` with: with
 * `AUTH_BACKEND_LIVE` off there is no Google session to read, and the onboarding pre-fill still has to
 * be exercisable.
 */
export const SIMULATED_GOOGLE_PREFILL: OAuthPrefill = {
	provider: "google",
	firstName: "Ada",
	lastName: "Lovelace",
	email: "ada.lovelace@gmail.com",
	avatar: safeOAuthAvatarUrl(MOCK_OAUTH_AVATAR),
};

/**
 * The pre-fill `/join` renders, or `null` for the normal blank sign-up form.
 *
 * Only a `/join` address carrying the `oauth=google` marker asks for one. The identity comes from the
 * signed-in session's claims ({@link oauthPrefillFromClaims}), never from the query string. With the
 * auth backend not live (`simulated`) there is no session to read, so the sample identity stands in;
 * live, a marker with no federated session behind it gets no pre-fill, so nobody can present a
 * hand-typed identity as a Google one.
 */
export function resolveJoinPrefill(
	params: URLSearchParams,
	claims: AccessTokenClaims | null | undefined,
	simulated: boolean,
): OAuthPrefill | null {
	if (params.get("oauth") !== "google") return null;
	return oauthPrefillFromClaims(claims) ?? (simulated ? SIMULATED_GOOGLE_PREFILL : null);
}

/**
 * Build a pre-fill from an access token's decoded claims, or `null` when the identity did not come
 * from a supported provider.
 *
 * The same identity {@link AuthBackendService.exchangeOAuthCode} reads at the callback, taken from
 * the token instead of the exchange response — because the callback is not the only moment an
 * account can need it. A Google sign-up that abandons `/join` stays authenticated and profile-less,
 * and the app has to be able to send them back with the same pre-fill it sent them the first time,
 * from a middleware that holds a JWT and nothing else.
 *
 * `provider` comes from `app_metadata`, which GoTrue writes and a user cannot: the pre-fill decides
 * whether `/join` asks for a password, and reading that from user-controlled metadata would let a
 * password account present itself as federated. Every value is then put through the same clamps as
 * the URL path above, because a token this app decodes without verifying its signature is exactly
 * as untrusted as a query string.
 */
export function oauthPrefillFromClaims(
	claims: AccessTokenClaims | null | undefined,
): OAuthPrefill | null {
	const app = (claims?.app_metadata ?? {}) as Record<string, unknown>;
	const provider = typeof app.provider === "string" ? app.provider : "";
	if (provider !== "google") return null;

	const meta = (claims?.user_metadata ?? {}) as Record<string, unknown>;
	const text = (value: unknown) => (typeof value === "string" ? value : null);
	// Google returns `given_name`/`family_name` only sometimes; `full_name`/`name` is the field that
	// is always there, so the split is the fallback rather than the primary.
	const fullName = text(meta.full_name) ?? text(meta.name);
	const parts = fullName ? fullName.trim().split(/\s+/) : [];

	return {
		provider: "google",
		firstName: clampName(text(meta.given_name) ?? parts[0] ?? null),
		lastName: clampName(
			text(meta.family_name) ?? (parts.length > 1 ? parts.slice(1).join(" ") : null),
		),
		// The top-level claim is the fallback because /join renders this field READ-ONLY for an
		// already-authenticated account: an absent email there is a control nobody can complete.
		email: clampName(text(meta.email) ?? text(claims?.email)),
		avatar: oauthAvatarFromMetadata(meta),
	};
}
