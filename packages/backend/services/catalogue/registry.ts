import { createHash } from "node:crypto";
import type { SupabaseClient } from "supabaseClient";
import {
	type CreatedLicenceToken,
	type CreateLicenceTokenInput,
	EntitlementSlug,
	LICENCE_KEYS_ROUTE,
	LICENCE_TOKEN_PREFIX,
	type LicenceStatement,
	type LicenceToken,
	LicenceTokenSecret,
	type LicenceVerdict,
	type LicenceVerifyInput,
	type LicenceVerifyResponse,
	parseRegistryVersion,
	PRODUCT_SLUG_RE,
	productSlugOf,
	type PurchaseTokens,
	REGISTRY_ROUTE,
	REGISTRY_SCOPE,
	registryPackageName,
	registryVersion,
	type SignedStatement,
	tarballFileName,
	VERDICT_TTL_HOURS,
} from "@projective/types/catalogue";
import { originalLocation } from "@projective/types/files";
import { serverEnv } from "../../core/env.ts";
import { SlidingWindowLimiter } from "../../core/rate-limit.ts";
import { fetchStoredObject } from "../../core/storage-stream.ts";
import { getServiceClient, getUserClient, isCatalogueBackendLive } from "../../core/supabase.ts";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";
import {
	canonicalJson,
	parseSigningKey,
	type SigningKey,
	signText,
	toBase64Url,
} from "../legal/transfer-record-signing.ts";
import { actsAsHolder, materialiseVersion, versionFiles } from "./delivery.ts";
import {
	licenceFile,
	type PackageEntry,
	packageJson,
	packageLength,
	packageStream,
	safeFileName,
} from "./registry-package.ts";

/**
 * registry — the private npm registry and licence gateway for source-code purchases (MARKETPLACE SC9
 * phase 6, Decision #656; ASSET_DELIVERY_ARCHITECTURE.md §9.3, §11).
 *
 * Three jobs:
 *
 *  1. **Tokens** — the holder lists, mints and revokes `pjt_` tokens on a purchase. The purchase is
 *     read under the caller's own JWT, the acting context must BE its holder (the download gate's rule,
 *     #656 (c)), and the database's two doors decide the rest. A secret is made here from 32 random
 *     bytes, returned once, and only its SHA-256 is sent to the database.
 *  2. **Registry** — `GET /api/registry/@projective-kits/prd-…` (the packument) and
 *     `…/-/prd-…-N.0.0.tgz` (the tarball), authenticated by `Authorization: Bearer pjt_…`. The token
 *     is resolved by the service role's one lookup (`catalogue.fn_resolve_licence_token`), which
 *     answers nothing for an unknown, revoked or refunded one; every refusal is the same 404. The
 *     package is built per buyer (`registry-package.ts`) and its bytes streamed from `originals`.
 *  3. **Gateway** — `POST /api/licences/verify` signs a verdict that expires; a kit fails open on any
 *     other answer (`licence-client.ts`).
 *
 * The signing key is `LICENCE_SIGNING_KEY`; without it the registry and gateway answer 503.
 */

// #region Types
/** What the resolver answers for a live token (`catalogue.fn_resolve_licence_token`). */
export interface ResolvedToken {
	token_id: string;
	entitlement_id: string;
	entitlement_slug: string;
	licence: LicenceStatement["licence"];
	seats: number;
	purchased_at: string;
	product_id: string;
	product_slug: string;
	version_id: string;
	version: number;
	manifest: unknown;
	ready: boolean;
}

/** A registry request, as the path names it. */
export type RegistryPath =
	| { kind: "packument"; slug: string }
	| { kind: "tarball"; slug: string; version: number };

/** What the registry answers: a packument to send as JSON, or a tarball to stream. */
export type RegistryAnswer =
	| { kind: "packument"; body: Record<string, unknown> }
	| { kind: "tarball"; body: ReadableStream<Uint8Array>; length: number; fileName: string };
// #endregion

// #region Pure rules
const NOT_FOUND = "Not found.";
const NOT_SET_UP = "The package registry isn't available just now. Try again later.";
const PREPARING_RETRY_SECONDS = 30;
const SLUG = "prd-[23456789abcdefghjkmnopqrstuvwxyz]{10}";
const PACKUMENT_RE = new RegExp(`^${REGISTRY_SCOPE}/(${SLUG})$`);
const TARBALL_RE = new RegExp(
	`^${REGISTRY_SCOPE}/(${SLUG})/-/(${SLUG})-([1-9]\\d{0,5})\\.0\\.0\\.tgz$`,
);
/** Which shape of the archive this code builds; part of every integrity cache key. */
const PACKAGE_FORMAT = 1;

