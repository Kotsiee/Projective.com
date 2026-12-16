import { z } from "zod";
import { EntitlementSlug, PurchaseRegistrySchema } from "./entitlements.ts";
import { ListingLicence } from "./offer.ts";

/**
 * catalogue registry — the private npm registry and licence gateway for source-code purchases
 * (MARKETPLACE SC9 phase 6, Decision #656; architecture/asset-delivery.md §9.3).
 *
 * A buyer of a `source_code` product mints `pjt_` tokens on their purchase (shown once, stored as a
 * SHA-256 only, at most {@link LIVE_TOKEN_CAP} live, each until revoked). A token authenticates two
 * things: `npm install` of the purchase's package from `/api/registry/` (scope {@link REGISTRY_SCOPE},
 * one package per product, its version `N.0.0` the purchase's frozen version), and
 * `POST /api/licences/verify`, which answers a signed, expiring verdict. The package is built per buyer
 * and carries `LICENCE.projective.json`, a {@link SignedStatement} of the purchase.
 *
 * The verdict FAILS OPEN on the buyer's side ({@link checkLicence} in `licence-client.ts`): a kit that
 * cannot reach Projective keeps working, and uses the gateway only to entitle updates.
 *
 * The row schema is `catalogue.licence_tokens` column for column (`registry.contract.test.ts`).
 */

// #region Column primitives
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = z.string().regex(UUID_RE, "Expected a UUID.");
const timestamptz = z.string();
// #endregion

// #region Tokens
/** What every registry token starts with, so a leaked one is recognisable to secret scanners. */
export const LICENCE_TOKEN_PREFIX = "pjt_";
/** A token: the prefix and 32 random bytes as unpadded base64url (43 characters). */
export const LICENCE_TOKEN_RE = /^pjt_[A-Za-z0-9_-]{43}$/;
export const LicenceTokenSecret = z.string().regex(LICENCE_TOKEN_RE, "Expected a pjt_ token.");

/** The live tokens one purchase may hold at once (`catalogue.create_licence_token`, 54000 past it). */
export const LIVE_TOKEN_CAP = 10;
/** The longest name a token may carry. */
export const TOKEN_LABEL_MAX = 80;

/** One row of `catalogue.licence_tokens`, every column (`token_hash` is `bytea`, `\x…` hex). */
export const LicenceTokenRowSchema = z.object({
	id: uuid,
	entitlement_id: uuid,
	label: z.string().max(TOKEN_LABEL_MAX),
	token_hash: z.string(),
	last_used_at: timestamptz.nullable(),
	revoked_at: timestamptz.nullable(),
	created_at: timestamptz,
});
export type LicenceTokenRow = z.infer<typeof LicenceTokenRowSchema>;

/** A token as its holder sees it: never the secret, never the hash. */
export const LicenceTokenSchema = z.object({
	id: uuid,
	label: z.string().max(TOKEN_LABEL_MAX),
	createdAt: timestamptz,
	lastUsedAt: timestamptz.nullable(),
});
export type LicenceToken = z.infer<typeof LicenceTokenSchema>;

/** `POST /api/entitlements/[entitlement]/tokens`: the token's name, trimmed, no control character. */
export const CreateLicenceTokenInputSchema = z.object({
	label: z.string().trim().max(TOKEN_LABEL_MAX, `Keep the name to ${TOKEN_LABEL_MAX} characters.`)
		// oxlint-disable-next-line no-control-regex
		.refine((s) => !/[\u0000-\u001f\u007f]/.test(s), "Use letters, numbers and punctuation only."),
});
export type CreateLicenceTokenInput = z.infer<typeof CreateLicenceTokenInputSchema>;

/** A token just made: the only time its secret is ever shown. */
export const CreatedLicenceTokenSchema = z.object({
	token: LicenceTokenSchema,
	secret: LicenceTokenSecret,
});
export type CreatedLicenceToken = z.infer<typeof CreatedLicenceTokenSchema>;
// #endregion

// #region Packages
/** The npm scope every purchased package lives under: distinct from Projective's own `@projective/`. */
export const REGISTRY_SCOPE = "@projective-kits";
/** The registry's base path; `.npmrc` points the scope here. */
export const REGISTRY_ROUTE = "/api/registry";
/** The licence gateway. */
export const LICENCE_VERIFY_ROUTE = "/api/licences/verify";
/** The gateway's published public keys. */
export const LICENCE_KEYS_ROUTE = "/api/licences/keys";

/** A product's `prd-` slug (Decision #88). */
export const PRODUCT_SLUG_RE = /^prd-[23456789abcdefghjkmnopqrstuvwxyz]{10}$/;

