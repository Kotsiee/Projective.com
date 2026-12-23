import { z } from "zod";

/**
 * user/avatar — the ONE resolution rule for a person's profile picture.
 *
 * Every surface that shows a person draws the same picture, chosen in the same order:
 *
 *  1. **The uploaded photo** — the person's own `avatar` rendition, at the tier the surface needs
 *     ({@link avatarTierFor}). The server turns the stored reference into a URL
 *     (`packages/backend/services/files/public-media.ts`); this module only ranks it.
 *  2. **The OAuth provider's picture** — Google's `picture` / `avatar_url`, read from the identity's
 *     user metadata. That metadata is WRITABLE by its own user, so it is accepted only as an https URL
 *     on a provider CDN ({@link safeOAuthAvatarUrl}); anything else is dropped, never rendered. A
 *     Google picture is drawn from the platform's own address, never hotlinked: the server passes
 *     that address in ({@link resolveAvatarUrl}'s `serveOAuth`; `media/sign-in-picture-href.ts`).
 *  3. **The default picture** — {@link DEFAULT_AVATAR_URL} for a person (a team or a business has its
 *     own, {@link defaultAvatarFor}), applied by the UI rather than the data:
 *     a projection still answers `null` for "this person has no picture", and `UserAvatar`
 *     (`apps/web/components/UserAvatar.tsx`) paints the default for a `null` AND for a photo that
 *     fails to load. Below the default sit the person's initials, should the default itself fail.
 *
 * Steps 1–2 run on the server (`profile/party-cards.ts`, `user/UserBackendService.ts`); step 3 runs
 * in the component. Nothing else in the codebase ranks avatar sources.
 */

// #region Sources

/**
 * Hosts whose images may be rendered as an OAuth-provided avatar: Google's profile-photo CDN, plus
 * the mock corpus host so the OAuth simulation (`MOCK_OAUTH_AVATAR`) renders while the auth backend
 * is gated off. `org.fn_has_profile_picture` (00001040) holds the same list, so a picture drawn here
 * also earns the setup ladders' photo step (Decision #687 (h)); `avatar.test.ts` pins the two.
 */
export const OAUTH_AVATAR_HOSTS: readonly string[] = [
	"lh3.googleusercontent.com",
	"googleusercontent.com",
	"images.unsplash.com",
];

/**
 * An OAuth-provided avatar URL, or `undefined` when it is absent or not safe to render — anything
 * that is not https on an {@link OAUTH_AVATAR_HOSTS} host. The value comes from user-writable
 * metadata (or a query string), so it is treated as untrusted input.
 */
export function safeOAuthAvatarUrl(raw: string | null | undefined): string | undefined {
	if (!raw) return undefined;
	try {
		const url = new URL(raw);
		if (url.protocol !== "https:") return undefined;
		const ok = OAUTH_AVATAR_HOSTS.some(
			(host) => url.hostname === host || url.hostname.endsWith(`.${host}`),
		);
		return ok ? url.href : undefined;
	} catch {
		return undefined;
	}
}

/**
 * The OAuth picture held in an identity's user metadata — Supabase writes Google's photo as
 * `avatar_url` and keeps the raw `picture` claim beside it — made safe by {@link safeOAuthAvatarUrl}.
 */
export function oauthAvatarFromMetadata(
	meta: Record<string, unknown> | null | undefined,
): string | undefined {
	if (!meta) return undefined;
	const text = (
		value: unknown,
	) => (typeof value === "string" && value.length > 0 ? value : undefined);
	return safeOAuthAvatarUrl(text(meta.avatar_url) ?? text(meta.picture));
}

/** The candidate pictures for one person, as the server holds them. */
export interface AvatarSources {
	/** The uploaded photo's URL at the wanted tier, or `null`/absent when there is none. */
	uploaded?: string | null;
	/** The OAuth provider's picture, raw — it is re-checked here. */
	oauth?: string | null;
}

/**
 * The picture a person is shown with: the uploaded photo, else the OAuth picture, else `null` (the UI
 * paints {@link DEFAULT_AVATAR_URL}). With `maxLength`, a candidate longer than it is skipped rather
 * than truncated — a shortened URL is a broken image, and the next candidate (or `null`) renders.
 *
 * `serveOAuth` turns the accepted provider URL into the address a browser is given. The backend always
 * passes its own (`personAvatarUrl`), so a viewer's browser never asks the provider for a face.
 */
export function resolveAvatarUrl(
	sources: AvatarSources,
	maxLength = Infinity,
	serveOAuth: (url: string) => string = (url) => url,
): string | null {
	const oauth = safeOAuthAvatarUrl(sources.oauth);
	const candidates = [sources.uploaded?.trim() || undefined, oauth && serveOAuth(oauth)];
	return candidates.find((url) => url !== undefined && url.length <= maxLength) ?? null;
}