/**
 * What a registry path asks for, or `null`: the packument of `@projective-kits/prd-…` (npm sends the
 * scope's slash as `%2f`, so the path is decoded first) or its one tarball, `…/-/prd-…-N.0.0.tgz`.
 */
export function parseRegistryPath(raw: string): RegistryPath | null {
	let path: string;
	try {
		path = decodeURIComponent(raw).replace(/^\/+/, "");
	} catch {
		return null;
	}
	const packument = path.match(PACKUMENT_RE);
	if (packument) return { kind: "packument", slug: packument[1] };
	const tarball = path.match(TARBALL_RE);
	if (tarball && tarball[1] === tarball[2]) {
		return { kind: "tarball", slug: tarball[1], version: Number(tarball[3]) };
	}
	return null;
}

/** The token an `Authorization: Bearer pjt_…` header carries, or `null`. */
export function bearerToken(header: string | null): string | null {
	const m = header?.match(/^\s*Bearer\s+(\S+)\s*$/i);
	return m && LicenceTokenSecret.safeParse(m[1]).success ? m[1] : null;
}

/** A fresh token: the prefix and 32 random bytes, unpadded base64url. */
export function mintSecret(): string {
	return `${LICENCE_TOKEN_PREFIX}${toBase64Url(crypto.getRandomValues(new Uint8Array(32)))}`;
}

/** A token's stored form, as PostgREST takes a `bytea`: `\x` and the SHA-256 in hex. */
export function tokenHashParam(secret: string): string {
	return `\\x${createHash("sha256").update(secret, "utf8").digest("hex")}`;
}

/** Sign `statement` (Ed25519 over its RFC 8785 text). Deterministic: the same statement, the same bytes. */
export async function signStatement(
	statement: Record<string, unknown>,
	key: SigningKey,
): Promise<SignedStatement> {
	return {
		statement,
		signature: await signText(canonicalJson(statement), key),
		keyId: key.keyId,
		algorithm: "Ed25519",
		canonicalization: "RFC 8785",
	};
}

/** What `LICENCE.projective.json` states for a resolved purchase: fixed for the purchase's life. */
export function licenceStatement(r: ResolvedToken): LicenceStatement {
	return {
		type: "projective.licence",
		package: registryPackageName(r.product_slug),
		product: r.product_slug,
		version: r.version,
		licence: r.licence,
		seats: r.seats,
		entitlement: r.entitlement_slug,
		issuedAt: new Date(r.purchased_at).toISOString(),
	};
}

/**
 * The gateway's verdict on what was asked. A token that resolves licenses exactly its purchase's
 * product at exactly its version; anything else is `valid: false` and names only what was asked.
 */
export function verdictOf(
	input: LicenceVerifyInput,
	resolved: ResolvedToken | null,
	now: Date,
): LicenceVerdict {
	const slug = productSlugOf(input.product);
	const version = parseRegistryVersion(input.version);
	const valid = !!resolved && slug === resolved.product_slug && version === resolved.version;
	return {
		type: "projective.licence.verdict",
		product: input.product.trim().slice(0, 214),
		version: String(input.version).trim().slice(0, 20),
		valid,
		...(valid && resolved ? { licence: resolved.licence, seats: resolved.seats } : {}),
		issuedAt: now.toISOString(),
		expiresAt: new Date(now.getTime() + VERDICT_TTL_HOURS * 3_600_000).toISOString(),
	};
}

/** The packument npm reads: one version, the purchase's, and where its tarball is. */
export function packumentOf(
	r: ResolvedToken,
	origin: string,
	digest: { integrity: string; shasum: string },
): Record<string, unknown> {
	const name = registryPackageName(r.product_slug);
	const version = registryVersion(r.version);
	const tarball = `${origin}${REGISTRY_ROUTE}/${name}/-/${
		tarballFileName(r.product_slug, r.version)
	}`;
	return {
		name,
		"dist-tags": { latest: version },
		versions: {
			[version]: {
				name,
				version,
				license: "SEE LICENSE IN LICENCE.projective.json",
				dist: { tarball, integrity: digest.integrity, shasum: digest.shasum },
			},
		},
	};
}
// #endregion

// #region The signing key
let keyCache: { raw: string | undefined; key: Promise<SigningKey | null> } | null = null;

/** `LICENCE_SIGNING_KEY`, parsed once per value; `null` when unset, the placeholder or malformed. */
function signingKey(): Promise<SigningKey | null> {
	const raw = serverEnv().licenceSigningKey;
	if (!keyCache || keyCache.raw !== raw) keyCache = { raw, key: parseSigningKey(raw) };
	return keyCache.key;
}

