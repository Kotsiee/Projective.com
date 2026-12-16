/**
 * registry-package — the per-buyer npm package a source-code purchase installs as (MARKETPLACE SC9
 * phase 6, Decision #656; architecture/asset-delivery.md §9.3).
 *
 * A package is a gzipped ustar archive whose paths start `package/`, the layout `npm pack` writes:
 * `package/package.json`, `package/LICENCE.projective.json` (the buyer's signed statement) and
 * `package/files/<name>` for each file of the frozen version, in the version's order.
 *
 * **Byte-for-byte deterministic.** A lockfile records the archive's sha512, so the same purchase must
 * produce the same bytes on every install, from any server, for its whole life. So nothing here reads a
 * clock or a locale: every entry carries npm's fixed mtime ({@link PACKAGE_MTIME}), mode 0644 and no
 * owner, and the gzip layer writes STORED deflate blocks (no compression) in fixed
 * {@link GZIP_BLOCK}-byte blocks, so neither a zlib version nor how storage happens to chunk a read
 * can change a byte. `registry-package.test.ts` pins one archive's digest; a change that moves it
 * breaks every buyer's lockfile and must not land quietly. The cost is size: an archive is its tar
 * plus 5 bytes in every 64 KiB, and a code kit is usually small (or ships its own zip).
 *
 * Pure apart from the bodies it is handed: the service streams each file from `originals`.
 *
 * @module
 */

// #region Constants
/** npm's own fixed entry time (1985-10-26T08:15:00Z), so `npm pack` and this agree on the idea. */
export const PACKAGE_MTIME = 499_162_500;
/** The largest stored deflate block. */
export const GZIP_BLOCK = 65_535;
/** The largest size an 11-digit octal ustar field holds. */
const USTAR_MAX_SIZE = 0o77777777777;
/** What a file name may not carry into the archive: path separators, controls, reserved characters. */
// oxlint-disable-next-line no-control-regex
const UNSAFE_NAME = /[\u0000-\u001f\u007f/\\:*?"<>|]/g;
// #endregion

// #region One entry
/** One file of the archive. `body` is its bytes, or an opener for a stream of exactly `size` bytes. */
export interface PackageEntry {
	/** The archive path: `package/…`, at most 255 UTF-8 bytes. */
	path: string;
	size: number;
	body: Uint8Array | (() => Promise<ReadableStream<Uint8Array>>);
}

const encoder = new TextEncoder();

function utf8Length(text: string): number {
	return encoder.encode(text).byteLength;
}

/** `text` cut to at most `max` UTF-8 bytes, never inside a character. */
function cutBytes(text: string, max: number): string {
	let out = "";
	let used = 0;
	for (const ch of text) {
		const n = utf8Length(ch);
		if (used + n > max) break;
		out += ch;
		used += n;
	}
	return out;
}

/**
 * The name a version file takes inside `package/files/`: no separator, control or reserved character,
 * never `.` or `..`, at most 100 UTF-8 bytes with its extension kept, and unique within the archive
 * (case-insensitively, for the filesystems that fold case) by `-2`, `-3`, … before the extension.
 */
export function safeFileName(name: string, taken: Set<string>): string {
	let clean = name.normalize("NFC").replace(UNSAFE_NAME, "_").trim();
	if (clean === "" || clean === "." || clean === "..") clean = "file";
	const dot = clean.lastIndexOf(".");
	const ext = dot > 0 && clean.length - dot <= 16 ? clean.slice(dot) : "";
	const base = ext ? clean.slice(0, dot) : clean;
	for (let n = 1;; n++) {
		const suffix = n === 1 ? "" : `-${n}`;
		const candidate = cutBytes(base, 100 - utf8Length(ext) - utf8Length(suffix)) + suffix + ext;
		if (!taken.has(candidate.toLowerCase())) {
			taken.add(candidate.toLowerCase());
			return candidate;
		}
	}
}

/** Split an archive path into ustar's `prefix` (≤ 155 bytes) and `name` (≤ 100 bytes). */
function splitPath(path: string): { prefix: string; name: string } {
	if (utf8Length(path) <= 100) return { prefix: "", name: path };
	const cut = path.lastIndexOf("/");
	const prefix = path.slice(0, cut);
	const name = path.slice(cut + 1);
	if (cut < 0 || utf8Length(prefix) > 155 || utf8Length(name) > 100) {
		throw new RangeError(`archive path too long for ustar: ${path}`);
	}
	return { prefix, name };
}

function writeField(header: Uint8Array, offset: number, length: number, text: string): void {
	const bytes = encoder.encode(text);
	if (bytes.byteLength > length) throw new RangeError(`ustar field overflow: ${text}`);
	header.set(bytes, offset);
}

function octal(value: number, digits: number): string {
	return value.toString(8).padStart(digits, "0");
}

/** The 512-byte ustar header of a regular file. */
export function ustarHeader(path: string, size: number, mtime: number = PACKAGE_MTIME): Uint8Array {
	if (!Number.isInteger(size) || size < 0 || size > USTAR_MAX_SIZE) {
		throw new RangeError(`ustar cannot hold a file of ${size} bytes`);
	}
	const header = new Uint8Array(512);
	const { prefix, name } = splitPath(path);
	writeField(header, 0, 100, name);
	writeField(header, 100, 8, `${octal(0o644, 7)}\0`);
	writeField(header, 108, 8, `${octal(0, 7)}\0`);
	writeField(header, 116, 8, `${octal(0, 7)}\0`);
	writeField(header, 124, 12, `${octal(size, 11)}\0`);
	writeField(header, 136, 12, `${octal(mtime, 11)}\0`);
	header.fill(0x20, 148, 156); // the checksum counts itself as spaces
	header[156] = 0x30; // '0': a regular file
	writeField(header, 257, 6, "ustar\0");
	writeField(header, 263, 2, "00");
	writeField(header, 345, 155, prefix);
	let sum = 0;
	for (const b of header) sum += b;
	writeField(header, 148, 8, `${octal(sum, 6)}\0 `);
	return header;
}

/** The bytes of a tar of these entry sizes: each header, each body padded to 512, two empty blocks. */
export function tarLength(sizes: readonly number[]): number {
	return sizes.reduce((n, size) => n + 512 + Math.ceil(size / 512) * 512, 0) + 1024;
}
// #endregion

// #region Stored gzip
const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		table[n] = c >>> 0;
	}
	return table;
})();

