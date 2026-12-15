import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { LICENCE_TOKEN_RE } from "@projective/types/catalogue";
import { canonicalJson, parseSigningKey } from "../legal/transfer-record-signing.ts";
import {
	bearerToken,
	digestOf,
	licenceStatement,
	mintSecret,
	packageEntries,
	packumentOf,
	parseRegistryPath,
	type ResolvedToken,
	signStatement,
	tokenHashParam,
	verdictOf,
} from "./registry.ts";
import { packageStream } from "./registry-package.ts";
import { test } from "@projective/testing";

/*
 * registry (MARKETPLACE SC9 phase 6, Decision #656): the rules the npm registry and the licence gateway
 * run on, without a database. The doors and their refusals are `supabase/probes/licence_tokens.sql`.
 */

// #region Fixtures
const SEED = btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => i + 1)));

const RESOLVED: ResolvedToken = {
	token_id: "00000000-0000-4000-8000-000000000001",
	entitlement_id: "00000000-0000-4000-8000-000000000002",
	entitlement_slug: "ent-23456789ab",
	licence: "commercial",
	seats: 3,
	purchased_at: "2026-11-30T09:00:00+00:00",
	product_id: "00000000-0000-4000-8000-000000000003",
	product_slug: "prd-bcdefghjkm",
	version_id: "00000000-0000-4000-8000-000000000004",
	version: 2,
	manifest: [
		{
			fileId: "00000000-0000-4000-8000-000000000005",
			name: "tokens.ts",
			label: "Tokens",
			extension: ".ts",
			bytes: 11,
			mime: "text/plain",
		},
	],
	ready: true,
};

function stream(text: string): ReadableStream<Uint8Array> {
	return new Blob([text]).stream();
}

async function gunzipText(s: ReadableStream<Uint8Array>): Promise<string> {
	const raw = new Uint8Array(
		await new Response(
			s.pipeThrough(new DecompressionStream("gzip") as unknown as TransformStream<Uint8Array, Uint8Array>),
		).arrayBuffer(),
	);
	return new TextDecoder().decode(raw);
}

async function verifies(signed: { statement: unknown; signature: string }, publicKey: string) {
	const raw = Uint8Array.from(
		atob(publicKey.replaceAll("-", "+").replaceAll("_", "/") + "="),
		(c) => c.charCodeAt(0),
	);
	const sig = Uint8Array.from(
		atob(signed.signature.replaceAll("-", "+").replaceAll("_", "/").padEnd(88, "=")),
		(c) => c.charCodeAt(0),
	);
	const key = await crypto.subtle.importKey("raw", raw, { name: "Ed25519" }, false, ["verify"]);
	return crypto.subtle.verify(
		{ name: "Ed25519" },
		key,
		sig,
		new TextEncoder().encode(canonicalJson(signed.statement)),
	);
}
// #endregion

// #region Paths and tokens
test("the registry answers exactly npm's two requests for a scoped package", () => {
	assertEquals(parseRegistryPath("@projective-kits%2fprd-bcdefghjkm"), {
		kind: "packument",
		slug: "prd-bcdefghjkm",
	});
	assertEquals(parseRegistryPath("@projective-kits/prd-bcdefghjkm"), {
		kind: "packument",
		slug: "prd-bcdefghjkm",
	});
	assertEquals(parseRegistryPath("@projective-kits/prd-bcdefghjkm/-/prd-bcdefghjkm-2.0.0.tgz"), {
		kind: "tarball",
		slug: "prd-bcdefghjkm",
		version: 2,
	});
	for (
		const path of [
			"",
			"-/whoami",
			"@projective/prd-bcdefghjkm",
			"@projective-kits/prd-bcdefghjkm/-/prd-zzzzzzzzzz-2.0.0.tgz",
			"@projective-kits/prd-bcdefghjkm/-/prd-bcdefghjkm-2.1.0.tgz",
			"@projective-kits/prd-bcdefghjkm/../secrets",
			"@projective-kits/PRD-BCDEFGHJKM",
			"%E0%A4%A",
		]
	) assertEquals(parseRegistryPath(path), null, path);
});

test("a token is pjt_ and 43 base64url characters; only a well-formed bearer counts", () => {
	const a = mintSecret();
	const b = mintSecret();
	assert(LICENCE_TOKEN_RE.test(a), a);
	assertNotEquals(a, b);
	assertEquals(bearerToken(`Bearer ${a}`), a);
	assertEquals(bearerToken(`bearer  ${a} `), a);
	assertEquals(bearerToken(`Basic ${a}`), null);
	assertEquals(bearerToken("Bearer pjt_short"), null);
	assertEquals(bearerToken(null), null);
});

test("a token is stored as its SHA-256, in PostgREST's bytea form", () => {
	assertEquals(
		tokenHashParam("abc"),
		"\\xba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
	);
});
// #endregion

// #region The verdict
const NOW = new Date("2026-12-01T10:00:00Z");

