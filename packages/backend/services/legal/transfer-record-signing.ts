/**
 * transfer-record-signing — how a transfer record is fixed in place (LEGAL_COMPLIANCE LG4, Decision
 * #530 (c)): its payload as RFC 8785 canonical JSON, the SHA-256 of that text's UTF-8 bytes, and an
 * Ed25519 signature over the same bytes with the platform's key (`LEGAL_DEED_SIGNING_KEY`, which the
 * owner generates and no agent sees). The key id is the first 16 hex characters of the SHA-256 of the
 * raw public key, so it needs no second setting and survives a rotation: each record keeps the public
 * key it was signed with, and `/api/legal/transfer-keys` publishes them all.
 *
 * Web Crypto only, so the same code verifies in a browser or any other runtime. Pure apart from the
 * crypto calls; pinned by `transfer-record-signing.test.ts`.
 *
 * @module
 */

// #region Canonical JSON (RFC 8785)
/**
 * The RFC 8785 (JSON Canonicalization Scheme) text of `value`: object members sorted by their names'
 * UTF-16 code units, no whitespace, strings and numbers written as ECMAScript's JSON serialiser writes
 * them, and `undefined` members left out. A value JSON cannot hold (a non-finite number, a bigint, a
 * function, `undefined` itself) throws, so nothing is ever signed in an ambiguous form.
 */
export function canonicalJson(value: unknown): string {
	if (value === null) return "null";
	switch (typeof value) {
		case "boolean":
			return value ? "true" : "false";
		case "number":
			if (!Number.isFinite(value)) throw new TypeError("canonical JSON holds only finite numbers");
			return JSON.stringify(value);
		case "string":
			return JSON.stringify(value);
		case "object": {
			if (Array.isArray(value)) {
				return `[${
					value.map((item) => canonicalJson(item === undefined ? null : item)).join(",")
				}]`;
			}
			const record = value as Record<string, unknown>;
			const keys = Object.keys(record).filter((k) => record[k] !== undefined).sort();
			return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(record[k])}`).join(",")}}`;
		}
		default:
			throw new TypeError(`canonical JSON cannot hold a ${typeof value}`);
	}
}
// #endregion

// #region Bytes
const encoder = new TextEncoder();

/** The UTF-8 bytes of `text`. */
function utf8(text: string): Uint8Array<ArrayBuffer> {
	return encoder.encode(text) as Uint8Array<ArrayBuffer>;
}

/** Lowercase hex of `bytes`. */
function hex(bytes: Uint8Array): string {
	return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Unpadded base64url of `bytes`. */
export function toBase64Url(bytes: Uint8Array): string {
	let binary = "";
	for (const b of bytes) binary += String.fromCharCode(b);
	return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/** The bytes of base64 or base64url text (padded or not), or `null` when it is not that. */
export function fromBase64(text: string): Uint8Array<ArrayBuffer> | null {
	const normal = text.replace(/\s+/g, "").replaceAll("-", "+").replaceAll("_", "/");
	if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normal) || normal.length === 0) return null;
	try {
		const binary = atob(normal.padEnd(Math.ceil(normal.length / 4) * 4, "="));
		return Uint8Array.from(binary, (c) => c.charCodeAt(0));
	} catch {
		return null;
	}
}

/** The SHA-256 of `text`'s UTF-8 bytes, as 64 lowercase hex characters. */
export async function sha256Hex(text: string): Promise<string> {
	return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(text))));
}
// #endregion

// #region The key
/** The fixed PKCS#8 prefix of an Ed25519 private key, before its 32-byte seed (RFC 8410). */
const ED25519_PKCS8_PREFIX = [
	0x30,
	0x2e,
	0x02,
	0x01,
	0x00,
	0x30,
	0x05,
	0x06,
	0x03,
	0x2b,
	0x65,
	0x70,
	0x04,
	0x22,
	0x04,
	0x20,
];

/** The platform's signing key, parsed: never the secret's text, only the usable key and its public half. */
export interface SigningKey {
	/** The Web Crypto private key (non-extractable once parsed). */
	privateKey: CryptoKey;
	/** The raw 32-byte public key, unpadded base64url. */
	publicKey: string;
	/** The first 16 hex characters of the SHA-256 of the raw public key. */
	keyId: string;
}

/**
 * Parse `LEGAL_DEED_SIGNING_KEY`: an Ed25519 private key as base64 or base64url PKCS#8 (48 bytes), a
 * PEM `PRIVATE KEY` block, or the bare 32-byte seed. Anything else, a placeholder or nothing at all is
 * `null`, so the issue job reports the key missing and issues nothing.
 */
export async function parseSigningKey(raw: string | undefined): Promise<SigningKey | null> {
	const text = raw?.trim() ?? "";
	if (!text || text.includes("XXXX")) return null;
	const body = text.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "");
	const bytes = fromBase64(body);
	if (!bytes) return null;
	let pkcs8: Uint8Array<ArrayBuffer>;
	if (bytes.length === 32) {
		pkcs8 = new Uint8Array([...ED25519_PKCS8_PREFIX, ...bytes]);
	} else if (bytes.length === 48 && ED25519_PKCS8_PREFIX.every((b, i) => bytes[i] === b)) {
		pkcs8 = bytes;
	} else {
		return null;
	}
	try {
		const extractable = await crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, true, [
			"sign",
		]);
		const jwk = await crypto.subtle.exportKey("jwk", extractable);
		const publicBytes = jwk.x ? fromBase64(jwk.x) : null;
		if (!publicBytes || publicBytes.length !== 32) return null;
		const privateKey = await crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, false, [
			"sign",
		]);
		const keyId = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", publicBytes))).slice(
			0,
			16,
		);
		return { privateKey, publicKey: toBase64Url(publicBytes), keyId };
	} catch {
		return null;
	}
}
// #endregion

// #region Sign and verify
/** The Ed25519 signature of `text`'s UTF-8 bytes, unpadded base64url. */
export async function signText(text: string, key: SigningKey): Promise<string> {
	const signature = await crypto.subtle.sign({ name: "Ed25519" }, key.privateKey, utf8(text));
	return toBase64Url(new Uint8Array(signature));
}

/**
 * Whether `signature` (base64url) is a valid Ed25519 signature of `text`'s UTF-8 bytes under the raw
 * public key `publicKey` (base64url). Malformed input is `false`, never a throw.
 */
export async function verifyText(
	text: string,
	signature: string,
	publicKey: string,
): Promise<boolean> {
	const sig = fromBase64(signature);
	const pub = fromBase64(publicKey);
	if (!sig || sig.length !== 64 || !pub || pub.length !== 32) return false;
	try {
		const key = await crypto.subtle.importKey("raw", pub, { name: "Ed25519" }, false, ["verify"]);
		return await crypto.subtle.verify({ name: "Ed25519" }, key, sig, utf8(text));
	} catch {
		return false;
	}
}
// #endregion
