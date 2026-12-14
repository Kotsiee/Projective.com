import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import {
	buildAuditPack,
	isSafePackPath,
	sha256OfBytes,
	verifyAuditPack,
} from "./audit-pack-archive.ts";
import { canonicalJson, parseSigningKey, type SigningKey } from "./transfer-record-signing.ts";
import { test } from "@projective/testing";

/**
 * A project's audit pack as a signed bundle (LEGAL LG5, Decision #646): the manifest lists every file
 * with its SHA-256 and size, is written as canonical JSON and signed with the transfer records' key,
 * and one changed byte anywhere (a file, the manifest, the signature), a file the manifest does not
 * list, or a key nobody published makes the pack not valid.
 */

async function freshKey(): Promise<SigningKey> {
	const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
		"sign",
		"verify",
	]) as CryptoKeyPair;
	const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
	const key = await parseSigningKey(btoa(String.fromCharCode(...pkcs8)));
	if (!key) throw new Error("the test key did not parse");
	return key;
}

const FILES = [
	{ path: "README.txt", bytes: strToU8("Read me first.\n") },
	{ path: "project.json", bytes: strToU8('{"title":"Brand refresh"}\n') },
	{
		path: "invoices/projective-invoice-ab12cd34.pdf",
		bytes: new Uint8Array([37, 80, 68, 70, 1, 2, 3]),
	},
];

async function pack(key: SigningKey) {
	return await buildAuditPack({
		slug: "apk-2a3b4c5d6e",
		side: "client",
		project: { slug: "prj-2a3b4c5d6e", title: "Brand refresh" },
		requestedAt: "2026-11-30T15:00:00.000Z",
		generatedAt: new Date("2026-11-30T16:00:00.000Z"),
		files: FILES,
	}, key);
}

/** The ZIP with one entry replaced (or added). */
function rezip(bytes: Uint8Array, path: string, replacement: Uint8Array): Uint8Array {
	const entries = unzipSync(bytes);
	entries[path] = new Uint8Array(replacement);
	return zipSync(entries);
}

test("the manifest lists every file with its SHA-256 and size, and the pack verifies", async () => {
	const key = await freshKey();
	const built = await pack(key);
	assertEquals(built.fileCount, FILES.length + 2);
	assertEquals(built.manifest.files.map((f) => f.path), [
		"README.txt",
		"invoices/projective-invoice-ab12cd34.pdf",
		"project.json",
	]);
	for (const file of FILES) {
		const listed = built.manifest.files.find((f) => f.path === file.path)!;
		assertEquals(listed.sha256, await sha256OfBytes(file.bytes));
		assertEquals(listed.bytes, file.bytes.byteLength);
	}
	const entries = unzipSync(built.bytes);
	assertEquals(
		strFromU8(entries["manifest.json"]),
		canonicalJson(built.manifest),
		"manifest.json is the canonical text",
	);
	const check = await verifyAuditPack(built.bytes, [key.publicKey]);
	assert(check.valid, check.problems.join("; "));
	assertEquals(check.signature?.keyId, key.keyId);
});

test("a changed file is caught by its hash", async () => {
	const built = await pack(await freshKey());
	const check = await verifyAuditPack(
		rezip(built.bytes, "project.json", strToU8('{"title":"Brand refresh!"}\n')),
	);
	assertFalse(check.valid);
	assert(check.problems.some((p) => p.includes("project.json")));
});

test("a file the manifest does not list makes the pack not valid", async () => {
	const built = await pack(await freshKey());
	const check = await verifyAuditPack(rezip(built.bytes, "extra.txt", strToU8("slipped in")));
	assertFalse(check.valid);
	assert(check.problems.some((p) => p.includes("extra.txt")));
});

test("an edited manifest fails its signature", async () => {
	const built = await pack(await freshKey());
	const edited = canonicalJson({ ...built.manifest, side: "payee" });
	const check = await verifyAuditPack(rezip(built.bytes, "manifest.json", strToU8(edited)));
	assertFalse(check.valid);
	assert(check.problems.includes("The signature does not verify."));
});

test("a pack signed with a key nobody published is not valid", async () => {
	const built = await pack(await freshKey());
	const other = await freshKey();
	const check = await verifyAuditPack(built.bytes, [other.publicKey]);
	assertFalse(check.valid);
	assert(check.problems.includes("The pack is signed with a key that is not published."));
});

test("a path that is unsafe, reserved or listed twice is refused", async () => {
	const key = await freshKey();
	for (
		const path of ["../escape.txt", "/abs.txt", "manifest.json", "signature.json", "a/../b.txt"]
	) {
		assertFalse(isSafePackPath(path), path);
	}
	assert(isSafePackPath("transfer-records/ipt-2a3b4c5d6e.pdf"));
	await assertRejects(() =>
		buildAuditPack({
			slug: "apk-2a3b4c5d6e",
			side: "payee",
			project: { slug: "prj-2a3b4c5d6e", title: "x" },
			requestedAt: "2026-11-30T15:00:00.000Z",
			generatedAt: new Date(),
			files: [FILES[0], FILES[0]],
		}, key)
	);
});

test("anything that is not a pack is not valid, never a throw", async () => {
	assertFalse((await verifyAuditPack(new Uint8Array([1, 2, 3]))).valid);
	assertFalse((await verifyAuditPack(zipSync({ "README.txt": strToU8("hi") }))).valid);
});
