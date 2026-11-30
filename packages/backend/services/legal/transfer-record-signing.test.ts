import { assert, assertEquals, assertFalse, assertThrows } from "@std/assert";
import {
	canonicalJson,
	parseSigningKey,
	sha256Hex,
	signText,
	verifyText,
} from "./transfer-record-signing.ts";

/**
 * The transfer record's canonical form and signature (LEGAL_COMPLIANCE LG4, Decision #530 (c)): the
 * payload is serialised as RFC 8785 canonical JSON, hashed with SHA-256 and signed with Ed25519, and a
 * single changed byte, of the payload or of the signature, fails verification.
 */

/** A fresh Ed25519 key in the form the owner puts in `LEGAL_DEED_SIGNING_KEY`: base64 PKCS#8. */
async function freshKeyText(): Promise<string> {
	const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
		"sign",
		"verify",
	]) as CryptoKeyPair;
	const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
	return btoa(String.fromCharCode(...pkcs8));
}

const PAYLOAD = {
	type: "projective.ip-transfer-record",
	version: 1,
	slug: "ipt-2a3b4c5d6e",
	issuedAt: "2026-11-30T16:00:00.000Z",
	files: [{ name: "Logo — final.svg", sha256: "ab".repeat(32), sizeBytes: 1234, stored: true }],
	ip: { portfolioRights: "allowed", mode: "exclusive_transfer" },
};

// #region RFC 8785
Deno.test("canonical JSON sorts every object's keys and keeps array order", () => {
	assertEquals(
		canonicalJson({ b: 2, a: 1, c: { z: [3, { y: 1, x: 2 }] } }),
		'{"a":1,"b":2,"c":{"z":[3,{"x":2,"y":1}]}}',
	);
});

Deno.test("canonical JSON sorts keys by UTF-16 code units (RFC 8785 §3.2.3's example)", () => {
	const input = {
		"€": "Euro Sign",
		"\r": "Carriage Return",
		"דּ": "Hebrew Letter Dalet With Dagesh",
		"1": "One",
		"😀": "Emoji: Grinning Face",
		"\u0080": "Control",
		"ö": "Latin Small Letter O With Diaeresis",
	};
	// Read the order off the text itself: JSON.parse would put the integer-like "1" first again.
	const text = canonicalJson(input);
	const expected = ["\r", "1", "\u0080", "ö", "€", "😀", "דּ"];
	const at = expected.map((k) => text.indexOf(`${JSON.stringify(k)}:`));
	assert(at.every((i) => i > 0), "every key is in the text");
	assertEquals([...at].sort((a, b) => a - b), at, "the keys appear in RFC 8785's order");
});

Deno.test("canonical JSON writes strings as ES JSON does: non-ASCII as itself, controls escaped", () => {
	assertEquals(canonicalJson({ s: '€\u000f\n"\\' }), '{"s":"€\\u000f\\n\\"\\\\"}');
	assertEquals(
		canonicalJson([null, true, false, 0, -0, 1e21, 0.000001]),
		"[null,true,false,0,0,1e+21,0.000001]",
	);
});

Deno.test("canonical JSON leaves out undefined members and refuses what JSON cannot hold", () => {
	assertEquals(canonicalJson({ a: undefined, b: 1 }), '{"b":1}');
	assertThrows(() => canonicalJson({ n: Number.NaN }));
	assertThrows(() => canonicalJson({ n: Number.POSITIVE_INFINITY }));
	assertThrows(() => canonicalJson({ n: 1n }));
	assertThrows(() => canonicalJson(undefined));
});

Deno.test("canonical JSON is the same text however the object was built", () => {
	const { ip: _ip, ...rest } = PAYLOAD;
	const reordered = { ip: { mode: "exclusive_transfer", portfolioRights: "allowed" }, ...rest };
	assertEquals(canonicalJson(reordered), canonicalJson(PAYLOAD));
});
// #endregion

// #region SHA-256 and Ed25519
Deno.test("sha256Hex hashes the text's UTF-8 bytes", async () => {
	assertEquals(
		await sha256Hex(""),
		"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
	);
	assertEquals(
		await sha256Hex("abc"),
		"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
	);
});

Deno.test("the canonical payload signs and verifies under the key's published public key", async () => {
	const keyText = await freshKeyText();
	const key = await parseSigningKey(keyText);
	assert(key, "a base64 PKCS#8 Ed25519 key parses");
	const text = canonicalJson(PAYLOAD);
	const signature = await signText(text, key);
	assert(await verifyText(text, signature, key.publicKey));
	assertEquals(
		key.keyId,
		(await parseSigningKey(keyText))?.keyId,
		"the key id is stable for one key",
	);
	assert(/^[0-9a-f]{16}$/.test(key.keyId));
	assertFalse(
		JSON.stringify(key).includes(keyText),
		"the parsed key never carries the secret as text",
	);
});

Deno.test("one changed byte of the payload, or of the signature, fails verification", async () => {
	const key = (await parseSigningKey(await freshKeyText()))!;
	const text = canonicalJson(PAYLOAD);
	const signature = await signText(text, key);
	for (let i = 0; i < text.length; i += Math.max(1, Math.floor(text.length / 25))) {
		const altered = text.slice(0, i) + String.fromCharCode(text.charCodeAt(i) ^ 1) +
			text.slice(i + 1);
		assertFalse(await verifyText(altered, signature, key.publicKey), `byte ${i} changed`);
	}
	const bytes = Uint8Array.from(
		atob(signature.replaceAll("-", "+").replaceAll("_", "/")),
		(c) => c.charCodeAt(0),
	);
	bytes[0] ^= 1;
	const forged = btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_")
		.replace(/=+$/, "");
	assertFalse(await verifyText(text, forged, key.publicKey));
});

Deno.test("another key's public key does not verify the record", async () => {
	const a = (await parseSigningKey(await freshKeyText()))!;
	const b = (await parseSigningKey(await freshKeyText()))!;
	const text = canonicalJson(PAYLOAD);
	assertFalse(await verifyText(text, await signText(text, a), b.publicKey));
	assert(a.keyId !== b.keyId);
});

Deno.test("a placeholder, an empty or a malformed key is no key", async () => {
	for (const raw of [undefined, "", "XXXX-XXXX", "not base64 at all!", btoa("short")]) {
		assertEquals(await parseSigningKey(raw), null, String(raw));
	}
});

Deno.test("a 32-byte seed (base64url) is accepted as the same key as its PKCS#8 form", async () => {
	const pkcs8 = await freshKeyText();
	const seed = Uint8Array.from(atob(pkcs8), (c) => c.charCodeAt(0)).slice(16);
	const seedText = btoa(String.fromCharCode(...seed)).replaceAll("+", "-").replaceAll("/", "_")
		.replace(/=+$/, "");
	assertEquals((await parseSigningKey(seedText))?.keyId, (await parseSigningKey(pkcs8))?.keyId);
});
// #endregion
