import { assert, assertEquals } from "@std/assert";
import { classifySaleOriginal, extensionOf, SALE_ORIGINAL_FORMATS } from "./sale-original.ts";

/*
 * sale-original (MARKETPLACE SC9 phase 2, Decision #658; ASSET §8.3): a product file's format is
 * decided by its bytes against the whitelist, never by its name, and anything else is refused with a
 * sentence naming the format.
 */

// #region Fixtures
const enc = new TextEncoder();

function bytes(...parts: (string | number[] | Uint8Array)[]): Uint8Array {
	const chunks = parts.map((p) =>
		typeof p === "string" ? Uint8Array.from(p, (c) => c.charCodeAt(0)) : Uint8Array.from(p)
	);
	const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
	let at = 0;
	for (const c of chunks) {
		out.set(c, at);
		at += c.length;
	}
	return out;
}

function pad(b: Uint8Array, length: number): Uint8Array {
	const out = new Uint8Array(Math.max(length, b.length));
	out.set(b);
	return out;
}

/** A stored (uncompressed) ZIP of `entries`, with a central directory. */
function zipOf(entries: [string, string][]): Uint8Array {
	const locals: Uint8Array[] = [];
	const centrals: Uint8Array[] = [];
	let offset = 0;
	const le16 = (n: number) => [n & 0xff, (n >>> 8) & 0xff];
	const le32 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
	for (const [name, text] of entries) {
		const n = enc.encode(name);
		const d = enc.encode(text);
		const local = bytes(
			le32(0x04034b50),
			le16(20),
			le16(0),
			le16(0),
			le16(0),
			le16(0),
			le32(0),
			le32(d.length),
			le32(d.length),
			le16(n.length),
			le16(0),
			n,
			d,
		);
		centrals.push(bytes(
			le32(0x02014b50),
			le16(20),
			le16(20),
			le16(0),
			le16(0),
			le16(0),
			le16(0),
			le32(0),
			le32(d.length),
			le32(d.length),
			le16(n.length),
			le16(0),
			le16(0),
			le16(0),
			le16(0),
			le32(0),
			le32(offset),
			n,
		));
		locals.push(local);
		offset += local.length;
	}
	const dir = bytes(...centrals);
	const eocd = bytes(
		le32(0x06054b50),
		le16(0),
		le16(0),
		le16(entries.length),
		le16(entries.length),
		le32(dir.length),
		le32(offset),
		le16(0),
	);
	return bytes(...locals, dir, eocd);
}

function verdict(b: Uint8Array, name: string) {
	return classifySaleOriginal(b, name);
}

function format(b: Uint8Array, name: string): string | null {
	const v = verdict(b, name);
	return v.ok ? v.format : null;
}

function refusal(b: Uint8Array, name: string): string {
	const v = verdict(b, name);
	assert(!v.ok, `${name} should be refused`);
	return v.reason;
}
// #endregion

