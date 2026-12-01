import { z } from "zod";
import { refineSniff, sniffBytes, zipEntryNames } from "../files/sniff.ts";

/**
 * sale-original — what a file must be to be sold as a product (MARKETPLACE SC9 phase 2, Decision #658;
 * ASSET_DELIVERY_ARCHITECTURE.md §8.3).
 *
 * A file a product delivers is checked when it is attached and again before publishing: its format is
 * decided from its bytes (never its name or the type a browser declared) against the whitelist below,
 * an archive's members are inspected (`services/catalogue/sale-original-archive.ts`), and the file is
 * scanned for malware. The catalogue service records each verdict in `catalogue.sale_original_checks`,
 * and the publish freeze delivers only admitted files.
 *
 * Only sale originals follow this list. A collaboration upload keeps the library's rule, where only
 * hostile bytes are refused (Decision #148).
 *
 * {@link classifySaleOriginal} is pure and synchronous: it reads the bytes it is given and answers a
 * format or the seller's reason. A new format is added to the table here, deliberately.
 */

// #region The record
/** The whitelist revision a verdict was made under (`sale_original_checks.policy`). */
export const SALE_ORIGINAL_POLICY = "2026-12-01";

/** The largest file checked in this step: the safety node's scan route takes 64 MiB (ASSET §8.4). */
export const SALE_ORIGINAL_CHECK_MAX_BYTES = 64 * 1024 * 1024;

/** One row of `catalogue.sale_original_checks`, every column. */
export const SaleOriginalCheckRowSchema = z.object({
	file_id: z.string().uuid(),
	content_hash: z.string(),
	admitted: z.boolean(),
	format: z.string().max(40),
	reason: z.string().max(300).nullable(),
	scan: z.record(z.string(), z.unknown()),
	policy: z.string(),
	checked_at: z.string(),
});
export type SaleOriginalCheckRow = z.infer<typeof SaleOriginalCheckRowSchema>;
// #endregion

// #region The whitelist
/** The §8.3 categories, keyed like the platform's `FileCategory` taxonomy. */
export type SaleOriginalCategory =
	| "image"
	| "document"
	| "audio"
	| "video"
	| "3d"
	| "font"
	| "archive";

/** An archive the inspector opens: a ZIP, a TAR, or a gzipped TAR. */
export type SaleOriginalArchive = "zip" | "tar" | "tgz";

/** What the bytes are, when they are a format a product may deliver. */
export interface SaleOriginalFormat {
	ok: true;
	/** The format, lower case: `png`, `pdf`, `glb`, `tar.gz`, … */
	format: string;
	category: SaleOriginalCategory;
	/** Set when the file is an archive whose members must be inspected. */
	archive: SaleOriginalArchive | null;
}

/** Why the bytes cannot be sold, in the seller's words. */
export interface SaleOriginalRefusal {
	ok: false;
	reason: string;
}

export type SaleOriginalVerdict = SaleOriginalFormat | SaleOriginalRefusal;

/** Every format the whitelist admits, by category (ASSET §8.3), for copy and docs. */
export const SALE_ORIGINAL_FORMATS: Readonly<Record<SaleOriginalCategory, readonly string[]>> = {
	image: ["png", "jpeg", "webp", "avif", "tiff", "heic", "psd", "ai", "eps", "svg"],
	document: ["pdf", "epub", "docx", "xlsx", "pptx"],
	audio: ["wav", "flac", "aiff", "mp3", "ogg", "m4a"],
	video: ["mp4", "mov", "webm", "mkv"],
	"3d": ["glb", "gltf", "obj", "fbx", "stl", "blend", "usdz", "3mf", "step"],
	font: ["otf", "ttf", "woff2"],
	archive: ["zip", "tar", "tar.gz"],
};

const ok = (
	format: string,
	category: SaleOriginalCategory,
	archive: SaleOriginalArchive | null = null,
): SaleOriginalFormat => ({ ok: true, format, category, archive });

const no = (reason: string): SaleOriginalRefusal => ({ ok: false, reason });

/** The sentence for a format the list leaves out. */
function notSold(label: string): SaleOriginalRefusal {
	return no(
		`${label} can't be sold as a product file. Use an image, document, audio, video, 3D, font or ZIP/TAR format.`,
	);
}
// #endregion

// #region Byte helpers
function ascii(b: Uint8Array, start: number, text: string): boolean {
	if (start + text.length > b.length) return false;
	for (let i = 0; i < text.length; i++) if (b[start + i] !== text.charCodeAt(i)) return false;
	return true;
}