test("a token licenses its own product at its own version, by package name or slug", () => {
	for (
		const [product, version] of [
			["@projective-kits/prd-bcdefghjkm", "2.0.0"],
			["prd-bcdefghjkm", "2"],
			["prd-bcdefghjkm", 2],
		] as const
	) {
		const v = verdictOf({ token: "x", product, version }, RESOLVED, NOW);
		assertEquals(v.valid, true, `${product} ${version}`);
		assertEquals(v.licence, "commercial");
		assertEquals(v.seats, 3);
	}
	const v = verdictOf({ token: "x", product: "prd-bcdefghjkm", version: "2.0.0" }, RESOLVED, NOW);
	assertEquals(v.expiresAt, "2026-12-02T10:00:00.000Z");
});

test("anything else is invalid and names only what was asked", () => {
	for (
		const v of [
			verdictOf({ token: "x", product: "prd-bcdefghjkm", version: "3.0.0" }, RESOLVED, NOW),
			verdictOf({ token: "x", product: "prd-23456789ab", version: "2.0.0" }, RESOLVED, NOW),
			verdictOf({ token: "x", product: "prd-bcdefghjkm", version: "2.0.0" }, null, NOW),
		]
	) {
		assertEquals(v.valid, false);
		assertEquals("licence" in v, false);
		assertEquals("seats" in v, false);
		assertEquals(Object.keys(v).sort(), [
			"expiresAt",
			"issuedAt",
			"product",
			"type",
			"valid",
			"version",
		]);
	}
});
// #endregion

// #region Signatures
test("a statement is signed deterministically and verifies against the published key", async () => {
	const key = await parseSigningKey(SEED);
	assert(key);
	const statement = { ...licenceStatement(RESOLVED) };
	const a = await signStatement(statement, key);
	const b = await signStatement(statement, key);
	assertEquals(a, b);
	assertEquals(a.algorithm, "Ed25519");
	assertEquals(a.canonicalization, "RFC 8785");
	assert(await verifies(a, key.publicKey));
	assert(!await verifies({ ...a, statement: { ...statement, seats: 999 } }, key.publicKey));
});

test("the licence states the purchase, fixed for its life", () => {
	assertEquals(licenceStatement(RESOLVED), {
		type: "projective.licence",
		package: "@projective-kits/prd-bcdefghjkm",
		product: "prd-bcdefghjkm",
		version: 2,
		licence: "commercial",
		seats: 3,
		entitlement: "ent-23456789ab",
		issuedAt: "2026-11-30T09:00:00.000Z",
	});
});
// #endregion

// #region The package
test("a buyer's package carries their signed licence and the version's files", async () => {
	const key = (await parseSigningKey(SEED))!;
	const entries = await packageEntries(
		RESOLVED,
		key,
		() => Promise.resolve(stream("export {};\n")),
	);
	assertEquals(entries.map((e) => e.path), [
		"package/package.json",
		"package/LICENCE.projective.json",
		"package/files/tokens.ts",
	]);
	const tar = await gunzipText(packageStream(entries));
	assert(tar.includes('"name": "@projective-kits/prd-bcdefghjkm"'));
	assert(tar.includes('"version": "2.0.0"'));
	assert(tar.includes('"entitlement": "ent-23456789ab"'));
	assert(tar.includes('"keys": "/api/licences/keys"'));
	assert(tar.includes("export {};\n"));
});

test("two buyers of one product get different archives; one buyer always the same", async () => {
	const key = (await parseSigningKey(SEED))!;
	const open = () => Promise.resolve(stream("export {};\n"));
	const mine = await digestOf(packageStream(await packageEntries(RESOLVED, key, open)));
	const again = await digestOf(packageStream(await packageEntries(RESOLVED, key, open)));
	const theirs = await digestOf(
		packageStream(
			await packageEntries({ ...RESOLVED, entitlement_slug: "ent-cdefghjkmn" }, key, open),
		),
	);
	assertEquals(mine, again);
	assertNotEquals(mine.integrity, theirs.integrity);
	assert(mine.integrity.startsWith("sha512-"));
	assertEquals(mine.shasum.length, 40);
});

test("the packument lists one version, the purchase's, with its tarball and integrity", () => {
	const doc = packumentOf(RESOLVED, "https://projective.test", {
		integrity: "sha512-abc",
		shasum: "0".repeat(40),
	});
	assertEquals(doc.name, "@projective-kits/prd-bcdefghjkm");
	assertEquals(doc["dist-tags"], { latest: "2.0.0" });
	const versions = doc.versions as Record<string, { dist: Record<string, string> }>;
	assertEquals(Object.keys(versions), ["2.0.0"]);
	assertEquals(
		versions["2.0.0"].dist.tarball,
		"https://projective.test/api/registry/@projective-kits/prd-bcdefghjkm/-/prd-bcdefghjkm-2.0.0.tgz",
	);
	assertEquals(versions["2.0.0"].dist.integrity, "sha512-abc");
});
// #endregion