/** The gateway's public key, for `GET /api/licences/keys`; empty when none is configured. */
export async function publicKeys(): Promise<{ keyId: string; publicKey: string }[]> {
	const key = await signingKey();
	return key ? [{ keyId: key.keyId, publicKey: key.publicKey }] : [];
}
// #endregion

// #region Tokens
interface TokenGateRow {
	id: string;
	slug: string;
	status: string;
	holder_type: string;
	holder_id: string;
	product_id: string | null;
	version_id: string | null;
}

interface Gate {
	db: SupabaseClient;
	row: TokenGateRow;
	packageName: string;
	version: string;
}

/**
 * The purchase the holder routes act on: read under the caller's JWT, held in the acting context, a
 * source-code product with a frozen version. Anything else is the same 404 the download route gives.
 */
async function gate(
	actor: ReadActor,
	entitlementSlug: string,
): Promise<Gate | ServiceResult<never>> {
	if (!EntitlementSlug.safeParse(entitlementSlug).success) return fail(404, { message: NOT_FOUND });
	if (!isCatalogueBackendLive() || !canReadLive(actor)) return fail(404, { message: NOT_FOUND });
	const db = getUserClient(actor.accessToken);
	const ent = await db.schema("catalogue").from("entitlements")
		.select("id, slug, status, holder_type, holder_id, product_id, version_id")
		.eq("slug", entitlementSlug).maybeSingle();
	if (ent.error) return fail(503, { message: "We couldn't load this purchase just now." });
	const row = ent.data as TokenGateRow | null;
	if (!row || !actsAsHolder(actor, row) || !row.product_id || !row.version_id) {
		return fail(404, { message: NOT_FOUND });
	}
	// The product is read as the service role only after the holder's own read passed: a product whose
	// listing was archived is hidden from its buyers by RLS, and their registry access outlives that.
	const product = await getServiceClient().schema("catalogue").from("products")
		.select("slug, format").eq("id", row.product_id).maybeSingle();
	const version = await db.schema("catalogue").from("product_versions")
		.select("version").eq("id", row.version_id).maybeSingle();
	if (product.error || version.error) {
		return fail(503, { message: "We couldn't load this purchase just now." });
	}
	const p = product.data as { slug: string; format: string } | null;
	const v = version.data as { version: number } | null;
	if (!p || p.format !== "source_code" || !PRODUCT_SLUG_RE.test(p.slug) || !v) {
		return fail(404, { message: NOT_FOUND });
	}
	return { db, row, packageName: registryPackageName(p.slug), version: registryVersion(v.version) };
}

function isGate(value: Gate | ServiceResult<never>): value is Gate {
	return "db" in value;
}

interface TokenRow {
	id: string;
	label: string;
	created_at: string;
	last_used_at: string | null;
}

function tokenOf(row: TokenRow): LicenceToken {
	return {
		id: row.id,
		label: row.label,
		createdAt: row.created_at,
		lastUsedAt: row.last_used_at,
	};
}

/** A door's refusal, in the database's own words where it gave them. */
function doorRefusal(error: { code?: string; message?: string }): ServiceResult<never> {
	const message = error.message?.trim()
		? `${error.message.trim().replace(/\.?$/, ".")}`
		: undefined;
	switch (error.code) {
		case "42501":
			return fail(401, { message: message ?? "Sign in to manage tokens." });
		case "PB404":
			return fail(404, { message: NOT_FOUND });
		case "55000":
		case "54000":
			return fail(409, { message: message ?? "That can't be done to this purchase now." });
		case "22023":
			return fail(422, {
				message: message ?? "Check the token's name.",
				errors: { label: message ?? "" },
			});
		case "23505":
			return fail(409, { message: "That token couldn't be made. Try again." });
		default:
			return fail(503, { message: "We couldn't reach your tokens just now." });
	}
}

/** A purchase's package and its live tokens, newest first. */
export async function purchaseTokens(
	actor: ReadActor,
	entitlementSlug: string,
): Promise<ServiceResult<PurchaseTokens>> {
	try {
		const g = await gate(actor, entitlementSlug);
		if (!isGate(g)) return g;
		const { data, error } = await g.db.schema("catalogue").from("licence_tokens")
			.select("id, label, created_at, last_used_at")
			.eq("entitlement_id", g.row.id).is("revoked_at", null)
			.order("created_at", { ascending: false }).limit(10);
		if (error) return fail(503, { message: "We couldn't load your tokens just now." });
		return ok({
			package: { name: g.packageName, version: g.version },
			tokens: ((data ?? []) as TokenRow[]).map(tokenOf),
		});
	} catch (error) {
		console.error("[catalogue:registry]", error instanceof Error ? error.message : error);
		return fail(503, { message: "We couldn't load your tokens just now." });
	}
}

