/**
 * files.sniff — what a file ACTUALLY is, read from its first bytes.
 *
 * The MIME type a browser reports at upload is a guess from the file's name — rename `payload.exe`
 * to `photo.jpg` and it arrives as `image/jpeg`. The quarantine step therefore never trusts it: it
 * reads the magic number at the head of the stored object and decides from that. A declared type
 * that disagrees with the bytes is a refusal, not a correction, because a file that lies about what
 * it is has no business being served to anyone.
 *
 * Pure and dependency-free (a byte array in, a verdict out), so the browser can pre-check a file
 * before spending an upload on it and the server makes the final call with the same code.
 */

// #region Types

/**
 * The families the platform processes. `document` is a PDF or an Office file (OOXML or legacy OLE2),
 * `archive` a ZIP that is not an Office file (T&S SN2, SEC V3).
 */
export type SniffedFamily = "image" | "video" | "executable" | "markup" | "document" | "archive";

/** A recognised format. */
export interface Sniffed {
	/** The canonical MIME type for the format. */
	mime: string;
	family: SniffedFamily;
	/** The canonical extension, without a dot. */
	ext: string;
}

/** How many leading bytes {@link sniffBytes} needs to recognise every format below. */
export const SNIFF_BYTES = 64;

// #endregion

// #region Sniffer

/**
 * Recognise a file from its leading bytes; `null` when the format is not one the platform knows.
 *
 * `executable` is recognised so it can be REFUSED by name (a Windows PE, an ELF, a Mach-O binary)
 * rather than merely falling through as "unknown". `markup` is recognised because a browser executes
 * script from an HTML or SVG document served from our origin: the `/files` hub admits it only as inert
 * text or through its sanitiser (`upload-acceptance.ts`), and every other pipeline refuses it.
 */
export function sniffBytes(head: Uint8Array): Sniffed | null {
	const b = head;
	const at = (i: number) => (i < b.length ? b[i] : -1);
	const ascii = (start: number, text: string) => {
		for (let i = 0; i < text.length; i++) if (at(start + i) !== text.charCodeAt(i)) return false;
		return true;
	};

	// #region Images
	if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) {
		return { mime: "image/jpeg", family: "image", ext: "jpg" };
	}
	if (
		at(0) === 0x89 && ascii(1, "PNG") && at(4) === 0x0d && at(5) === 0x0a && at(6) === 0x1a &&
		at(7) === 0x0a
	) {
		return { mime: "image/png", family: "image", ext: "png" };
	}
	if (ascii(0, "GIF87a") || ascii(0, "GIF89a")) {
		return { mime: "image/gif", family: "image", ext: "gif" };
	}
	if (ascii(0, "RIFF") && ascii(8, "WEBP")) {
		return { mime: "image/webp", family: "image", ext: "webp" };
	}
	// #endregion

	// #region ISO-BMFF (`ftyp`): AVIF / HEIC stills, MP4 / QuickTime video
	if (ascii(4, "ftyp")) {
		const brand = String.fromCharCode(at(8), at(9), at(10), at(11));
		if (brand === "avif" || brand === "avis") {
			return { mime: "image/avif", family: "image", ext: "avif" };
		}
		if (["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"].includes(brand)) {
			return { mime: "image/heic", family: "image", ext: "heic" };
		}
		if (brand === "qt  ") return { mime: "video/quicktime", family: "video", ext: "mov" };
		return { mime: "video/mp4", family: "video", ext: "mp4" };
	}
	// #endregion

	// #region Matroska / WebM (EBML)
	if (at(0) === 0x1a && at(1) === 0x45 && at(2) === 0xdf && at(3) === 0xa3) {
		// The DocType sits a few bytes into the EBML header; "webm" anywhere in the head is enough to
		// tell the two apart, and anything else in this family is Matroska.
		const text = String.fromCharCode(...b.slice(0, Math.min(b.length, SNIFF_BYTES)));
		return text.includes("webm")
			? { mime: "video/webm", family: "video", ext: "webm" }
			: { mime: "video/x-matroska", family: "video", ext: "mkv" };
	}
	// #endregion

	// #region Documents and archives (V3): what the leading magic says; {@link refineSniff} reads further
	if (ascii(0, "%PDF-")) return { mime: "application/pdf", family: "document", ext: "pdf" };
	if (
		at(0) === 0x50 && at(1) === 0x4b &&
		((at(2) === 3 && at(3) === 4) || (at(2) === 5 && at(3) === 6) || (at(2) === 7 && at(3) === 8))
	) {
		return { mime: "application/zip", family: "archive", ext: "zip" };
	}
	if (
		at(0) === 0xd0 && at(1) === 0xcf && at(2) === 0x11 && at(3) === 0xe0 && at(4) === 0xa1 &&
		at(5) === 0xb1 &&
		at(6) === 0x1a && at(7) === 0xe1
	) {
		return { mime: OLE2_MIME, family: "document", ext: "ole" };
	}
	// #endregion

	// #region Refusable by name
	if (at(0) === 0x4d && at(1) === 0x5a) return { mime: "application/x-msdownload", family: "executable", ext: "exe" };
	if (at(0) === 0x7f && ascii(1, "ELF")) return { mime: "application/x-elf", family: "executable", ext: "elf" };
	if (
		(at(0) === 0xfe && at(1) === 0xed && at(2) === 0xfa && (at(3) === 0xce || at(3) === 0xcf)) ||
		(at(0) === 0xcf && at(1) === 0xfa && at(2) === 0xed && at(3) === 0xfe) ||
		(at(0) === 0xca && at(1) === 0xfe && at(2) === 0xba && at(3) === 0xbe)
	) {
		return { mime: "application/x-mach-binary", family: "executable", ext: "macho" };
	}
	const lead = leadingText(b).toLowerCase();
	if (lead.startsWith("<svg") || (lead.startsWith("<?xml") && lead.includes("<svg"))) {
		return { mime: "image/svg+xml", family: "markup", ext: "svg" };
	}
	if (lead.startsWith("<!doctype html") || lead.startsWith("<html") || lead.startsWith("<script")) {
		return { mime: "text/html", family: "markup", ext: "html" };
	}
	// Any other XML document: XSLT or XHTML runs script when a browser renders it.
	if (lead.startsWith("<?xml")) return { mime: "application/xml", family: "markup", ext: "xml" };
	// #endregion

	return null;
}