/** Fold `bytes` into a running CRC-32 (start from `0xffffffff`, finish with `~crc >>> 0`). */
export function crc32Update(crc: number, bytes: Uint8Array): number {
	let c = crc;
	for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
	return c >>> 0;
}

/** gzip's header: deflate, no flags, mtime 0, no extra flags, OS unknown. */
const GZIP_HEADER = new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0, 0, 0, 0, 0x00, 0xff]);

function storedBlock(data: Uint8Array, final: boolean): Uint8Array {
	const out = new Uint8Array(5 + data.length);
	const len = data.length;
	out[0] = final ? 1 : 0;
	out[1] = len & 0xff;
	out[2] = (len >>> 8) & 0xff;
	out[3] = ~len & 0xff;
	out[4] = (~len >>> 8) & 0xff;
	out.set(data, 5);
	return out;
}

function u32le(value: number): Uint8Array {
	return new Uint8Array([
		value & 0xff,
		(value >>> 8) & 0xff,
		(value >>> 16) & 0xff,
		(value >>> 24) & 0xff,
	]);
}

/** The bytes a stored gzip of `n` bytes takes: header, a 5-byte head per block, the final block, trailer. */
export function storedGzipLength(n: number): number {
	return GZIP_HEADER.length + n + 5 * Math.ceil(n / GZIP_BLOCK) + 5 + 8;
}

/**
 * Gzip without compressing: every {@link GZIP_BLOCK} bytes become one stored deflate block whatever
 * size the chunks arrive in, then an empty final block and the CRC-32 / size trailer. Any gunzip reads
 * it; the same input gives the same bytes on every run.
 */
