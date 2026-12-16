import { z } from "zod";
import { PlacementSurfaceSchema } from "@projective/types/catalogue";
import { PromotionTierSchema } from "@projective/types/explore";

/**
 * placement-token — the signed claims each promoted card carries (Decision #770).
 *
 * A promoted click is metered and may be billed, so the browser never states what it saw: it returns the
 * token the server put on the card, and the claims inside are what is recorded. The token is HMAC-SHA256
 * signed under a key derived from a server-only root secret, over the claims AND the viewer it was made
 * for, so it cannot be forged, altered or replayed by anyone else. The viewer is bound by the signature and
 * never written in it. Its `nonce` makes one shown card one view and one click at most, and it lapses after
 * {@link PLACEMENT_TOKEN_TTL_SECONDS}.
 *
 * Shape: `v1.<base64url(JSON claims)>.<base64url(hmac)>`.
 */

// #region Claims
/** What a promoted card was when the server drew it. */
export interface PlacementClaims {
	placementId: string;
	tier: z.infer<typeof PromotionTierSchema>;
	surface: z.infer<typeof PlacementSurfaceSchema>;
	/** The niche of the rail it sat in. */
	niche: string;
	/** Zero-based slot in its rail. */
	position: number;
	similarity: number | null;
	nonce: string;
}

/** How long a card can still report a view or a click after it was drawn. */
export const PLACEMENT_TOKEN_TTL_SECONDS = 2 * 60 * 60;

const VERSION = "v1";
const KEY_LABEL = "projective:promoted-placement:v1";

/** The claims on the wire, as a tuple so the token stays short. */
const WireSchema = z.tuple([
	z.string().uuid(),
	PromotionTierSchema,
	PlacementSurfaceSchema,
	z.string().min(1).max(160),
	z.number().int().min(0).max(20),
	z.number().min(-1).max(1).nullable(),
	z.string().min(8).max(64),
	z.number().int().positive(),
]);
// #endregion

// #region Keys
const keyCache = new Map<string, Promise<CryptoKey>>();

/** The signing key, derived from `rootSecret` under a fixed label. Memoised per root secret. */
export function placementTokenKey(rootSecret: string): Promise<CryptoKey> {
	const cached = keyCache.get(rootSecret);
	if (cached) return cached;
	const algorithm = { name: "HMAC", hash: "SHA-256" };
	const derived = (async () => {
		const enc = new TextEncoder();
		const root = await crypto.subtle.importKey("raw", enc.encode(rootSecret), algorithm, false, [
			"sign",
		]);
		const raw = await crypto.subtle.sign("HMAC", root, enc.encode(KEY_LABEL));
		return crypto.subtle.importKey("raw", raw, algorithm, false, ["sign", "verify"]);
	})();
	keyCache.set(rootSecret, derived);
	return derived;
}
// #endregion

// #region Mint / read
const toBase64Url = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64url");

/** What is signed: the claims and who they were made for (`""` for a guest). */
function signedText(body: string, viewerId: string): Uint8Array<ArrayBuffer> {
	return new TextEncoder().encode(`${VERSION}.${body}.${viewerId.toLowerCase()}`);
}

/** A fresh nonce for one drawn card. */
export function newNonce(): string {
	return toBase64Url(crypto.getRandomValues(new Uint8Array(12)));
}

/** Sign `claims` for `viewerId`, `""` for a guest. */
export async function mintPlacementToken(
	claims: PlacementClaims,
	viewerId: string,
	key: CryptoKey,
	nowMs: number = Date.now(),
): Promise<string> {
	const wire: z.infer<typeof WireSchema> = [
		claims.placementId,
		claims.tier,
		claims.surface,
		claims.niche,
		claims.position,
		claims.similarity === null ? null : Math.round(claims.similarity * 10_000) / 10_000,
		claims.nonce,
		Math.floor(nowMs / 1000),
	];
	const body = toBase64Url(new TextEncoder().encode(JSON.stringify(wire)));
	const mac = await crypto.subtle.sign("HMAC", key, signedText(body, viewerId));
	return `${VERSION}.${body}.${toBase64Url(new Uint8Array(mac))}`;
}

/**
 * The claims of a token made for `viewerId`, or `null` when it is malformed, altered, made for someone
 * else, signed with another key, or lapsed. `crypto.subtle.verify` compares in constant time.
 */
export async function readPlacementToken(
	token: string,
	viewerId: string,
	key: CryptoKey,
	nowMs: number = Date.now(),
): Promise<PlacementClaims | null> {
	const [version, body, mac, ...rest] = token.split(".");
	if (version !== VERSION || !body || !mac || rest.length > 0) return null;
	const signature = new Uint8Array(Buffer.from(mac, "base64url"));
	if (!await crypto.subtle.verify("HMAC", key, signature, signedText(body, viewerId))) return null;
	let wire: unknown;
	try {
		wire = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
	} catch {
		return null;
	}
	const parsed = WireSchema.safeParse(wire);
	if (!parsed.success) return null;
	const [placementId, tier, surface, niche, position, similarity, nonce, issuedAt] = parsed.data;
	const age = Math.floor(nowMs / 1000) - issuedAt;
	if (age < 0 || age > PLACEMENT_TOKEN_TTL_SECONDS) return null;
	return { placementId, tier, surface, niche, position, similarity, nonce };
}
// #endregion
