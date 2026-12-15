import { assert, assertEquals } from "@std/assert";
import { checkLicence, type LicencePublicKey } from "./licence-client.ts";
import { test } from "@projective/testing";

/*
 * licence-client (MARKETPLACE SC9 phase 6, Decision #656; architecture/asset-delivery.md §14 phase 6
 * "an unreachable gateway leaves a kit working"): the kit's check never throws and never hangs, and
 * anything but a readable, verifiable verdict is `unverified`, which a kit treats as "continue".
 */

// #region Fixtures
const BASE = {
	origin: "https://projective.test",
	token: `pjt_${"a".repeat(43)}`,
	product: "@projective-kits/prd-bcdefghjkm",
	version: "2.0.0",
};

function canonical(value: unknown): string {
	if (value === null || typeof value !== "object") return JSON.stringify(value);
	if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
	const record = value as Record<string, unknown>;
	return `{${
		Object.keys(record).filter((k) => record[k] !== undefined).sort().map((k) =>
			`${JSON.stringify(k)}:${canonical(record[k])}`
		).join(",")
	}}`;
}

function b64url(bytes: Uint8Array): string {
	return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(
		/=+$/,
		"",
	);
}

/** A signing key pair and the published form of its public half. */
async function keyPair(): Promise<
	{ sign: (s: unknown) => Promise<string>; published: LicencePublicKey }
> {
	const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
		"sign",
		"verify",
	]) as CryptoKeyPair;
	const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
	return {
		sign: async (s) =>
			b64url(
				new Uint8Array(
					await crypto.subtle.sign(
						{ name: "Ed25519" },
						pair.privateKey,
						new TextEncoder().encode(canonical(s)),
					),
				),
			),
		published: { keyId: "k1", publicKey: b64url(raw) },
	};
}

function answering(body: unknown, status = 200): typeof fetch {
	return () => Promise.resolve(Response.json(body, { status }));
}

async function verdict(valid: boolean, sign: (s: unknown) => Promise<string>) {
	const statement = {
		type: "projective.licence.verdict",
		product: BASE.product,
		version: BASE.version,
		valid,
		issuedAt: "2026-12-01T10:00:00.000Z",
		expiresAt: "2026-12-02T10:00:00.000Z",
	};
	return {
		valid,
		expiresAt: statement.expiresAt,
		statement: {
			statement,
			signature: await sign(statement),
			keyId: "k1",
			algorithm: "Ed25519",
			canonicalization: "RFC 8785",
		},
	};
}
// #endregion

// #region Fails open
test("an unreachable gateway: unverified, not a throw", async () => {
	const result = await checkLicence({
		...BASE,
		fetch: () => Promise.reject(new TypeError("connection refused")),
	});
	assertEquals(result.status, "unverified");
});

test("a gateway that never answers: unverified within the timeout", async () => {
	const started = Date.now();
	const result = await checkLicence({
		...BASE,
		timeoutMs: 50,
		fetch: (_url, init) =>
			new Promise((_resolve, reject) => {
				init?.signal?.addEventListener("abort", () =>
					reject(new DOMException("aborted", "AbortError")));
			}),
	});
	assertEquals(result.status, "unverified");
	assert(Date.now() - started < 2000);
});

test("a 503, a 429 or a 400 from the gateway: unverified", async () => {
	for (const status of [503, 429, 400, 500]) {
		const result = await checkLicence({ ...BASE, fetch: answering({ message: "no" }, status) });
		assertEquals(result.status, "unverified", String(status));
	}
});

test("an unreadable body: unverified", async () => {
	for (
		const fetch of [
			() => Promise.resolve(new Response("<html>oops</html>")),
			answering({ valid: true }),
			answering({ valid: true, expiresAt: "x", statement: { statement: { valid: false } } }),
		] as (typeof globalThis.fetch)[]
	) {
		assertEquals((await checkLicence({ ...BASE, fetch })).status, "unverified");
	}
});
// #endregion

// #region Verdicts
test("a signed valid verdict: valid, checked against the published key", async () => {
	const { sign, published } = await keyPair();
	const result = await checkLicence({
		...BASE,
		keys: [published],
		fetch: answering(await verdict(true, sign)),
	});
	assertEquals(result.status, "valid");
});

test("a signed invalid verdict: invalid, the gateway's own word", async () => {
	const { sign, published } = await keyPair();
	const result = await checkLicence({
		...BASE,
		keys: [published],
		fetch: answering(await verdict(false, sign)),
	});
	assertEquals(result.status, "invalid");
});

test("a verdict signed by another key, or altered, is unverified, never valid", async () => {
	const ours = await keyPair();
	const theirs = await keyPair();
	const forged = await checkLicence({
		...BASE,
		keys: [ours.published],
		fetch: answering(await verdict(true, theirs.sign)),
	});
	assertEquals(forged.status, "unverified");
	const body = await verdict(false, ours.sign);
	const altered = {
		...body,
		valid: true,
		statement: { ...body.statement, statement: { ...body.statement.statement, valid: true } },
	};
	const tampered = await checkLicence({
		...BASE,
		keys: [ours.published],
		fetch: answering(altered),
	});
	assertEquals(tampered.status, "unverified");
});

test("the check posts the token, product and version to the gateway as JSON", async () => {
	let seen: { url: string; body: unknown; type: string | null } | null = null;
	await checkLicence({
		...BASE,
		fetch: (url, init) => {
			seen = {
				url: String(url),
				body: JSON.parse(String(init?.body)),
				type: new Headers(init?.headers).get("content-type"),
			};
			return Promise.resolve(Response.json({}, { status: 503 }));
		},
	});
	assertEquals(seen, {
		url: "https://projective.test/api/licences/verify",
		body: { token: BASE.token, product: BASE.product, version: BASE.version },
		type: "application/json",
	});
});
// #endregion