/** The head as text with a UTF-8 BOM and leading whitespace skipped — for the markup checks only. */
function leadingText(b: Uint8Array): string {
	let i = 0;
	if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) i = 3;
	while (i < b.length && (b[i] === 0x20 || b[i] === 0x09 || b[i] === 0x0a || b[i] === 0x0d)) i++;
	return String.fromCharCode(...b.slice(i, Math.min(b.length, i + 48)));
}

// #endregion

// #region Containers: what a ZIP or an OLE2 file really holds (V3, AV-5)

/** An OLE2 compound file whose kind the directory did not tell (`refineSniff` names the rest). */
export const OLE2_MIME = "application/x-ole-storage";

/** A refined verdict: the format, and whether the file carries a VBA project (macros, AV-5). */
export interface RefinedSniff extends Sniffed {
	/** An OOXML `vbaProject.bin` part, or an OLE2 `_VBA_PROJECT` / `Macros` storage. */
	macros: boolean;
}

const OOXML: Record<"word" | "xl" | "ppt", { plain: [string, string]; macro: [string, string] }> = {
	word: {
		plain: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"],
		macro: ["application/vnd.ms-word.document.macroEnabled.12", "docm"],
	},
	xl: {
		plain: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx"],
		macro: ["application/vnd.ms-excel.sheet.macroEnabled.12", "xlsm"],
	},
	ppt: {
		plain: ["application/vnd.openxmlformats-officedocument.presentationml.presentation", "pptx"],
		macro: ["application/vnd.ms-powerpoint.presentation.macroEnabled.12", "pptm"],
	},
};

/** The most ZIP entries the refinement reads: enough for any Office file, bounded for a hostile one. */
const MAX_ZIP_ENTRIES = 4096;

/**
 * The entry names of a ZIP, read from its central directory (the end-of-central-directory record in
 * the last 64 KiB), or `null` when there is no well-formed directory. Bounded and allocation-free
 * beyond the names, so a hostile archive costs a scan of its tail and nothing more.
 */
export function zipEntryNames(bytes: Uint8Array): string[] | null {
	const u16 = (i: number) => bytes[i] | (bytes[i + 1] << 8);
	const u32 = (i: number) =>
		(bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24)) >>> 0;
	const floor = Math.max(0, bytes.length - 22 - 0xffff);
	let eocd = -1;
	for (let i = bytes.length - 22; i >= floor; i--) {
		if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 5 && bytes[i + 3] === 6) {
			eocd = i;
			break;
		}
	}
	if (eocd === -1) return null;
	const count = Math.min(u16(eocd + 10), MAX_ZIP_ENTRIES);
	let at = u32(eocd + 16);
	const names: string[] = [];
	const decoder = new TextDecoder();
	for (let n = 0; n < count; n++) {
		if (at + 46 > bytes.length || u32(at) !== 0x02014b50) return names.length > 0 ? names : null;
		const nameLength = u16(at + 28);
		const extra = u16(at + 30);
		const comment = u16(at + 32);
		if (at + 46 + nameLength > bytes.length) break;
		names.push(decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength)));
		at += 46 + nameLength + extra + comment;
	}
	return names;
}

