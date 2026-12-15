import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { createHash } from "node:crypto";
import {
	crc32Update,
	GZIP_BLOCK,
	packageJson,
	packageLength,
	packageStream,
	safeFileName,
	storedGzip,
	storedGzipLength,
	tarLength,
	ustarHeader,
} from "./registry-package.ts";
import { test } from "@projective/testing";

/*
 * registry-package (MARKETPLACE SC9 phase 6, Decision #656): the per-buyer npm archive is a real
 * gzipped ustar that any gunzip and tar read, and it is byte-for-byte the same however its files'
 * bytes arrive, so a buyer's lockfile integrity holds on every reinstall.
 */

// #region Helpers
async function bytesOf(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
	return await bytesOf(
		new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream("gzip")),
	);
}

/** A tar's regular files: their full path and bytes. */
function untar(tar: Uint8Array): { path: string; body: Uint8Array; header: Uint8Array }[] {
	const out: { path: string; body: Uint8Array; header: Uint8Array }[] = [];
	const text = (b: Uint8Array) => new TextDecoder().decode(b).replace(/\0.*$/s, "");
	let at = 0;
	while (at + 512 <= tar.length) {
		const header = tar.subarray(at, at + 512);
		if (header.every((b) => b === 0)) break;
		const name = text(header.subarray(0, 100));
		const prefix = text(header.subarray(345, 500));
		const size = parseInt(text(header.subarray(124, 136)), 8);
		const body = tar.subarray(at + 512, at + 512 + size);
		out.push({ path: prefix ? `${prefix}/${name}` : name, body, header });
		at += 512 + Math.ceil(size / 512) * 512;
	}
	return out;
}

/** A stream of `bytes` cut into chunks of `size`. */
function chunked(bytes: Uint8Array, size: number): ReadableStream<Uint8Array> {
	let at = 0;
	return new ReadableStream({
		pull(controller) {
			if (at >= bytes.length) return controller.close();
			controller.enqueue(bytes.slice(at, at + size));
			at += size;
		},
	});
}

function pattern(length: number, seed: number): Uint8Array {
	const out = new Uint8Array(length);
	let x = seed;
	for (let i = 0; i < length; i++) {
		x = (x * 1103515245 + 12345) >>> 0;
		out[i] = x >>> 24;
	}
	return out;
}

const encoder = new TextEncoder();
// #endregion

// #region Names
test("a version file's name keeps its extension and loses separators, controls and reserved characters", () => {
	const taken = new Set<string>();
	assertEquals(safeFileName("tokens.ts", taken), "tokens.ts");
	assertEquals(safeFileName("../etc/passwd", taken), ".._etc_passwd");
	assertEquals(safeFileName("a\u0000b:c?.md", taken), "a_b_c_.md");
	assertEquals(safeFileName("..", taken), "file");
	assertEquals(safeFileName("   ", taken), "file-2");
});

test("two files with one name (in any case) both keep a place", () => {
	const taken = new Set<string>();
	assertEquals(safeFileName("README.md", taken), "README.md");
	assertEquals(safeFileName("readme.md", taken), "readme-2.md");
	assertEquals(safeFileName("README.md", taken), "README-3.md");
});

test("a long name is cut to 100 UTF-8 bytes, never inside a character, its extension kept", () => {
	const name = safeFileName(`${"é".repeat(80)}.tsx`, new Set());
	assert(encoder.encode(name).byteLength <= 100);
	assert(name.endsWith(".tsx"));
	assert(!name.includes("�"));
});
// #endregion

// #region Headers
test("a ustar header carries the size, npm's fixed time, mode 0644 and a valid checksum", () => {
	const header = ustarHeader("package/package.json", 1234);
	assertEquals(header.length, 512);
	const field = (from: number, to: number) =>
		new TextDecoder().decode(header.subarray(from, to)).replace(/\0.*$/s, "").trim();
	assertEquals(field(0, 100), "package/package.json");
	assertEquals(parseInt(field(124, 136), 8), 1234);
	assertEquals(parseInt(field(136, 148), 8), 499_162_500);
	assertEquals(field(100, 108), "0000644");
	assertEquals(field(257, 263), "ustar");
	const stored = parseInt(field(148, 156), 8);
	const copy = header.slice();
	copy.fill(0x20, 148, 156);
	assertEquals(copy.reduce((n, b) => n + b, 0), stored);
});

test("a path over 100 bytes moves its directory into the prefix; one that cannot fit throws", () => {
	const long = `package/files/${"a".repeat(90)}.ts`;
	const header = ustarHeader(long, 1);
	const text = (b: Uint8Array) => new TextDecoder().decode(b).replace(/\0.*$/s, "");
	assertEquals(text(header.subarray(345, 500)), "package/files");
	assertEquals(text(header.subarray(0, 100)), `${"a".repeat(90)}.ts`);
	assertThrows(() => ustarHeader(`package/files/${"b".repeat(101)}`, 1), RangeError);
	assertThrows(() => ustarHeader("package/x", -1), RangeError);
});
// #endregion

