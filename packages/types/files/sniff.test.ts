import { assert, assertEquals } from "@std/assert";
import {
	isPasswordProtected,
	OLE2_MIME,
	refineSniff,
	sniffBytes,
	unsupportedReason,
	zipEntryNames,
} from "./sniff.ts";

function bytes(...parts: Array<number[] | string>): Uint8Array {
	const out: number[] = [];
	for (const p of parts) {
		if (typeof p === "string") for (const ch of p) out.push(ch.charCodeAt(0));
		else out.push(...p);
	}
	while (out.length < 32) out.push(0);
	return new Uint8Array(out);
}

Deno.test("sniffBytes: recognises the four processable stills", () => {
	assertEquals(sniffBytes(bytes([0xff, 0xd8, 0xff, 0xe0]))?.mime, "image/jpeg");
	assertEquals(sniffBytes(bytes([0x89], "PNG", [0x0d, 0x0a, 0x1a, 0x0a]))?.mime, "image/png");
	assertEquals(sniffBytes(bytes("GIF89a"))?.mime, "image/gif");
	assertEquals(sniffBytes(bytes("RIFF", [1, 2, 3, 4], "WEBP"))?.mime, "image/webp");
});

Deno.test("sniffBytes: ISO-BMFF brands tell AVIF/HEIC stills from MP4/MOV video", () => {
	assertEquals(sniffBytes(bytes([0, 0, 0, 24], "ftypavif"))?.mime, "image/avif");
	assertEquals(sniffBytes(bytes([0, 0, 0, 24], "ftypheic"))?.mime, "image/heic");
	assertEquals(sniffBytes(bytes([0, 0, 0, 24], "ftypisom"))?.mime, "video/mp4");
	assertEquals(sniffBytes(bytes([0, 0, 0, 20], "ftypqt  "))?.mime, "video/quicktime");
});

Deno.test("sniffBytes: EBML is WebM when the doctype says so, Matroska otherwise", () => {
	assertEquals(sniffBytes(bytes([0x1a, 0x45, 0xdf, 0xa3], "....webm"))?.mime, "video/webm");
	assertEquals(sniffBytes(bytes([0x1a, 0x45, 0xdf, 0xa3], "matroska"))?.mime, "video/x-matroska");
});

Deno.test("sniffBytes: executables and markup are recognised so they can be refused by name", () => {
	assertEquals(sniffBytes(bytes("MZ"))?.family, "executable");
	assertEquals(sniffBytes(bytes([0x7f], "ELF"))?.family, "executable");
	assertEquals(sniffBytes(bytes("  <svg xmlns"))?.family, "markup");
	assertEquals(sniffBytes(bytes([0xef, 0xbb, 0xbf], "<!DOCTYPE html>"))?.family, "markup");
	assertEquals(sniffBytes(bytes('<?xml version="1.0"?><feed>'))?.mime, "application/xml");
});

Deno.test("sniffBytes: a renamed file is judged by its bytes — a PNG called .jpg is a PNG", () => {
	assertEquals(sniffBytes(bytes([0x89], "PNG", [0x0d, 0x0a, 0x1a, 0x0a]))?.ext, "png");
	assertEquals(sniffBytes(bytes("just some text")), null);
});

Deno.test("unsupportedReason: processable formats pass; videos only where video is allowed", () => {
	assertEquals(unsupportedReason(sniffBytes(bytes([0xff, 0xd8, 0xff])), false), null);
	const mp4 = sniffBytes(bytes([0, 0, 0, 24], "ftypisom"));
	assertEquals(unsupportedReason(mp4, true), null);
	assert(unsupportedReason(mp4, false)?.includes("still image"));
	assert(unsupportedReason(sniffBytes(bytes([0, 0, 0, 24], "ftypheic")), false)?.includes("HEIC"));
	assert(unsupportedReason(sniffBytes(bytes("MZ")), true)?.includes("Programs"));
	assert(unsupportedReason(null, true)?.includes("JPG"));
});

// #region Documents and archives (T&S SN2, SEC V3)
const enc = new TextEncoder();

/** A stored (uncompressed) ZIP holding `names`, each with a one-byte body, with its central directory. */
function zip(names: string[], prefix: Uint8Array = new Uint8Array()): Uint8Array {
	const le16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];
	const le32 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];
	const local: number[] = [];
	const central: number[] = [];
	for (const name of names) {
		const offset = prefix.length + local.length;
		const n = [...enc.encode(name)];
		local.push(
			...le32(0x04034b50),
			...le16(20),
			...le16(0),
			...le16(0),
			...le16(0),
			...le16(0),
			...le32(0),
			...le32(1),
			...le32(1),
			...le16(n.length),
			...le16(0),
			...n,
			0x41,
		);
		central.push(
			...le32(0x02014b50),
			...le16(20),
			...le16(20),
			...le16(0),
			...le16(0),
			...le16(0),
			...le16(0),
			...le32(0),
			...le32(1),
			...le32(1),
			...le16(n.length),
			...le16(0),
			...le16(0),
			...le16(0),
			...le16(0),
			...le32(0),
			...le32(offset),
			...n,
		);
	}
	const cdOffset = prefix.length + local.length;
	const eocd = [
		...le32(0x06054b50),
		...le16(0),
		...le16(0),
		...le16(names.length),
		...le16(names.length),
		...le32(central.length),
		...le32(cdOffset),
		...le16(0),
	];
	return new Uint8Array([...prefix, ...local, ...central, ...eocd]);
}