// #region Admitted
Deno.test("images and vectors are admitted by their bytes", () => {
	assertEquals(format(bytes([0x89], "PNG\r\n\x1a\n", new Array(20).fill(0)), "a.png"), "png");
	assertEquals(format(bytes([0xff, 0xd8, 0xff, 0xe0], new Array(20).fill(0)), "a.jpg"), "jpeg");
	assertEquals(
		format(bytes("RIFF", [0, 0, 0, 0], "WEBPVP8 ", new Array(20).fill(0)), "a.webp"),
		"webp",
	);
	assertEquals(format(bytes("II*\0", new Array(20).fill(0)), "a.tif"), "tiff");
	assertEquals(format(bytes("MM\0*", new Array(20).fill(0)), "a.tiff"), "tiff");
	assertEquals(format(bytes("8BPS", new Array(20).fill(0)), "a.psd"), "psd");
	assertEquals(format(bytes("%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 1 1\n"), "a.eps"), "eps");
	assertEquals(format(bytes([0xc5, 0xd0, 0xd3, 0xc6], new Array(20).fill(0)), "a.eps"), "eps");
	assertEquals(format(bytes("%PDF-1.7\n%Illustrator\n"), "logo.ai"), "ai");
	assertEquals(format(bytes('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), "a.svg"), "svg");
});

Deno.test("documents: PDF, EPUB and the three OOXML formats", () => {
	assertEquals(format(bytes("%PDF-1.7\n1 0 obj << >> endobj\n"), "a.pdf"), "pdf");
	const word = zipOf([["[Content_Types].xml", "<Types/>"], ["word/document.xml", "<w/>"]]);
	const excel = zipOf([["[Content_Types].xml", "<Types/>"], ["xl/workbook.xml", "<x/>"]]);
	const slides = zipOf([["[Content_Types].xml", "<Types/>"], ["ppt/presentation.xml", "<p/>"]]);
	assertEquals(format(word, "a.docx"), "docx");
	assertEquals(format(excel, "a.xlsx"), "xlsx");
	assertEquals(format(slides, "a.pptx"), "pptx");
	const epub = zipOf([["mimetype", "application/epub+zip"], ["META-INF/container.xml", "<c/>"]]);
	assertEquals(verdict(epub, "book.epub"), {
		ok: true,
		format: "epub",
		category: "document",
		archive: "zip",
	});
});

Deno.test("audio and video", () => {
	assertEquals(
		format(bytes("RIFF", [0, 0, 0, 0], "WAVEfmt ", new Array(20).fill(0)), "a.wav"),
		"wav",
	);
	assertEquals(format(bytes("fLaC", new Array(20).fill(0)), "a.flac"), "flac");
	assertEquals(
		format(bytes("FORM", [0, 0, 0, 0], "AIFF", new Array(20).fill(0)), "a.aiff"),
		"aiff",
	);
	assertEquals(format(bytes("ID3", [3, 0, 0], new Array(20).fill(0)), "a.mp3"), "mp3");
	assertEquals(format(bytes([0xff, 0xfb, 0x90, 0x64], new Array(20).fill(0)), "a.mp3"), "mp3");
	assertEquals(format(bytes("OggS", new Array(20).fill(0)), "a.ogg"), "ogg");
	assertEquals(format(bytes([0, 0, 0, 0x20], "ftypM4A ", new Array(20).fill(0)), "a.m4a"), "m4a");
	assertEquals(format(bytes([0, 0, 0, 0x20], "ftypisom", new Array(20).fill(0)), "a.mp4"), "mp4");
	assertEquals(format(bytes([0, 0, 0, 0x20], "ftypqt  ", new Array(20).fill(0)), "a.mov"), "mov");
	assertEquals(
		format(
			bytes([0x1a, 0x45, 0xdf, 0xa3], "\x9f\x42\x82\x84webm", new Array(20).fill(0)),
			"a.webm",
		),
		"webm",
	);
});

Deno.test("3D and CAD, binary and text", () => {
	assertEquals(format(bytes("glTF", [2, 0, 0, 0], new Array(20).fill(0)), "a.glb"), "glb");
	assertEquals(format(enc.encode('{"asset":{"version":"2.0"},"scenes":[]}'), "a.gltf"), "gltf");
	assertEquals(
		format(enc.encode("# cube\no Cube\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n"), "a.obj"),
		"obj",
	);
	assertEquals(format(bytes("Kaydara FBX Binary  \0", new Array(20).fill(0)), "a.fbx"), "fbx");
	assertEquals(format(enc.encode("; FBX 7.4.0 project file\n"), "a.fbx"), "fbx");
	const stl = pad(bytes(new Array(80).fill(0x20), [1, 0, 0, 0]), 134);
	assertEquals(format(stl, "part.stl"), "stl");
	assertEquals(
		format(enc.encode("solid part\n facet normal 0 0 1\n endfacet\nendsolid\n"), "part.stl"),
		"stl",
	);
	assertEquals(format(bytes("BLENDER-v300", new Array(20).fill(0)), "a.blend"), "blend");
	assertEquals(format(enc.encode("ISO-10303-21;\nHEADER;\n"), "a.step"), "step");
	assertEquals(format(zipOf([["3D/3dmodel.model", "<model/>"]]), "a.3mf"), "3mf");
	assertEquals(format(zipOf([["scene.usdc", "PXR-USDC"]]), "a.usdz"), "usdz");
});

Deno.test("fonts and archives", () => {
	assertEquals(format(bytes("OTTO", new Array(20).fill(0)), "a.otf"), "otf");
	assertEquals(format(bytes([0, 1, 0, 0], new Array(20).fill(0)), "a.ttf"), "ttf");
	assertEquals(format(bytes("wOF2", new Array(20).fill(0)), "a.woff2"), "woff2");
	assertEquals(verdict(zipOf([["kit/index.ts", "export {};"]]), "kit.zip"), {
		ok: true,
		format: "zip",
		category: "archive",
		archive: "zip",
	});
	const tar = pad(new Uint8Array(512), 1024);
	tar.set(enc.encode("ustar"), 257);
	assertEquals(verdict(tar, "kit.tar"), {
		ok: true,
		format: "tar",
		category: "archive",
		archive: "tar",
	});
	assertEquals(verdict(bytes([0x1f, 0x8b, 8, 0], new Array(20).fill(0)), "kit.tar.gz"), {
		ok: true,
		format: "tar.gz",
		category: "archive",
		archive: "tgz",
	});
});

Deno.test("the whitelist lists §8.3's forty formats, each once", () => {
	const all = Object.values(SALE_ORIGINAL_FORMATS).flat();
	assertEquals(new Set(all).size, all.length, "no format is listed twice");
	assertEquals(all.length, 40);
});
// #endregion

// #region Refused
Deno.test("a program is refused whatever its name says", () => {
	assert(refusal(bytes("MZ", new Array(60).fill(0)), "kit.zip").includes("A program"));
	assert(refusal(bytes([0x7f], "ELF", new Array(60).fill(0)), "tool").includes("A program"));
});

Deno.test("formats outside the list are named in the refusal", () => {
	assert(refusal(bytes("GIF89a", new Array(20).fill(0)), "a.gif").startsWith("A GIF"));
	assert(refusal(bytes("Rar!", [0x1a, 7, 0], new Array(20).fill(0)), "a.rar").startsWith("A RAR"));
	assert(refusal(bytes("wOFF", new Array(20).fill(0)), "a.woff").startsWith("A WOFF"));
	assert(
		refusal(bytes("RIFF", [0, 0, 0, 0], "AVI LIST", new Array(20).fill(0)), "a.avi").startsWith(
			"An AVI",
		),
	);
	assert(refusal(enc.encode("<!doctype html><html></html>"), "page.html").startsWith("An HTML"));
	assert(refusal(bytes("%!PS-Adobe-3.0\n"), "a.ps").startsWith("A PostScript"));
	assert(
		refusal(
			bytes([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], new Array(600).fill(0)),
			"a.doc",
		).length > 0,
	);
	assert(
		refusal(bytes([9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 0xfe]), "blob.xyz").startsWith("A .xyz file"),
	);
});

Deno.test("a lone script or text file belongs in a kit", () => {
	const reason = refusal(enc.encode("export const x = 1;\n"), "index.ts");
	assert(reason.startsWith("A .ts file can't be sold on its own"), reason);
	assert(reason.includes("ZIP or TAR"));
});

Deno.test("an encrypted PDF and a macro-enabled document are refused, saying why", () => {
	assert(
		refusal(bytes("%PDF-1.7\ntrailer << /Encrypt 5 0 R >>\n"), "locked.pdf").includes("encrypted"),
	);
	const docm = zipOf([
		["[Content_Types].xml", "<Types/>"],
		["word/document.xml", "<w/>"],
		["word/vbaProject.bin", "x"],
	]);
	assert(refusal(docm, "a.docm").includes("macros"));
	assertEquals(refusal(new Uint8Array(0), "empty.png"), "This file is empty.");
});

Deno.test("the name never decides the family", () => {
	// A PNG named .zip is a PNG; a ZIP named .png is a ZIP.
	assertEquals(format(bytes([0x89], "PNG\r\n\x1a\n", new Array(20).fill(0)), "kit.zip"), "png");
	assertEquals(format(zipOf([["a.txt", "a"]]), "photo.png"), "zip");
	assertEquals(extensionOf("Kit.TAR.GZ"), "tar.gz");
});
// #endregion