// #region Gzip
test("stored gzip: any gunzip reads it, and its length is known in advance", async () => {
	for (const n of [0, 1, GZIP_BLOCK - 1, GZIP_BLOCK, GZIP_BLOCK + 1, 3 * GZIP_BLOCK + 17]) {
		const input = pattern(n, n + 1);
		const out = await bytesOf(chunked(input, 4096).pipeThrough(storedGzip()));
		assertEquals(out.length, storedGzipLength(n), `length for ${n}`);
		assertEquals(await gunzip(out), input, `round trip for ${n}`);
	}
});

test("stored gzip: the same bytes in any chunking give the same output", async () => {
	const input = pattern(200_000, 7);
	const a = await bytesOf(chunked(input, 1).pipeThrough(storedGzip()));
	const b = await bytesOf(chunked(input, 65_536).pipeThrough(storedGzip()));
	const c = await bytesOf(chunked(input, 9_999).pipeThrough(storedGzip()));
	assertEquals(a, b);
	assertEquals(b, c);
});

test("crc32 matches the reference value", () => {
	const crc = ~crc32Update(0xffffffff, encoder.encode("123456789")) >>> 0;
	assertEquals(crc, 0xcbf43926);
});
// #endregion

// #region The archive
const MANIFEST = packageJson("@projective-kits/prd-23456789ab", "1.0.0");
const LICENCE = encoder.encode('{\n  "statement": {}\n}\n');
const FILE_A = encoder.encode("export const tokens = { space: 4 };\n");
const FILE_B = pattern(70_000, 3);

function entries(chunk: number) {
	return [
		{ path: "package/package.json", size: MANIFEST.length, body: MANIFEST },
		{ path: "package/LICENCE.projective.json", size: LICENCE.length, body: LICENCE },
		{
			path: "package/files/tokens.ts",
			size: FILE_A.length,
			body: () => Promise.resolve(chunked(FILE_A, chunk)),
		},
		{
			path: "package/files/bundle.zip",
			size: FILE_B.length,
			body: () => Promise.resolve(chunked(FILE_B, chunk)),
		},
	];
}

test("the archive is npm's layout: package.json, the licence and every file under package/", async () => {
	const bytes = await bytesOf(packageStream(entries(1000)));
	assertEquals(bytes.length, packageLength(entries(1000)));
	const tar = await gunzip(bytes);
	assertEquals(
		tar.length,
		tarLength([MANIFEST.length, LICENCE.length, FILE_A.length, FILE_B.length]),
	);
	const files = untar(tar);
	assertEquals(files.map((f) => f.path), [
		"package/package.json",
		"package/LICENCE.projective.json",
		"package/files/tokens.ts",
		"package/files/bundle.zip",
	]);
	assertEquals(files[2].body, FILE_A);
	assertEquals(files[3].body, FILE_B);
	const pkg = JSON.parse(new TextDecoder().decode(files[0].body));
	assertEquals(pkg.name, "@projective-kits/prd-23456789ab");
	assertEquals(pkg.version, "1.0.0");
	assertEquals(pkg.private, true);
	assertEquals(pkg.exports["./*"], "./files/*");
});

test("the archive is the same bytes however the files arrive, and its digest is pinned", async () => {
	const a = await bytesOf(packageStream(entries(1)));
	const b = await bytesOf(packageStream(entries(65_536)));
	assertEquals(a, b);
	// Changing this digest changes every buyer's package: their lockfiles then fail integrity. Bump
	// registry.ts's PACKAGE_FORMAT with any change that moves it, and say so in the decision log.
	assertEquals(
		createHash("sha512").update(a).digest("base64"),
		"VTTbwR6PyQUD4MndiAG/GcgQBfBXMvQK+nt5ZKSanFu2fzksh3Ob4u5x5H8TypnzqkzFav3q4zv8haARnDagdA==",
	);
});

test("a file that ends short of its size, or runs past it, errors the stream", async () => {
	const short = [{
		path: "package/files/x.ts",
		size: FILE_A.length + 1,
		body: () => Promise.resolve(chunked(FILE_A, 8)),
	}];
	await assertRejects(() => bytesOf(packageStream(short)));
	const long = [{
		path: "package/files/x.ts",
		size: FILE_A.length - 1,
		body: () => Promise.resolve(chunked(FILE_A, 8)),
	}];
	await assertRejects(() => bytesOf(packageStream(long)));
});
// #endregion