/** A 1 KiB OLE2 header + one directory sector naming `streams` (UTF-16LE), root CLSID optional. */
function ole2(streams: string[], clsid?: number[]): Uint8Array {
	const b = new Uint8Array(512 * 3);
	b.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
	b[0x1e] = 9; // 512-byte sectors
	b[0x30] = 1; // the directory is sector 1, at byte 1024
	const dir = 1024;
	if (clsid) b.set(clsid, dir + 0x50);
	streams.forEach((s, i) => {
		for (let j = 0; j < s.length; j++) b[dir + 128 * (i + 1) + j * 2] = s.charCodeAt(j);
	});
	return b;
}

Deno.test("sniffBytes: PDF, ZIP and OLE2 are recognised from their leading bytes", () => {
	assertEquals(sniffBytes(bytes("%PDF-1.7"))?.mime, "application/pdf");
	assertEquals(sniffBytes(bytes("%PDF-1.7"))?.family, "document");
	assertEquals(sniffBytes(bytes("PK", [3, 4]))?.family, "archive");
	assertEquals(sniffBytes(bytes("PK", [5, 6]))?.mime, "application/zip");
	assertEquals(
		sniffBytes(bytes([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))?.mime,
		OLE2_MIME,
	);
});

Deno.test("refineSniff: an Office Open XML ZIP is its document kind, macro-enabled with a vbaProject.bin", () => {
	const docx = zip(["[Content_Types].xml", "_rels/.rels", "word/document.xml"]);
	assertEquals(zipEntryNames(docx), ["[Content_Types].xml", "_rels/.rels", "word/document.xml"]);
	const refined = refineSniff(sniffBytes(docx.subarray(0, 64)), docx);
	assertEquals([refined?.ext, refined?.family, refined?.macros], ["docx", "document", false]);

	const xlsm = zip(["[Content_Types].xml", "xl/workbook.xml", "xl/vbaProject.bin"]);
	const macro = refineSniff(sniffBytes(xlsm.subarray(0, 64)), xlsm);
	assertEquals([macro?.ext, macro?.mime, macro?.macros], [
		"xlsm",
		"application/vnd.ms-excel.sheet.macroEnabled.12",
		true,
	]);

	const plain = zip(["readme.txt", "src/main.ts"]);
	assertEquals(refineSniff(sniffBytes(plain.subarray(0, 64)), plain)?.family, "archive");
});

Deno.test("refineSniff: OLE2 is a legacy Office kind by its streams; a Windows Installer is a program", () => {
	const doc = ole2(["WordDocument", "Macros"]);
	const refined = refineSniff(sniffBytes(doc.subarray(0, 64)), doc);
	assertEquals([refined?.ext, refined?.macros], ["doc", true]);
	const xls = ole2(["Workbook"]);
	assertEquals(refineSniff(sniffBytes(xls.subarray(0, 64)), xls)?.ext, "xls");
	const msi = ole2(["SummaryInformation"], [
		0x84,
		0x10,
		0x0c,
		0,
		0,
		0,
		0,
		0,
		0xc0,
		0,
		0,
		0,
		0,
		0,
		0,
		0x46,
	]);
	assertEquals(refineSniff(sniffBytes(msi.subarray(0, 64)), msi)?.family, "executable");
});

Deno.test("refineSniff: a PDF with a ZIP appended is judged by its first bytes — a PDF", () => {
	const polyglot = zip(
		["[Content_Types].xml", "word/document.xml"],
		enc.encode("%PDF-1.4\n%%EOF\n"),
	);
	assert(zipEntryNames(polyglot)?.includes("word/document.xml"), "a ZIP reader opens it too");
	const refined = refineSniff(sniffBytes(polyglot.subarray(0, 64)), polyglot);
	assertEquals([refined?.mime, refined?.family], ["application/pdf", "document"]);
});

Deno.test("unsupportedReason: documents and archives are not profile media", () => {
	assert(
		unsupportedReason(sniffBytes(bytes("%PDF-1.7")), false)?.includes("Documents and archives"),
	);
	assert(unsupportedReason(sniffBytes(bytes("PK", [3, 4])), true)?.includes("or a video"));
});
// #endregion

// #region isPasswordProtected (Decision #662)
Deno.test("isPasswordProtected: a ZIP with an encrypted entry, a password-saved Office file, an encrypted PDF", () => {
	const plain = zip(["a.txt", "b.txt"]);
	const lockedZip = plain.slice();
	// Mark the second central-directory entry encrypted (general-purpose flag bit 0).
	let seen = 0;
	for (let i = 0; i + 4 <= lockedZip.length; i++) {
		if (
			lockedZip[i] === 0x50 && lockedZip[i + 1] === 0x4b && lockedZip[i + 2] === 1 &&
			lockedZip[i + 3] === 2 && ++seen === 2
		) {
			lockedZip[i + 8] |= 1;
		}
	}
	const first = (b: Uint8Array) => sniffBytes(b.subarray(0, 64));
	assertEquals(isPasswordProtected(first(plain), plain), false);
	assertEquals(isPasswordProtected(first(lockedZip), lockedZip), true);
	const saved = ole2(["EncryptedPackage", "EncryptionInfo"]);
	assertEquals(isPasswordProtected(first(saved), saved), true);
	const doc = ole2(["WordDocument"]);
	assertEquals(isPasswordProtected(first(doc), doc), false);
	const pdf = enc.encode("%PDF-1.7\n1 0 obj\n<<>>\nendobj\ntrailer\n<< /Encrypt 2 0 R >>\n%%EOF\n");
	assertEquals(isPasswordProtected(first(pdf), pdf), true);
	const openPdf = enc.encode("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n");
	assertEquals(isPasswordProtected(first(openPdf), openPdf), false);
	assertEquals(isPasswordProtected(null, plain), false);
});
// #endregion