function u32le(b: Uint8Array, i: number): number {
	return (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
}

/** Whether `needle` occurs in `b` between `from` and `to`. */
function contains(b: Uint8Array, needle: string, from = 0, to = b.length): boolean {
	const first = needle.charCodeAt(0);
	const end = Math.min(to, b.length) - needle.length;
	outer: for (let i = Math.max(0, from); i <= end; i++) {
		if (b[i] !== first) continue;
		for (let j = 1; j < needle.length; j++) if (b[i + j] !== needle.charCodeAt(j)) continue outer;
		return true;
	}
	return false;
}

/** The first `n` bytes as text, when they read as text (no NUL, few controls). */
function textHead(b: Uint8Array, n = 65_536): string | null {
	const head = b.subarray(0, Math.min(n, b.length));
	let controls = 0;
	for (const c of head) {
		if (c === 0) return null;
		if (c < 9 || (c > 13 && c < 32)) controls++;
	}
	if (controls > head.length / 100) return null;
	return new TextDecoder("utf-8", { fatal: false }).decode(head).replace(/^﻿/, "");
}

/** The file's extension, lower case, without the dot (`tar.gz` kept whole). */
export function extensionOf(name: string): string {
	const lower = name.toLowerCase().trim();
	if (lower.endsWith(".tar.gz")) return "tar.gz";
	const dot = lower.lastIndexOf(".");
	return dot > 0 ? lower.slice(dot + 1) : "";
}

/** How a refusal names a format the bytes did not identify: by its extension, or as unknown. */
function unknownLabel(name: string): string {
	const ext = extensionOf(name);
	return ext ? `A .${ext} file` : "A file of an unknown format";
}
// #endregion

// #region Text formats
/** glTF: a JSON document with an `asset` object naming its `version`. */
function isGltf(text: string): boolean {
	const t = text.trimStart();
	return t.startsWith("{") && /"asset"\s*:\s*\{/.test(t) && /"version"\s*:\s*"2\.\d"/.test(t);
}

/** Wavefront OBJ: every meaningful line is an OBJ statement, and there is at least one vertex. */
function isObj(text: string): boolean {
	const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
	if (lines.length === 0) return false;
	const sample = lines.slice(0, 400);
	const statement = /^(v|vt|vn|vp|f|l|p|o|g|s|mtllib|usemtl|cstype|deg|curv|surf|parm|end)\b/;
	return sample.some((l) => /^v\s/.test(l)) && sample.every((l) => statement.test(l));
}

/** ASCII STL: `solid`, then facets. */
function isAsciiStl(text: string): boolean {
	return /^solid\b/i.test(text.trimStart()) && /facet\s+normal/i.test(text);
}
// #endregion

// #region The classifier
/**
 * What `bytes` are, as a product file: a whitelisted format, or the seller's reason it is not. `name` is
 * used only to name a refusal and to tell formats that share a container (an `.ai` from a PDF, a
 * `.usdz` from a ZIP); the bytes always decide the family, so a program renamed `.zip` is a program.
 */
export function classifySaleOriginal(bytes: Uint8Array, name: string): SaleOriginalVerdict {
	if (bytes.length === 0) return no("This file is empty.");
	const ext = extensionOf(name);
	const sniffed = refineSniff(sniffBytes(bytes.subarray(0, 4096)), bytes);

	// Formats the shared sniffer names.
	if (sniffed) {
		switch (sniffed.family) {
			case "executable":
				return no(
					"A program can't be sold as a product file. Put it in a ZIP with its source, or leave it out.",
				);
			case "markup":
				return sniffed.ext === "svg" ? ok("svg", "image") : notSold("An HTML or XML page");
			default:
				break;
		}
		if (sniffed.macros) {
			return no(
				"This document contains macros, which a product file can't carry. Save it without them.",
			);
		}
		switch (sniffed.mime) {
			case "image/jpeg":
				return ok("jpeg", "image");
			case "image/png":
				return ok("png", "image");
			case "image/webp":
				return ok("webp", "image");
			case "image/avif":
				return ok("avif", "image");
			case "image/heic":
				return ok("heic", "image");
			case "image/gif":
				return notSold("A GIF");
			case "video/webm":
				return ok("webm", "video");
			case "video/x-matroska":
				return ok("mkv", "video");
			case "video/quicktime":
				return ok("mov", "video");
			case "video/mp4": {
				const brand = String.fromCharCode(...bytes.subarray(8, 12));
				return brand === "M4A " || brand === "M4B " ? ok("m4a", "audio") : ok("mp4", "video");
			}
			case "application/pdf":
				if (contains(bytes, "/Encrypt")) {
					return no(
						"This PDF is encrypted, so it can't be checked or stamped. Save it without a password.",
					);
				}
				return ext === "ai" ? ok("ai", "image") : ok("pdf", "document");
			case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
				return ok("docx", "document");
			case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
				return ok("xlsx", "document");
			case "application/vnd.openxmlformats-officedocument.presentationml.presentation":
				return ok("pptx", "document");
			case "application/msword":
			case "application/vnd.ms-excel":
			case "application/vnd.ms-powerpoint":
			case "application/x-ole-storage":
				return notSold("An older Office file (.doc, .xls, .ppt)");
			case "application/vnd.openxmlformats-package":
				return notSold("This Office package");
			case "application/zip": {
				const names = zipEntryNames(bytes) ?? [];
				if (names[0] === "mimetype" && contains(bytes, "application/epub+zip", 0, 200)) {
					return ok("epub", "document", "zip");
				}
				if (names.some((n) => n === "3D/3dmodel.model")) return ok("3mf", "3d", "zip");
				if (ext === "usdz" && names.length > 0 && /\.usd[ac]?$/i.test(names[0])) {
					return ok("usdz", "3d", "zip");
				}
				return ok("zip", "archive", "zip");
			}
			default:
				break;
		}
	}

	// Formats the shared sniffer leaves unnamed, by their own magic.
	if (ascii(bytes, 0, "II*\0") || ascii(bytes, 0, "MM\0*")) return ok("tiff", "image");
	if (ascii(bytes, 0, "8BPS")) return ok("psd", "image");
	if (bytes[0] === 0xc5 && bytes[1] === 0xd0 && bytes[2] === 0xd3 && bytes[3] === 0xc6) {
		return ok("eps", "image");
	}
	if (ascii(bytes, 0, "%!PS-Adobe")) {
		const line = new TextDecoder().decode(bytes.subarray(0, 64)).split(/\r?\n/)[0];
		if (/EPSF/.test(line)) return ok("eps", "image");
		if (ext === "ai") return ok("ai", "image");
		return notSold("A PostScript file");
	}
	if (ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "WAVE")) return ok("wav", "audio");
	if (ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "AVI ")) return notSold("An AVI video");
	if (ascii(bytes, 0, "fLaC")) return ok("flac", "audio");
	if (ascii(bytes, 0, "FORM") && (ascii(bytes, 8, "AIFF") || ascii(bytes, 8, "AIFC"))) {
		return ok("aiff", "audio");
	}
	if (ascii(bytes, 0, "OggS")) return ok("ogg", "audio");
	if (
		ascii(bytes, 0, "ID3") ||
		(bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && (bytes[1] & 0x06) !== 0)
	) {
		return ok("mp3", "audio");
	}
	if (ascii(bytes, 0, "glTF")) return ok("glb", "3d");
	if (ascii(bytes, 0, "Kaydara FBX Binary")) return ok("fbx", "3d");
	if (ascii(bytes, 0, "BLENDER")) return ok("blend", "3d");
	if (ascii(bytes, 0, "OTTO")) return ok("otf", "font");
	if (
		(bytes[0] === 0 && bytes[1] === 1 && bytes[2] === 0 && bytes[3] === 0) ||
		ascii(bytes, 0, "true")
	) {
		return ok("ttf", "font");
	}
	if (ascii(bytes, 0, "wOF2")) return ok("woff2", "font");
	if (ascii(bytes, 0, "wOFF")) return notSold("A WOFF font (the older one)");
	if (ascii(bytes, 257, "ustar")) return ok("tar", "archive", "tar");
	if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
		// The inspector gunzips it and refuses one that is not a TAR inside.
		return ok("tar.gz", "archive", "tgz");
	}
	if (ascii(bytes, 0, "Rar!")) return notSold("A RAR archive");
	if (ascii(bytes, 0, "7z\xbc\xaf\x27\x1c")) return notSold("A 7-Zip archive");
	if (bytes.length >= 84 && ext === "stl") {
		const triangles = u32le(bytes, 80);
		if (84 + triangles * 50 === bytes.length) return ok("stl", "3d");
	}

	// Text formats, read as text.
	const text = textHead(bytes);
	if (text !== null) {
		if (text.startsWith("ISO-10303-21;")) return ok("step", "3d");
		if (text.startsWith("; FBX ")) return ok("fbx", "3d");
		if (isGltf(text)) return ok("gltf", "3d");
		if (isAsciiStl(text)) return ok("stl", "3d");
		if (isObj(text)) return ok("obj", "3d");
		// Code and text belong in a kit: an archive may hold scripts, a lone script is not a format.
		return no(
			`${
				ext ? `A .${ext} file` : "A text file"
			} can't be sold on its own. Put source and text files in a ZIP or TAR.`,
		);
	}
	return notSold(unknownLabel(name));
}
// #endregion