/**
 * Whether any entry of a ZIP's central directory is encrypted (general-purpose flag bit 0), read with
 * the same bounds as {@link zipEntryNames}. `false` when there is no well-formed directory.
 */
function zipHasEncryptedEntry(bytes: Uint8Array): boolean {
	const u16 = (i: number) => bytes[i] | (bytes[i + 1] << 8);
	const u32 = (i: number) =>
		(bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24)) >>> 0;
	const floor = Math.max(0, bytes.length - 22 - 0xffff);
	let eocd = -1;
	for (let i = bytes.length - 22; i >= floor; i--) {
		if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 5 && bytes[i + 3] === 6) {
			eocd = i;
			break;
		}
	}
	if (eocd === -1) return false;
	const count = Math.min(u16(eocd + 10), MAX_ZIP_ENTRIES);
	let at = u32(eocd + 16);
	for (let n = 0; n < count; n++) {
		if (at + 46 > bytes.length || u32(at) !== 0x02014b50) return false;
		if ((u16(at + 8) & 1) === 1) return true;
		at += 46 + u16(at + 28) + u16(at + 30) + u16(at + 32);
	}
	return false;
}

/** Whether the ASCII `needle` occurs in `bytes`. */
function hasAscii(bytes: Uint8Array, needle: string): boolean {
	outer: for (let i = 0; i + needle.length <= bytes.length; i++) {
		for (let j = 0; j < needle.length; j++) {
			if (bytes[i + j] !== needle.charCodeAt(j)) continue outer;
		}
		return true;
	}
	return false;
}

/**
 * Whether the file says it is password-protected (Decision #662), from the whole file: a ZIP with an
 * encrypted entry, an Office file saved with a password (an OLE2 `EncryptedPackage` stream), or a PDF
 * with an `/Encrypt` dictionary. The safety node's `encrypted` flag covers the rest (RAR, 7-Zip and
 * others); this check keeps the mark when a development build skips the node. `sniffed` is the
 * leading-bytes verdict ({@link sniffBytes}), before {@link refineSniff} names an OLE2 file's kind.
 */
export function isPasswordProtected(sniffed: Sniffed | null, bytes: Uint8Array): boolean {
	if (!sniffed) return false;
	if (sniffed.mime === "application/zip") return zipHasEncryptedEntry(bytes);
	if (sniffed.mime === OLE2_MIME) return hasUtf16(bytes, "EncryptedPackage");
	if (sniffed.mime === "application/pdf") return hasAscii(bytes, "/Encrypt");
	return false;
}

/** Whether `needle` occurs in `bytes` as UTF-16LE (how an OLE2 directory stores entry names). */
function hasUtf16(bytes: Uint8Array, needle: string, limit = bytes.length): boolean {
	const n = needle.length * 2;
	outer: for (let i = 0; i + n <= limit; i++) {
		for (let j = 0; j < needle.length; j++) {
			if (bytes[i + j * 2] !== needle.charCodeAt(j) || bytes[i + j * 2 + 1] !== 0) continue outer;
		}
		return true;
	}
	return false;
}

/** The CLSID of an OLE2 file's root entry (its first directory entry), as 16 bytes, or `null`. */
function ole2RootClsid(bytes: Uint8Array): Uint8Array | null {
	if (bytes.length < 512) return null;
	const shift = bytes[0x1e] | (bytes[0x1f] << 8);
	if (shift !== 9 && shift !== 12) return null;
	const sector = (bytes[0x30] | (bytes[0x31] << 8) | (bytes[0x32] << 16) | (bytes[0x33] << 24)) >>>
		0;
	const offset = (sector + 1) * (1 << shift);
	if (offset + 0x60 > bytes.length) return null;
	return bytes.subarray(offset + 0x50, offset + 0x60);
}

/** The Windows Installer CLSIDs (`.msi`, `.msp`, `.mst`): {000C108x-0000-0000-C000-000000000046}. */
function isInstallerClsid(clsid: Uint8Array): boolean {
	const tail = [0x00, 0x00, 0x00, 0x00, 0xc0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46];
	return (clsid[0] === 0x84 || clsid[0] === 0x86 || clsid[0] === 0x82) && clsid[1] === 0x10 &&
		clsid[2] === 0x0c && clsid[3] === 0x00 && tail.every((b, i) => clsid[4 + i] === b);
}