/** Mint a token on a purchase: its secret is in this answer and nowhere else, ever. */
export async function createToken(
	actor: ReadActor,
	entitlementSlug: string,
	input: CreateLicenceTokenInput,
): Promise<ServiceResult<CreatedLicenceToken>> {
	try {
		const g = await gate(actor, entitlementSlug);
		if (!isGate(g)) return g;
		const secret = mintSecret();
		const { data, error } = await g.db.schema("catalogue").rpc("create_licence_token", {
			p_entitlement: g.row.id,
			p_label: input.label,
			p_token_hash: tokenHashParam(secret),
		});
		if (error) return doorRefusal(error);
		return ok({ token: tokenOf(data as TokenRow), secret }, { status: 201 });
	} catch (error) {
		console.error("[catalogue:registry]", error instanceof Error ? error.message : error);
		return fail(503, { message: "We couldn't make a token just now." });
	}
}

/** Revoke one of a purchase's tokens. Idempotent; the token stops working at once. */
export async function revokeToken(
	actor: ReadActor,
	entitlementSlug: string,
	tokenId: string,
): Promise<ServiceResult<{ token: LicenceToken }>> {
	if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tokenId)) {
		return fail(404, { message: NOT_FOUND });
	}
	try {
		const g = await gate(actor, entitlementSlug);
		if (!isGate(g)) return g;
		const { data, error } = await g.db.schema("catalogue").rpc("revoke_licence_token", {
			p_entitlement: g.row.id,
			p_token: tokenId,
		});
		if (error) return doorRefusal(error);
		return ok({ token: tokenOf(data as TokenRow) }, { message: "Token revoked." });
	} catch (error) {
		console.error("[catalogue:registry]", error instanceof Error ? error.message : error);
		return fail(503, { message: "We couldn't revoke that token just now." });
	}
}
// #endregion

// #region Resolve
/** What a secret installs, `null` for nothing (every refusal), or `unavailable` when it can't be told. */
async function resolveSecret(secret: string | null): Promise<ResolvedToken | null | "unavailable"> {
	if (!secret || !LicenceTokenSecret.safeParse(secret).success) return null;
	if (!isCatalogueBackendLive()) return "unavailable";
	const { data, error } = await getServiceClient().schema("catalogue").rpc(
		"fn_resolve_licence_token",
		{ p_token_hash: tokenHashParam(secret) },
	);
	if (error) {
		console.error("[catalogue:registry] resolve failed", error.code);
		return "unavailable";
	}
	return (data as ResolvedToken | null) ?? null;
}
// #endregion

// #region Registry
const registryLimiter = new SlidingWindowLimiter({ max: 600, windowMs: 60_000 });
const integrityCache = new Map<string, { integrity: string; shasum: string }>();
const INTEGRITY_CACHE_MAX = 500;

/** The one file of `originals` a package entry streams, as the service role (after the token gate). */
async function openOriginal(
	productId: string,
	versionId: string,
	fileId: string,
): Promise<ReadableStream<Uint8Array>> {
	const target = originalLocation(productId, versionId, fileId);
	const upstream = await fetchStoredObject(target.bucket, target.path, { method: "GET" });
	if (upstream.status !== 200 || !upstream.body) {
		await upstream.body?.cancel();
		throw new Error(`original ${fileId} answered ${upstream.status}`);
	}
	return upstream.body;
}

/** The archive's entries: its manifest, the buyer's signed licence, then each file of the version. */
export async function packageEntries(
	r: ResolvedToken,
	key: SigningKey,
	open: (fileId: string) => Promise<ReadableStream<Uint8Array>>,
): Promise<PackageEntry[]> {
	const manifest = packageJson(registryPackageName(r.product_slug), registryVersion(r.version));
	const signed = await signStatement({ ...licenceStatement(r) }, key);
	const licence = licenceFile({ ...signed, keys: LICENCE_KEYS_ROUTE });
	const taken = new Set<string>();
	return [
		{ path: "package/package.json", size: manifest.byteLength, body: manifest },
		{ path: "package/LICENCE.projective.json", size: licence.byteLength, body: licence },
		...versionFiles(r.manifest).map((f) => ({
			path: `package/files/${safeFileName(f.name, taken)}`,
			size: f.bytes,
			body: () => open(f.fileId),
		})),
	];
}

