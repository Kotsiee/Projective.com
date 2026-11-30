import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import {
	AUDIT_PACK_FORMAT,
	AUDIT_PACK_TYPE,
	type AuditPackFile,
	type AuditPackManifest,
	AuditPackManifestSchema,
	type AuditPackSide,
	type AuditPackSignature,
	AuditPackSignatureSchema,
} from "@projective/types/legal";
import {
	canonicalJson,
	sha256Hex,
	type SigningKey,
	signText,
	verifyText,
} from "./transfer-record-signing.ts";

/**
 * audit-pack-archive — the pure assembly and check of a project's audit pack (LEGAL LG5, Decision
 * #646). The ZIP holds the pack's files, a `manifest.json` listing every one of them with its SHA-256
 * and size, written as its RFC 8785 canonical JSON, and a `signature.json` holding the Ed25519
 * signature of `manifest.json`'s exact bytes under the transfer records' key (`LEGAL_DEED_SIGNING_KEY`,
 * {@link SigningKey}), with the key id and public key. Anyone holding the pack checks it with
 * {@link verifyAuditPack}'s steps: hash each file, compare with the manifest, verify the signature
 * against a key published at `/api/legal/transfer-keys`. No I/O.
 */

/** The two files the manifest cannot list: itself, and the signature over it. */
export const MANIFEST_PATH = "manifest.json";
export const SIGNATURE_PATH = "signature.json";

/** One file of the pack before it is listed: its path inside the ZIP and its bytes. */
export interface PackFileInput {
	path: string;
	bytes: Uint8Array;
}

/** Everything one pack is built from. */
export interface AuditPackArchiveInput {
	slug: string;
	side: AuditPackSide;
	project: { slug: string; title: string };
	requestedAt: string;
	generatedAt: Date;
	files: readonly PackFileInput[];
}

/** What the builder returns: the ZIP, its manifest and signature, and the facts the job settles with. */
export interface BuiltAuditPack {
	bytes: Uint8Array;
	manifest: AuditPackManifest;
	signature: AuditPackSignature;
	/** The SHA-256 of `manifest.json`'s bytes. */
	manifestSha256: string;
	/** Every file in the ZIP, the manifest and signature included. */
	fileCount: number;
}