/**
 * A ZIP refined by its entry names: an OOXML document (with or without a VBA project), another Open
 * Packaging file, or a plain ZIP. `names` is the central directory's, however the caller read it: the
 * whole file here, or the directory's own byte range for a file too large to hold (MARKETPLACE SC9
 * phase 2).
 */
export function refineZipEntries(sniffed: Sniffed, names: readonly string[] | null): RefinedSniff {
	if (!names || !names.includes("[Content_Types].xml")) return { ...sniffed, macros: false };
	const macros = names.some((n) => /(^|\/)vbaProject\.bin$/i.test(n));
	const part = (["word", "xl", "ppt"] as const).find((p) =>
		names.some((n) => n.startsWith(`${p}/`))
	);
	if (!part) {
		return {
			mime: "application/vnd.openxmlformats-package",
			family: "document",
			ext: "zip",
			macros,
		};
	}
	const [mime, ext] = macros ? OOXML[part].macro : OOXML[part].plain;
	return { mime, family: "document", ext, macros };
}

/**
 * The format from the WHOLE file, where the leading bytes cannot tell (T&S SN2, SEC V3): a ZIP whose
 * central directory names `[Content_Types].xml` is an Office Open XML document (`word/`, `xl/` or
 * `ppt/` decides which, and a `vbaProject.bin` part makes it macro-enabled); an OLE2 file is a legacy
 * Word, Excel or PowerPoint file by its stream names, or a Windows Installer package by its root CLSID,
 * which is refused as a program. Everything else passes through with `macros: false`.
 *
 * The leading magic always decides the family, so a polyglot is judged by what its first bytes are:
 * a PDF with a ZIP appended is a PDF.
 */
export function refineSniff(sniffed: Sniffed | null, bytes: Uint8Array): RefinedSniff | null {
	if (!sniffed) return null;
	if (sniffed.mime === "application/zip") return refineZipEntries(sniffed, zipEntryNames(bytes));
	if (sniffed.mime === OLE2_MIME) {
		const clsid = ole2RootClsid(bytes);
		if (clsid && isInstallerClsid(clsid)) {
			return { mime: "application/x-msi", family: "executable", ext: "msi", macros: false };
		}
		const macros = hasUtf16(bytes, "_VBA_PROJECT") || hasUtf16(bytes, "Macros");
		if (hasUtf16(bytes, "WordDocument")) {
			return { mime: "application/msword", family: "document", ext: "doc", macros };
		}
		if (hasUtf16(bytes, "Workbook") || hasUtf16(bytes, "Book")) {
			return { mime: "application/vnd.ms-excel", family: "document", ext: "xls", macros };
		}
		if (hasUtf16(bytes, "PowerPoint Document")) {
			return { mime: "application/vnd.ms-powerpoint", family: "document", ext: "ppt", macros };
		}
		return { ...sniffed, macros };
	}
	return { ...sniffed, macros: false };
}

// #endregion

// #region What the media pipeline accepts

/** Still formats the pipeline can decode and re-encode. */
export const PROCESSABLE_IMAGE_MIME: readonly string[] = [
	"image/jpeg",
	"image/png",
	"image/gif",
	"image/webp",
];

/** Video containers the showcase accepts (stored as uploaded — never transcoded). */
export const SHOWCASE_VIDEO_MIME: readonly string[] = ["video/mp4", "video/webm", "video/quicktime"];

/**
 * The refusal sentence for a format the pipeline recognises but will not process, or `null` when it
 * is processable. Written for the person who uploaded it: what went wrong, and what to do instead.
 */
export function unsupportedReason(sniffed: Sniffed | null, allowVideo: boolean): string | null {
	if (!sniffed) return "This file isn't a picture we can read. Upload a JPG, PNG, WebP or GIF.";
	if (sniffed.family === "executable") return "Programs can't be uploaded here.";
	if (sniffed.family === "markup") return "SVG, HTML and XML files can't be used as profile media.";
	if (sniffed.family === "document" || sniffed.family === "archive") {
		return `Documents and archives can't be used as profile media. Choose a picture${
			allowVideo ? " or a video" : ""
		}.`;
	}
	if (sniffed.family === "video") {
		if (!allowVideo) return "This slot takes a still image. Choose a picture instead.";
		return SHOWCASE_VIDEO_MIME.includes(sniffed.mime)
			? null
			: "Only MP4, WebM and MOV videos can be shown in a showcase.";
	}
	if (sniffed.mime === "image/heic" || sniffed.mime === "image/avif") {
		return "HEIC and AVIF photos can't be processed yet — export it as JPG or PNG and upload that.";
	}
	return PROCESSABLE_IMAGE_MIME.includes(sniffed.mime)
		? null
		: "This picture format isn't supported. Upload a JPG, PNG, WebP or GIF.";
}

// #endregion
