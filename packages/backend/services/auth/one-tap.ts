/**
 * one-tap — the nonce and configuration rules behind Google One Tap sign-in (Google Identity
 * Services, the ID-token grant). Pure: no network, no database, no clock of its own.
 *
 * One Tap hands the page a Google-signed ID token. A token that leaked (a log, a proxy, a shared
 * screen) must not be exchangeable by anyone else, so every token is bound to a nonce the server
 * made for THIS browser:
 *
 * 1. The server mints a random raw nonce and keeps it in an `HttpOnly` cookie scoped to
 *    `/api/auth`, so page script never reads it ({@link mintOneTapNonce}, {@link encodeNonceCookie}).
 * 2. Google Identity Services gets only its SHA-256 hex ({@link hashNonce}), which Google signs into
 *    the token's `nonce` claim.
 * 3. On exchange the server reads the raw nonce back from the cookie, refuses a token whose claim is
 *    not its hash ({@link credentialCarriesNonce}, a cheap early refusal), and passes the raw value to
 *    GoTrue's `signInWithIdToken`, which hashes it and compares again against the token it has
 *    verified (`skip_nonce_check = false`, Decision #449). The cookie is cleared either way.
 *
 * One nonce serves every tab of a browser while it is fresh ({@link reusableNonce}), so a second
 * `/login` tab does not invalidate the prompt already showing in the first.
 */

// #region Constants
/** How long a minted nonce stays exchangeable: a prompt can sit unanswered while the person reads. */
export const ONE_TAP_NONCE_TTL_SECONDS = 20 * 60;

/** A nonce with less than this much life left is replaced rather than handed to another prompt. */
const REUSE_FLOOR_SECONDS = ONE_TAP_NONCE_TTL_SECONDS / 2;

/** The raw nonce: 32 random bytes, base64url without padding (43 characters). */
const RAW_NONCE_RE = /^[A-Za-z0-9_-]{43}$/;

/** A Google OAuth web client id (`<project number>-<id>.apps.googleusercontent.com`). */
const GOOGLE_CLIENT_ID_RE = /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/;

/** The longest ID token the exchange reads; Google's are around 1–1.5 KB. */
export const MAX_CREDENTIAL_LENGTH = 8192;

/** A compact JWS: three base64url segments. */
const JWT_RE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/;
// #endregion

// #region Configuration
/**
 * The One Tap client id from `GOOGLE_ONE_TAP_CLIENT_ID`, or `null` when it is unset, the
 * `XXXX-XXXX` placeholder, or not shaped like a Google web client id. `null` renders no prompt.
 */
export function resolveOneTapClientId(value: string | undefined): string | null {
	const trimmed = value?.trim() ?? "";
	return GOOGLE_CLIENT_ID_RE.test(trimmed) ? trimmed : null;
}
// #endregion

// #region Nonce
/** A raw nonce and when it was minted (epoch seconds). */
export interface OneTapNonce {
	raw: string;
	issuedAt: number;
}

function base64url(bytes: Uint8Array): string {
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/** Mint a fresh raw nonce at `nowMs`. */
export function mintOneTapNonce(nowMs: number): OneTapNonce {
	const bytes = new Uint8Array(32);
	crypto.getRandomValues(bytes);
	return { raw: base64url(bytes), issuedAt: Math.floor(nowMs / 1000) };
}

/** The hashed form Google Identity Services gets: the SHA-256 of the raw nonce, lower-case hex. */
export async function hashNonce(raw: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
	return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The cookie value that carries a nonce: `<issuedAt>.<raw>`. */
export function encodeNonceCookie(nonce: OneTapNonce): string {
	return `${nonce.issuedAt}.${nonce.raw}`;
}

/**
 * Read a nonce cookie back: `null` for nothing, a shape this module did not write, a nonce older
 * than {@link ONE_TAP_NONCE_TTL_SECONDS}, or one dated in the future.
 */
export function decodeNonceCookie(value: string | undefined, nowMs: number): OneTapNonce | null {
	if (!value) return null;
	const dot = value.indexOf(".");
	if (dot <= 0) return null;
	const stamp = value.slice(0, dot);
	const raw = value.slice(dot + 1);
	if (!/^[0-9]{1,12}$/.test(stamp) || !RAW_NONCE_RE.test(raw)) return null;
	const issuedAt = Number(stamp);
	const age = Math.floor(nowMs / 1000) - issuedAt;
	if (age < 0 || age >= ONE_TAP_NONCE_TTL_SECONDS) return null;
	return { raw, issuedAt };
}

/** Seconds a nonce has left at `nowMs` (never negative). */
export function nonceLifeLeft(nonce: OneTapNonce, nowMs: number): number {
	return Math.max(0, nonce.issuedAt + ONE_TAP_NONCE_TTL_SECONDS - Math.floor(nowMs / 1000));
}

/**
 * The nonce a new prompt should use: the cookie's when it still has at least half its life left (so
 * every open tab signs against the same one), else `null`, meaning mint a new one.
 */
export function reusableNonce(cookieValue: string | undefined, nowMs: number): OneTapNonce | null {
	const nonce = decodeNonceCookie(cookieValue, nowMs);
	return nonce && nonceLifeLeft(nonce, nowMs) >= REUSE_FLOOR_SECONDS ? nonce : null;
}
// #endregion

// #region Credential
/** Whether a string is shaped like an ID token this exchange should forward at all. */
export function isCredentialShape(value: string): boolean {
	return value.length > 0 && value.length <= MAX_CREDENTIAL_LENGTH && JWT_RE.test(value);
}

/**
 * One string claim of an ID token's payload, read WITHOUT verifying the signature, or `null` when
 * there is none or the token does not decode. Only ever used to refuse early: GoTrue verifies the
 * token before any session exists.
 */
function credentialClaim(credential: string, name: "nonce" | "sub"): string | null {
	if (!isCredentialShape(credential)) return null;
	try {
		const segment = credential.split(".")[1];
		const padded = segment.replaceAll("-", "+").replaceAll("_", "/") +
			"===".slice((segment.length + 3) % 4);
		const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
		const claims = JSON.parse(new TextDecoder().decode(bytes));
		return typeof claims?.[name] === "string" ? claims[name] : null;
	} catch {
		return null;
	}
}

/** The `nonce` claim of an ID token, unverified ({@link credentialClaim}). */
export function credentialNonce(credential: string): string | null {
	return credentialClaim(credential, "nonce");
}

/**
 * The `sub` claim of an ID token (the Google account's stable id), unverified
 * ({@link credentialClaim}): an erasure's Google confirmation refuses a token for another Google
 * account before GoTrue, which would create an identity for it, is asked (Decision #743).
 */
export function credentialSubject(credential: string): string | null {
	return credentialClaim(credential, "sub");
}

/** Whether an ID token was issued for the prompt this raw nonce began (its claim is the hash). */
export async function credentialCarriesNonce(credential: string, raw: string): Promise<boolean> {
	const claim = credentialNonce(credential);
	return claim !== null && claim === await hashNonce(raw);
}
// #endregion