/** The archive's sha512 (as npm's `integrity`) and sha1 (`shasum`), from one pass over its bytes. */
export async function digestOf(
	stream: ReadableStream<Uint8Array>,
): Promise<{ integrity: string; shasum: string }> {
	const sha512 = createHash("sha512");
	const sha1 = createHash("sha1");
	for await (const chunk of stream) {
		sha512.update(chunk);
		sha1.update(chunk);
	}
	return { integrity: `sha512-${sha512.digest("base64")}`, shasum: sha1.digest("hex") };
}

/**
 * One registry request. Every refusal (no or an unknown token, a revoked one, a refunded purchase,
 * another product's name, a version it did not buy, a path npm never asks for) is the same 404; 429
 * past the token's window; 503 while the version's files land, or with no signing key.
 */
export async function registryRequest(
	authorization: string | null,
	rawPath: string,
	origin: string,
): Promise<ServiceResult<RegistryAnswer>> {
	const asked = parseRegistryPath(rawPath);
	const secret = bearerToken(authorization);
	if (!asked || !secret) return fail(404, { message: NOT_FOUND });
	const limit = registryLimiter.take(tokenHashParam(secret));
	if (!limit.allowed) {
		return fail(429, {
			message: "Too many requests for this token. Try again shortly.",
			details: { retryAt: new Date(Date.now() + limit.retryAfterMs).toISOString() },
		});
	}
	try {
		const resolved = await resolveSecret(secret);
		if (resolved === "unavailable") return fail(503, { message: NOT_SET_UP });
		if (!resolved || resolved.product_slug !== asked.slug) return fail(404, { message: NOT_FOUND });
		if (asked.kind === "tarball" && asked.version !== resolved.version) {
			return fail(404, { message: NOT_FOUND });
		}
		const key = await signingKey();
		if (!key) return fail(503, { message: NOT_SET_UP });
		if (!resolved.ready && !await materialiseVersion(resolved.version_id)) {
			return fail(503, {
				message: "This package is still being prepared. Try again in a moment.",
				details: { retryAfterSeconds: PREPARING_RETRY_SECONDS },
			});
		}
		const open = (fileId: string) => openOriginal(resolved.product_id, resolved.version_id, fileId);
		const entries = await packageEntries(resolved, key, open);

		if (asked.kind === "tarball") {
			return ok({
				kind: "tarball",
				body: packageStream(entries),
				length: packageLength(entries),
				fileName: tarballFileName(resolved.product_slug, resolved.version),
			});
		}

		const cacheKey =
			`${resolved.entitlement_id}:${resolved.version_id}:${key.keyId}:${PACKAGE_FORMAT}`;
		let digest = integrityCache.get(cacheKey);
		if (!digest) {
			digest = await digestOf(packageStream(entries));
			if (integrityCache.size >= INTEGRITY_CACHE_MAX) {
				integrityCache.delete(integrityCache.keys().next().value as string);
			}
			integrityCache.set(cacheKey, digest);
		}
		return ok({ kind: "packument", body: packumentOf(resolved, origin, digest) });
	} catch (error) {
		console.error("[catalogue:registry]", error instanceof Error ? error.message : error);
		return fail(503, { message: NOT_SET_UP });
	}
}
// #endregion

// #region Gateway
const verifyLimiter = new SlidingWindowLimiter({ max: 60, windowMs: 60_000 });

/**
 * The licence gateway: a signed verdict on whether `token` licenses `product` at `version`, which
 * expires after {@link VERDICT_TTL_HOURS} hours. 429 past the token's window, 503 with no signing key
 * or no database; a kit treats either as "unverified, continue".
 */
export async function verifyLicence(
	input: LicenceVerifyInput,
	now: Date = new Date(),
): Promise<ServiceResult<LicenceVerifyResponse>> {
	const limit = verifyLimiter.take(`v:${createHash("sha256").update(input.token).digest("hex")}`);
	if (!limit.allowed) {
		return fail(429, {
			message: "Too many checks for this token. Try again shortly.",
			details: { retryAt: new Date(now.getTime() + limit.retryAfterMs).toISOString() },
		});
	}
	try {
		const key = await signingKey();
		if (!key) return fail(503, { message: NOT_SET_UP });
		const resolved = await resolveSecret(input.token);
		if (resolved === "unavailable") return fail(503, { message: NOT_SET_UP });
		const verdict = verdictOf(input, resolved, now);
		return ok({
			valid: verdict.valid,
			statement: await signStatement({ ...verdict }, key),
			expiresAt: verdict.expiresAt,
		});
	} catch (error) {
		console.error("[catalogue:registry]", error instanceof Error ? error.message : error);
		return fail(503, { message: NOT_SET_UP });
	}
}
// #endregion