/** The SHA-256 of `bytes` as 64 lowercase hex characters. */
export async function sha256OfBytes(bytes: Uint8Array): Promise<string> {
	const copy = new Uint8Array(bytes);
	const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", copy));
	return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A path is safe inside the ZIP: relative, forward slashes, no `..`, and not one of the two reserved. */
export function isSafePackPath(path: string): boolean {
	return /^[A-Za-z0-9][A-Za-z0-9._ -]*(\/[A-Za-z0-9][A-Za-z0-9._ -]*)*$/.test(path) &&
		!path.split("/").some((part) => part === "." || part === "..") &&
		path !== MANIFEST_PATH && path !== SIGNATURE_PATH;
}

/**
 * Build the pack: list and hash every file, write the manifest as canonical JSON, sign its bytes, and
 * zip it all. Throws on a duplicate or unsafe path, so a pack never lists a file twice or one outside it.
 */
export async function buildAuditPack(
	input: AuditPackArchiveInput,
	key: SigningKey,
): Promise<BuiltAuditPack> {
	const seen = new Set<string>();
	const listed: AuditPackFile[] = [];
	for (const file of input.files) {
		if (!isSafePackPath(file.path)) throw new Error(`An audit pack path is not safe: ${file.path}`);
		if (seen.has(file.path)) throw new Error(`An audit pack lists ${file.path} twice.`);
		seen.add(file.path);
		listed.push({
			path: file.path,
			sha256: await sha256OfBytes(file.bytes),
			bytes: file.bytes.byteLength,
		});
	}
	listed.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

	const manifest = AuditPackManifestSchema.parse({
		type: AUDIT_PACK_TYPE,
		version: AUDIT_PACK_FORMAT,
		slug: input.slug,
		side: input.side,
		project: input.project,
		requestedAt: input.requestedAt,
		generatedAt: input.generatedAt.toISOString(),
		keyId: key.keyId,
		files: listed,
	});
	const manifestText = canonicalJson(manifest);
	const manifestSha256 = await sha256Hex(manifestText);
	const signature = AuditPackSignatureSchema.parse({
		algorithm: "Ed25519",
		canonicalization: "RFC 8785",
		signs: MANIFEST_PATH,
		keyId: key.keyId,
		publicKey: key.publicKey,
		manifestSha256,
		signature: await signText(manifestText, key),
	});

	const entries: Record<string, Uint8Array> = {};
	for (const file of input.files) entries[file.path] = file.bytes;
	entries[MANIFEST_PATH] = strToU8(manifestText);
	entries[SIGNATURE_PATH] = strToU8(JSON.stringify(signature, null, 2));
	return {
		bytes: zipSync(entries, { level: 6, mtime: input.generatedAt }),
		manifest,
		signature,
		manifestSha256,
		fileCount: input.files.length + 2,
	};
}

/** What checking a pack found. */
export interface AuditPackCheck {
	valid: boolean;
	/** Each thing that failed, in words; empty when valid. */
	problems: string[];
	manifest: AuditPackManifest | null;
	signature: AuditPackSignature | null;
}

/**
 * Check a pack's ZIP the way anyone holding it can: the signature over `manifest.json`'s bytes under
 * its public key, and every listed file's SHA-256 and size against the file in the ZIP, with nothing
 * in the ZIP the manifest does not list. `trustedKeys`, when given, are the public keys the reader
 * trusts (those published at `/api/legal/transfer-keys`); a pack signed with any other is not valid.
 */
export async function verifyAuditPack(
	zip: Uint8Array,
	trustedKeys?: readonly string[],
): Promise<AuditPackCheck> {
	const problems: string[] = [];
	let entries: Record<string, Uint8Array>;
	try {
		entries = unzipSync(zip);
	} catch {
		return {
			valid: false,
			problems: ["The file is not a ZIP archive."],
			manifest: null,
			signature: null,
		};
	}
	const manifestBytes = entries[MANIFEST_PATH];
	const signatureBytes = entries[SIGNATURE_PATH];
	if (!manifestBytes || !signatureBytes) {
		return {
			valid: false,
			problems: ["The manifest or its signature is missing."],
			manifest: null,
			signature: null,
		};
	}
	const manifestText = strFromU8(manifestBytes);
	const manifest = AuditPackManifestSchema.safeParse(safeJson(manifestText));
	const signature = AuditPackSignatureSchema.safeParse(safeJson(strFromU8(signatureBytes)));
	if (!manifest.success || !signature.success) {
		return {
			valid: false,
			problems: ["The manifest or its signature cannot be read."],
			manifest: manifest.success ? manifest.data : null,
			signature: signature.success ? signature.data : null,
		};
	}
	if (canonicalJson(manifest.data) !== manifestText) {
		problems.push("The manifest is not in canonical form.");
	}
	if ((await sha256Hex(manifestText)) !== signature.data.manifestSha256) {
		problems.push("The manifest's SHA-256 is not the one the signature names.");
	}
	if (signature.data.keyId !== manifest.data.keyId) {
		problems.push("The manifest and the signature name different keys.");
	}
	if (trustedKeys && !trustedKeys.includes(signature.data.publicKey)) {
		problems.push("The pack is signed with a key that is not published.");
	}
	if (!(await verifyText(manifestText, signature.data.signature, signature.data.publicKey))) {
		problems.push("The signature does not verify.");
	}
	const listed = new Set<string>();
	for (const file of manifest.data.files) {
		listed.add(file.path);
		const bytes = entries[file.path];
		if (!bytes) {
			problems.push(`${file.path} is listed but missing.`);
			continue;
		}
		if (bytes.byteLength !== file.bytes) {
			problems.push(`${file.path} is not the size the manifest lists.`);
		}
		if ((await sha256OfBytes(bytes)) !== file.sha256) {
			problems.push(`${file.path} does not match its SHA-256.`);
		}
	}
	for (const path of Object.keys(entries)) {
		if (path === MANIFEST_PATH || path === SIGNATURE_PATH || path.endsWith("/")) continue;
		if (!listed.has(path)) problems.push(`${path} is in the pack but not in the manifest.`);
	}
	return {
		valid: problems.length === 0,
		problems,
		manifest: manifest.data,
		signature: signature.data,
	};
}

function safeJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
}
