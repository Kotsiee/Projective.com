import { assert, assertEquals } from "@std/assert";
import {
	type ArchiveSource,
	inspectArchive,
	inspectArchiveSource,
	zipEntryNamesOf,
} from "./sale-original-archive.ts";

/*
 * sale-original-archive (MARKETPLACE SC9 phase 2, Decision #658; ASSET §8.3's archive rules): every
 * member is sniffed, nested archives are opened, and an archive is refused for a password, a path that
 * escapes, a link, a device, a program, too deep a nesting or too great an expansion.
 */

// #region Builders
const enc = new TextEncoder();
const le16 = (n: number) => [n & 0xff, (n >>> 8) & 0xff];
const le32 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];

function join(...parts: (number[] | Uint8Array)[]): Uint8Array {
	const chunks = parts.map((p) => Uint8Array.from(p));
	const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
	let at = 0;
	for (const c of chunks) {
		out.set(c, at);
		at += c.length;
	}
	return out;
}

async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
	const stream = new Blob([data as unknown as ArrayBuffer]).stream()
		.pipeThrough(
			new CompressionStream("deflate-raw") as unknown as TransformStream<Uint8Array, Uint8Array>,
		);
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function gzip(data: Uint8Array): Promise<Uint8Array> {
	const stream = new Blob([data as unknown as ArrayBuffer]).stream()
		.pipeThrough(
			new CompressionStream("gzip") as unknown as TransformStream<Uint8Array, Uint8Array>,
		);
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

interface ZipEntry {
	name: string;
	data?: Uint8Array | string;
	method?: number;
	flags?: number;
	/** Unix mode, written with host 3 (Unix). */
	mode?: number;
	/** What the directory claims the member unpacks to. */
	declared?: number;
}

async function zipOf(entries: ZipEntry[]): Promise<Uint8Array> {
	const locals: Uint8Array[] = [];
	const centrals: Uint8Array[] = [];
	let offset = 0;
	for (const e of entries) {
		const name = enc.encode(e.name);
		const raw = typeof e.data === "string" ? enc.encode(e.data) : e.data ?? new Uint8Array(0);
		const method = e.method ?? 0;
		const body = method === 8 ? await deflateRaw(raw) : raw;
		const size = e.declared ?? raw.length;
		const local = join(
			le32(0x04034b50),
			le16(20),
			le16(e.flags ?? 0),
			le16(method),
			le16(0),
			le16(0),
			le32(0),
			le32(body.length),
			le32(size),
			le16(name.length),
			le16(0),
			name,
			body,
		);
		const host = e.mode === undefined ? 0 : 3;
		centrals.push(join(
			le32(0x02014b50),
			[20, host],
			le16(20),
			le16(e.flags ?? 0),
			le16(method),
			le16(0),
			le16(0),
			le32(0),
			le32(body.length),
			le32(size),
			le16(name.length),
			le16(0),
			le16(0),
			le16(0),
			le16(0),
			le32(e.mode === undefined ? 0 : (e.mode << 16) >>> 0),
			le32(offset),
			name,
		));
		locals.push(local);
		offset += local.length;
	}
	const dir = join(...centrals);
	return join(
		...locals,
		dir,
		join(
			le32(0x06054b50),
			le16(0),
			le16(0),
			le16(entries.length),
			le16(entries.length),
			le32(dir.length),
			le32(offset),
			le16(0),
		),
	);
}

interface TarEntry {
	name: string;
	data?: Uint8Array | string;
	type?: string;
}

function tarHeader(name: string, size: number, type: string): Uint8Array {
	const h = new Uint8Array(512);
	h.set(enc.encode(name.slice(0, 100)), 0);
	h.set(enc.encode("0000644\0"), 100);
	h.set(enc.encode("0000000\0"), 108);
	h.set(enc.encode("0000000\0"), 116);
	h.set(enc.encode(`${size.toString(8).padStart(11, "0")}\0`), 124);
	h.set(enc.encode("00000000000\0"), 136);
	h.fill(0x20, 148, 156);
	h[156] = type.charCodeAt(0);
	h.set(enc.encode("ustar\0"), 257);
	h.set(enc.encode("00"), 263);
	let sum = 0;
	for (const b of h) sum += b;
	h.set(enc.encode(`${sum.toString(8).padStart(6, "0")}\0 `), 148);
	return h;
}

function tarOf(entries: TarEntry[]): Uint8Array {
	const parts: Uint8Array[] = [];
	for (const e of entries) {
		const data = typeof e.data === "string" ? enc.encode(e.data) : e.data ?? new Uint8Array(0);
		parts.push(tarHeader(e.name, data.length, e.type ?? "0"));
		parts.push(data);
		const pad = (512 - (data.length % 512)) % 512;
		if (pad) parts.push(new Uint8Array(pad));
	}
	parts.push(new Uint8Array(1024));
	return join(...parts);
}

function pax(path: string): string {
	const body = ` path=${path}\n`;
	let length = body.length + 2;
	while (`${length}${body}`.length !== length) length = `${length}${body}`.length;
	return `${length}${body}`;
}

const EXE = join(enc.encode("MZ"), new Uint8Array(126));
// #endregion

// #region ZIP
Deno.test("a ZIP of source files, stored and deflated, is admitted", async () => {
	const zip = await zipOf([
		{ name: "kit/" },
		{ name: "kit/index.ts", data: "export const tokens = {};\n" },
		{ name: "kit/build.sh", data: "#!/bin/sh\necho ok\n", method: 8 },
	]);
	assertEquals(await inspectArchive(zip, "zip"), { ok: true, members: 2, unpacked: 44 });
});

Deno.test("a ZIP is refused for a password, an escaping path, a link, a device or a program", async () => {
	const cases: [ZipEntry, string][] = [
		[{ name: "secret.txt", data: "x", flags: 1 }, "password-protected"],
		[{ name: "../evil.sh", data: "x" }, "climbs out"],
		[{ name: "kit/../../evil.sh", data: "x" }, "climbs out"],
		[{ name: "/etc/passwd", data: "x" }, "absolute path"],
		[{ name: "C:\\Windows\\evil.dll", data: "x" }, "absolute path"],
		[{ name: "link", data: "/etc/passwd", mode: 0o120777 }, "is a link"],
		[{ name: "dev", data: "", mode: 0o020644 }, "device"],
		[{ name: "tool.exe", data: EXE }, "is a program"],
		[{ name: "data.bin", data: "x", method: 12 }, "compressed in a way"],
	];
	for (const [entry, expected] of cases) {
		const verdict = await inspectArchive(await zipOf([entry]), "zip");
		assert(
			!verdict.ok && verdict.reason.includes(expected),
			`${entry.name}: ${JSON.stringify(verdict)}`,
		);
	}
});

Deno.test("nesting is opened to three deep and refused past it", async () => {
	const level3 = await zipOf([{ name: "inner.ts", data: "export {};" }]);
	const level2 = await zipOf([{ name: "c.zip", data: level3 }]);
	const level1 = await zipOf([{ name: "b.zip", data: level2 }]);
	const ok = await inspectArchive(level1, "zip");
	assert(ok.ok, JSON.stringify(ok));
	const level0 = await zipOf([{ name: "a.zip", data: level1 }]);
	const deep = await inspectArchive(level0, "zip");
	assert(!deep.ok && deep.reason.includes("nested more than 3"), JSON.stringify(deep));
	const hidden = await zipOf([{
		name: "b.zip",
		data: await zipOf([{ name: "x.exe", data: EXE }]),
	}]);
	const inner = await inspectArchive(hidden, "zip");
	assert(!inner.ok && inner.reason.includes("x.exe is a program"), JSON.stringify(inner));
});

Deno.test("an archive that unpacks past 100 times its size is refused as a bomb", async () => {
	const bomb = await zipOf([{
		name: "zeros.bin",
		data: new Uint8Array(1000),
		method: 8,
		declared: 50_000_000,
	}]);
	const verdict = await inspectArchive(bomb, "zip");
	assert(!verdict.ok && verdict.reason.includes("100 times"), JSON.stringify(verdict));
});

Deno.test("a damaged ZIP or one in ZIP64 is refused, never guessed at", async () => {
	const zip = await zipOf([{ name: "a.ts", data: "x" }]);
	const cut = zip.subarray(0, zip.length - 10);
	const damaged = await inspectArchive(cut, "zip");
	assert(!damaged.ok && damaged.reason.includes("no readable directory"), JSON.stringify(damaged));
	const zip64 = zip.slice();
	zip64.set([0xff, 0xff, 0xff, 0xff], zip64.length - 6);
	const big = await inspectArchive(zip64, "zip");
	assert(!big.ok && big.reason.includes("ZIP64"), JSON.stringify(big));
});
// #endregion

// #region TAR
Deno.test("a TAR and a TAR.GZ of a kit are admitted, nested ZIP included", async () => {
	const tar = tarOf([
		{ name: "kit/", type: "5" },
		{ name: "kit/index.ts", data: "export {};\n" },
		{ name: "kit/assets.zip", data: await zipOf([{ name: "icon.svg", data: "<svg/>" }]) },
	]);
	const plain = await inspectArchive(tar, "tar");
	assert(plain.ok && plain.members === 3, JSON.stringify(plain));
	const gz = await inspectArchive(await gzip(tar), "tgz");
	assert(gz.ok && gz.members === 3, JSON.stringify(gz));
});

Deno.test("a TAR is refused for links, devices, FIFOs and escaping paths, pax names included", async () => {
	const cases: [TarEntry[], string][] = [
		[[{ name: "link", type: "2" }], "is a link"],
		[[{ name: "hard", type: "1" }], "is a link"],
		[[{ name: "tty", type: "3" }], "device"],
		[[{ name: "pipe", type: "6" }], "device"],
		[[{ name: "../../.bashrc", data: "x" }], "climbs out"],
		[
			[{ name: "PaxHeader", type: "x", data: pax("../escape.sh") }, { name: "ok.sh", data: "x" }],
			"climbs out",
		],
		[
			[{ name: "././@LongLink", type: "L", data: "/abs/long/path\0" }, {
				name: "short",
				data: "x",
			}],
			"absolute path",
		],
		[[{ name: "bin/tool", data: EXE }], "is a program"],
	];
	for (const [entries, expected] of cases) {
		const verdict = await inspectArchive(tarOf(entries), "tar");
		assert(
			!verdict.ok && verdict.reason.includes(expected),
			`${entries.at(-1)!.name}: ${JSON.stringify(verdict)}`,
		);
	}
});

Deno.test("a .gz that is not a TAR inside is refused", async () => {
	const verdict = await inspectArchive(await gzip(enc.encode("just some text, not a tar")), "tgz");
	assert(!verdict.ok && verdict.reason.includes("isn't a TAR archive"), JSON.stringify(verdict));
	const corrupt = await inspectArchive(Uint8Array.from([0x1f, 0x8b, 8, 0, 1, 2, 3, 4]), "tgz");
	assert(!corrupt.ok, JSON.stringify(corrupt));
});
// #endregion

// #region A stored archive, by ranges and one stream (Decision #659)
/** `bytes` as a stored object: ranged reads and one stream, counted. */
function stored(bytes: Uint8Array) {
	const calls = { streams: 0, ranges: 0 };
	const source: ArchiveSource = {
		size: bytes.length,
		range: (start, end) => {
			calls.ranges++;
			return Promise.resolve(bytes.slice(start, end));
		},
		stream: () => {
			calls.streams++;
			// Small chunks, so a member's header and data arrive split as they do from storage.
			let at = 0;
			return new ReadableStream<Uint8Array>({
				pull(c) {
					if (at >= bytes.length) return c.close();
					c.enqueue(bytes.slice(at, at + 97));
					at += 97;
				},
			});
		},
	};
	return { source, calls };
}

Deno.test("a stored ZIP is judged by its directory's range and one pass, as it is from memory", async () => {
	const inner = await zipOf([{ name: "inner.txt", data: "hi" }]);
	const cases = [
		await zipOf([
			{ name: "src/a.ts", data: "export const a = 1;\n".repeat(200), method: 8 },
			{ name: "nested.zip", data: inner },
			{ name: "docs/", data: "" },
		]),
		await zipOf([{ name: "a.txt", data: "a" }, {
			name: "tool.exe",
			data: join([0x4d, 0x5a], new Array(80).fill(0)),
		}]),
		await zipOf([{ name: "../escape.txt", data: "x" }]),
	];
	for (const bytes of cases) {
		const { source, calls } = stored(bytes);
		assertEquals(await inspectArchiveSource(source, "zip"), await inspectArchive(bytes, "zip"));
		assert(calls.streams <= 1, "the file is streamed at most once");
		assert(calls.ranges <= 2, "the directory costs two ranged reads");
	}
	assertEquals(await zipEntryNamesOf(stored(cases[0]).source), ["src/a.ts", "nested.zip", "docs/"]);
	assertEquals(await zipEntryNamesOf(stored(enc.encode("not a zip")).source), null);
});

Deno.test("ZIP members that overlap are refused as a bomb", async () => {
	const bytes = await zipOf([{ name: "a.txt", data: "aaaa" }, { name: "b.txt", data: "bbbb" }]);
	// Point the second directory entry at the first member's header.
	const second = bytes.findIndex((_, i) =>
		i >
			bytes.findIndex((_, j) => bytes[j] === 0x50 && bytes[j + 1] === 0x4b && bytes[j + 2] === 1) &&
		bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 1 && bytes[i + 3] === 2
	);
	bytes.set([0, 0, 0, 0], second + 42);
	const verdict = await inspectArchive(bytes, "zip");
	assert(!verdict.ok && verdict.reason.includes("overlap"), JSON.stringify(verdict));
});

Deno.test("a stored TAR.GZ is read as one stream", async () => {
	const tgz = await gzip(
		tarOf([{ name: "kit/readme.md", data: "# Kit" }, { name: "kit/a.ts", data: "x" }]),
	);
	const { source, calls } = stored(tgz);
	assertEquals(await inspectArchiveSource(source, "tgz"), { ok: true, members: 2, unpacked: 6 });
	assertEquals(calls, { streams: 1, ranges: 0 });
});
// #endregion