// #endregion

// #region The sign-in picture as the platform serves it

/**
 * The query of `GET /api/media/sign-in-picture`: which Google account picture (`p`, its host label and
 * path without the size, `lh3/a/ACg8…`) and the server's signature over it (`s`). The charset admits
 * no scheme, dot, query or `=`, so `p` can only ever name a Google account picture.
 */
export const SignInPictureParamsSchema = z.object({
	p: z.string().max(320).regex(/^lh\d{1,2}\/a-?(?:\/[\w-]+)+$/),
	s: z.string().regex(/^[\w-]{22}$/),
});
export type SignInPictureParams = z.infer<typeof SignInPictureParamsSchema>;

// #endregion

// #region The sign-in picture as a library source

/**
 * The caller's own sign-in picture as the media picker offers it: the provider (`google`, …), its
 * display label, and the allowlisted URL — `null` when the identity carries no usable picture. Read
 * on the server from the verified identity, never from a request.
 */
export const OAuthAvatarSourceSchema = z.object({
	provider: z.string().nullable(),
	label: z.string(),
	url: z.string().url().nullable(),
});
export type OAuthAvatarSource = z.infer<typeof OAuthAvatarSourceSchema>;

/** A sign-in provider's display name; an unknown or absent provider reads as the generic phrase. */
export function oauthProviderLabel(provider: string | null | undefined): string {
	switch (provider) {
		case "google":
			return "Google";
		case "github":
			return "GitHub";
		case "linkedin":
		case "linkedin_oidc":
			return "LinkedIn";
		default:
			return "sign-in account";
	}
}

/** Whether a GoTrue `app_metadata.provider` is a third-party identity (not a password or code). */
export function isOAuthProvider(provider: string | null | undefined): provider is string {
	return !!provider && provider !== "email" && provider !== "phone";
}

// #endregion

// #region Default

/**
 * The picture shown for a person with no uploaded or OAuth picture, and for one whose picture fails
 * to load: the designed person glyph, served from `apps/web/static/avatars/profile.png` (Decision
 * #714, replacing #127's temporary stock face).
 */
export const DEFAULT_AVATAR_URL = "/avatars/profile.png";

/** A team's stand-in picture (no logo, or one that fails to load): `static/avatars/team.png`. */
export const DEFAULT_TEAM_AVATAR_URL = "/avatars/team.png";

/**
 * A business's — and an enterprise's — stand-in picture (no logo, or one that fails to load):
 * `static/avatars/business.png`.
 */
export const DEFAULT_BUSINESS_AVATAR_URL = "/avatars/business.png";

/**
 * The owner kinds that are a PERSON across the app's projections (`ProfileKind`, the explore owner,
 * the review author, the wallet scope, the workspace kind).
 */
const PERSON_KINDS: ReadonlySet<string> = new Set(["user", "client", "freelancer", "personal"]);

/**
 * The default picture for an owner of `kind`: {@link DEFAULT_AVATAR_URL} for a person,
 * {@link DEFAULT_TEAM_AVATAR_URL} for a team, {@link DEFAULT_BUSINESS_AVATAR_URL} for a business or an
 * enterprise, and `undefined` for anything else (an aggregate, an unknown kind) — which then falls to
 * its initials.
 */
export function defaultAvatarFor(kind: string | null | undefined): string | undefined {
	if (!kind) return undefined;
	if (PERSON_KINDS.has(kind)) return DEFAULT_AVATAR_URL;
	if (kind === "team") return DEFAULT_TEAM_AVATAR_URL;
	if (kind === "business" || kind === "enterprise") return DEFAULT_BUSINESS_AVATAR_URL;
	return undefined;
}

// #endregion

// #region Size tiers

/** The avatar rendition tiers (mirrors `files.variant_tier`; see `TIER_LONG_EDGE.avatar`). */
export type AvatarTier = "sm" | "md" | "lg";

/**
 * The rendition tier a disc of `size` needs, per the avatar tier plan (`TIER_LONG_EDGE.avatar`:
 * sm 96 · md 256 · lg 1024, each covering its range at 2x):
 *
 * - **`sm`** — up to 48px: navbars, comment threads, message rows, list rows, inline mentions.
 * - **`md`** — up to 128px: profile header disc, account settings, large member cards.
 * - **`lg`** — anything larger: the full-size lightbox.
 *
 * `size` is the `Avatar` ramp token (`sm`–`xl`, all ≤ 72px) or a pixel diameter.
 */
export function avatarTierFor(size: "sm" | "md" | "lg" | "xl" | number): AvatarTier {
	const px = typeof size === "number" ? size : { sm: 28, md: 40, lg: 52, xl: 72 }[size];
	if (px <= 48) return "sm";
	if (px <= 128) return "md";
	return "lg";
}

// #endregion