export function storedGzip(): TransformStream<Uint8Array, Uint8Array> {
	let crc = 0xffffffff;
	let size = 0;
	const pending = new Uint8Array(GZIP_BLOCK);
	let fill = 0;
	return new TransformStream<Uint8Array, Uint8Array>({
		start(controller) {
			controller.enqueue(GZIP_HEADER.slice());
		},
		transform(chunk, controller) {
			crc = crc32Update(crc, chunk);
			size = (size + chunk.length) >>> 0;
			let offset = 0;
			while (offset < chunk.length) {
				const n = Math.min(GZIP_BLOCK - fill, chunk.length - offset);
				pending.set(chunk.subarray(offset, offset + n), fill);
				fill += n;
				offset += n;
				if (fill === GZIP_BLOCK) {
					controller.enqueue(storedBlock(pending, false));
					fill = 0;
				}
			}
		},
		flush(controller) {
			if (fill > 0) controller.enqueue(storedBlock(pending.subarray(0, fill), false));
			controller.enqueue(storedBlock(new Uint8Array(0), true));
			const trailer = new Uint8Array(8);
			trailer.set(u32le(~crc >>> 0), 0);
			trailer.set(u32le(size), 4);
			controller.enqueue(trailer);
		},
	});
}
// #endregion

// #region The archive
/**
 * The archive of `entries`, as a stream: tar, then stored gzip. A body that ends short of its `size`,
 * or runs past it, errors the stream (the client then holds a truncated download its integrity check
 * refuses), never a quietly different archive.
 */
export function packageStream(entries: readonly PackageEntry[]): ReadableStream<Uint8Array> {
	async function* tar(): AsyncGenerator<Uint8Array> {
		for (const entry of entries) {
			yield ustarHeader(entry.path, entry.size);
			let seen = 0;
			if (entry.body instanceof Uint8Array) {
				seen = entry.body.byteLength;
				yield entry.body;
			} else {
				for await (const chunk of await entry.body()) {
					seen += chunk.byteLength;
					if (seen > entry.size) {
						throw new Error(`${entry.path}: more bytes than its ${entry.size}`);
					}
					yield chunk;
				}
			}
			if (seen !== entry.size) throw new Error(`${entry.path}: ${seen} bytes of ${entry.size}`);
			const pad = (512 - (entry.size % 512)) % 512;
			if (pad) yield new Uint8Array(pad);
		}
		yield new Uint8Array(1024);
	}
	const source = tar();
	return new ReadableStream<Uint8Array>({
		async pull(controller) {
			try {
				const next = await source.next();
				if (next.done) controller.close();
				else controller.enqueue(next.value);
			} catch (error) {
				controller.error(error);
			}
		},
		async cancel() {
			await source.return(undefined);
		},
	}).pipeThrough(storedGzip());
}

/** The archive's exact length, from its entries' sizes alone (the `content-length` it is sent with). */
export function packageLength(entries: readonly Pick<PackageEntry, "size">[]): number {
	return storedGzipLength(tarLength(entries.map((e) => e.size)));
}

/**
 * `package/package.json`. Built from what never changes for a purchase: the package name and its
 * version. `private` keeps it off any public registry a buyer might publish from by mistake; `exports`
 * makes every file importable by its name (`@projective-kits/prd-…/tokens.ts`).
 */
export function packageJson(name: string, version: string): Uint8Array {
	const manifest = {
		name,
		version,
		description: "A code kit licensed through Projective. Its licence is LICENCE.projective.json.",
		license: "SEE LICENSE IN LICENCE.projective.json",
		private: true,
		files: ["files/", "LICENCE.projective.json"],
		exports: {
			"./package.json": "./package.json",
			"./LICENCE.projective.json": "./LICENCE.projective.json",
			"./*": "./files/*",
		},
	};
	return encoder.encode(`${JSON.stringify(manifest, null, 2)}\n`);
}

/** `package/LICENCE.projective.json`: the signed statement, as stable text. */
export function licenceFile(envelope: Record<string, unknown>): Uint8Array {
	return encoder.encode(`${JSON.stringify(envelope, null, 2)}\n`);
}
// #endregion