/** The package a source-code product installs as: `@projective-kits/prd-…`, stable for its life. */
export function registryPackageName(productSlug: string): string {
	return `${REGISTRY_SCOPE}/${productSlug}`;
}

/** A frozen version's npm version: version `n` is `n.0.0`. */
export function registryVersion(version: number): string {
	return `${version}.0.0`;
}

/** The version number an npm version or a bare number names, or `null` when it names none. */
export function parseRegistryVersion(value: string | number): number | null {
	if (typeof value === "number") return Number.isInteger(value) && value >= 1 ? value : null;
	const m = value.trim().match(/^v?([1-9]\d{0,5})(?:\.0\.0)?$/);
	return m ? Number(m[1]) : null;
}

/** The product slug a package name or a bare `prd-` slug names, or `null`. */
export function productSlugOf(nameOrSlug: string): string | null {
	const value = nameOrSlug.trim();
	const bare = value.startsWith(`${REGISTRY_SCOPE}/`)
		? value.slice(REGISTRY_SCOPE.length + 1)
		: value;
	return PRODUCT_SLUG_RE.test(bare) ? bare : null;
}

/** The tarball's file name inside the registry: `prd-…-N.0.0.tgz`. */
export function tarballFileName(productSlug: string, version: number): string {
	return `${productSlug}-${registryVersion(version)}.tgz`;
}

/** The token list of one purchase. */
export function purchaseTokensHref(entitlementSlug: string): string {
	return `/api/entitlements/${encodeURIComponent(entitlementSlug)}/tokens`;
}

/**
 * The two `.npmrc` lines a buyer adds: the scope to this registry, and the token for its path only,
 * so npm never sends it anywhere else. `origin` is the site's own (`https://projective.dev`).
 */
export function npmrcLines(origin: string, secret: string): string {
	const url = new URL(`${REGISTRY_ROUTE}/`, origin);
	return `${REGISTRY_SCOPE}:registry=${url.href}\n//${url.host}${url.pathname}:_authToken=${secret}`;
}

/** `GET /api/entitlements/[entitlement]/tokens`: the package and its live tokens, newest first. */
export const PurchaseTokensSchema = z.object({
	package: PurchaseRegistrySchema,
	tokens: z.array(LicenceTokenSchema).max(LIVE_TOKEN_CAP),
});
export type PurchaseTokens = z.infer<typeof PurchaseTokensSchema>;
// #endregion

// #region Signed statements
/** How every statement is signed: Ed25519 over the RFC 8785 text of `statement`. */
export const SignedStatementSchema = z.object({
	statement: z.record(z.string(), z.unknown()),
	signature: z.string().min(1).max(200),
	keyId: z.string().min(1).max(64),
	algorithm: z.literal("Ed25519"),
	canonicalization: z.literal("RFC 8785"),
});
export type SignedStatement = z.infer<typeof SignedStatementSchema>;

/** What `LICENCE.projective.json` states about one purchase. Fixed for the life of the purchase. */
export const LicenceStatementSchema = z.object({
	type: z.literal("projective.licence"),
	package: z.string(),
	product: z.string(),
	version: z.number().int().min(1),
	licence: ListingLicence,
	seats: z.number().int().min(1).max(999),
	entitlement: EntitlementSlug,
	issuedAt: z.string(),
});
export type LicenceStatement = z.infer<typeof LicenceStatementSchema>;

/**
 * The gateway's verdict. Only what was asked, and `valid`; the licence and seats only when valid, so a
 * wrong token learns nothing about any product. Expires: a kit asks again, and fails open.
 */
export const LicenceVerdictSchema = z.object({
	type: z.literal("projective.licence.verdict"),
	product: z.string(),
	version: z.string(),
	valid: z.boolean(),
	licence: ListingLicence.optional(),
	seats: z.number().int().min(1).max(999).optional(),
	issuedAt: z.string(),
	expiresAt: z.string(),
});
export type LicenceVerdict = z.infer<typeof LicenceVerdictSchema>;

/** How long a verdict holds. */
export const VERDICT_TTL_HOURS = 24;

/** `POST /api/licences/verify`'s body: the token, the package (or `prd-` slug) and the version. */
export const LicenceVerifyInputSchema = z.object({
	token: z.string().max(100),
	product: z.string().max(214),
	version: z.union([z.string().max(20), z.number().int()]),
});
export type LicenceVerifyInput = z.infer<typeof LicenceVerifyInputSchema>;

/** The gateway's answer: the verdict, signed, and when it expires. */
export const LicenceVerifyResponseSchema = z.object({
	valid: z.boolean(),
	statement: SignedStatementSchema,
	expiresAt: z.string(),
});
export type LicenceVerifyResponse = z.infer<typeof LicenceVerifyResponseSchema>;
// #endregion
