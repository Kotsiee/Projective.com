import { sniffBytes } from "@projective/types/files";
import type { SaleOriginalArchive } from "@projective/types/catalogue";

/**
 * sale-original-archive — the archive rules for a file sold as a product (MARKETPLACE SC9 phase 2,
 * Decision #658; architecture/asset-delivery.md §8.3).
 *
 * A ZIP, TAR or TAR.GZ is opened before it is admitted, and refused when it holds anything that could
 * not be checked or could harm a buyer who unpacks it:
 *
 * - a password-protected member (it cannot be scanned), or one compressed by a method other than
 *   stored or deflate (it cannot be read here);
 * - a path that is absolute or climbs out with `..`;
 * - a symbolic or hard link, a device, a FIFO or a socket;
 * - a program (a Windows, Linux or macOS executable) among its members. Scripts are expected in a
 *   code kit, so a script is not a refusal;
 * - nesting deeper than {@link ARCHIVE_LIMITS}.maxDepth, more members than `maxMembers`, or an
 *   expansion past `maxRatio` times the archive's size or `maxTotal` bytes in all.
 *
 * Every member's first bytes are sniffed, and a nested archive is opened in turn. A ZIP's central
 * directory is read first, then the file once from start to end in member order; a TAR is read as a
 * stream, through gunzip for a TAR.GZ. So a member's bytes are never all held unless it is itself an
 * archive, and an archive too large to hold is inspected from storage by ranges and one stream
 * ({@link inspectArchiveSource}, Decision #659). The malware scan (`malware-scan.ts`) then reads
 * the archive whole: ClamAV unpacks it within clamd's own limits (EPI §6.4).
 */

// #region Limits
/** The bounds an archive must stay inside. */
export const ARCHIVE_LIMITS = {
	/** Members across the archive and everything nested in it. */
	maxMembers: 20_000,
	/** The archive is depth 1; a ZIP in it is depth 2. */
	maxDepth: 3,
	/** Unpacked bytes, as a multiple of the archive's own size. */
	maxRatio: 100,
	/** Unpacked bytes in all. */
	maxTotal: 4 * 1024 * 1024 * 1024,
	/** The largest nested archive read into memory to be opened. */
	maxNested: 64 * 1024 * 1024,
} as const;

/** The bytes of a member the sniff reads (a TAR's magic sits at byte 257). */
const HEAD = 1024;
// #endregion

// #region Verdicts
/** What the inspection found. */
export type ArchiveVerdict =
	| { ok: true; members: number; unpacked: number }
	| { ok: false; reason: string };

class Refused extends Error {}

function refuse(reason: string): never {
	throw new Refused(reason);
}

/** The running count across an archive and its nested archives. */
interface Budget {
	members: number;
	unpacked: number;
	/** The outermost archive's size: the ratio's denominator. */
	archiveBytes: number;
}

function count(budget: Budget, bytes: number): void {
	budget.members += 1;
	budget.unpacked += Math.max(0, bytes);
	if (budget.members > ARCHIVE_LIMITS.maxMembers) {
		refuse(`This archive holds more than ${ARCHIVE_LIMITS.maxMembers.toLocaleString("en")} files.`);
	}
	if (budget.unpacked > ARCHIVE_LIMITS.maxTotal) {
		refuse("This archive unpacks to more than 4 GB.");
	}
	if (budget.unpacked > ARCHIVE_LIMITS.maxRatio * Math.max(budget.archiveBytes, 1)) {
		refuse(
			`This archive unpacks to more than ${ARCHIVE_LIMITS.maxRatio} times its size, which is how archive bombs work.`,
		);
	}
}
// #endregion

// #region Members
/** The member's name as the seller should read it in a refusal. */
function shown(name: string): string {
	// oxlint-disable-next-line no-control-regex
	const clean = name.replace(/[\u0000-\u001f\u007f]/g, "?");
	return clean.length > 80 ? `…${clean.slice(-79)}` : clean;
}

/** Refuse a member path that is absolute, climbs out of the archive, or carries a NUL. */
export function checkMemberPath(raw: string): void {
	const name = raw.replaceAll("\\", "/");
	if (name.includes("\0")) refuse(`${shown(raw)} has a name no system can unpack safely.`);
	if (name.startsWith("/") || /^[a-zA-Z]:/.test(name)) {
		refuse(`${shown(raw)} has an absolute path. Archive members must sit inside the archive.`);
	}
	if (name.split("/").some((s) => s === "..")) {
		refuse(`${shown(raw)} climbs out of the archive with "..".`);
	}
}

/** Which kind of archive a member's first bytes are, or `null`. */
function nestedKind(head: Uint8Array): SaleOriginalArchive | null {
	const sniffed = sniffBytes(head.subarray(0, 64));
	if (sniffed?.mime === "application/zip") return "zip";
	if (head[0] === 0x1f && head[1] === 0x8b) return "tgz";
	if (head.length >= 262 && String.fromCharCode(...head.subarray(257, 262)) === "ustar") {
		return "tar";
	}
	return null;
}

/** Refuse a member that is a program. */
function checkMemberBytes(name: string, head: Uint8Array): void {
	if (sniffBytes(head.subarray(0, 64))?.family === "executable") {
		refuse(
			`${shown(name)} is a program. A product can't deliver programs, even inside an archive.`,
		);
	}
}
// #endregion

// #region Streams
/** Read exactly what is asked of a byte stream, or fewer bytes only at its end. */
class ByteReader {
	#reader: ReadableStreamDefaultReader<Uint8Array>;
	#buffer = new Uint8Array(0);
	#done = false;
	/** Bytes handed out so far. */
	consumed = 0;

	constructor(stream: ReadableStream<Uint8Array>) {
		this.#reader = stream.getReader();
	}

	async #fill(n: number): Promise<void> {
		while (this.#buffer.length < n && !this.#done) {
			const { value, done } = await this.#reader.read();
			if (done) {
				this.#done = true;
				break;
			}
			const next = new Uint8Array(this.#buffer.length + value.length);
			next.set(this.#buffer);
			next.set(value, this.#buffer.length);
			this.#buffer = next;
		}
	}

	/** Up to `n` bytes. */
	async read(n: number): Promise<Uint8Array> {
		await this.#fill(n);
		const out = this.#buffer.subarray(0, Math.min(n, this.#buffer.length));
		this.#buffer = this.#buffer.subarray(out.length);
		this.consumed += out.length;
		return out.slice();
	}

	/** Pass over `n` bytes without keeping them. */
	async skip(n: number): Promise<number> {
		let left = n;
		while (left > 0) {
			await this.#fill(Math.min(left, 1 << 20));
			if (this.#buffer.length === 0) break;
			const take = Math.min(left, this.#buffer.length);
			this.#buffer = this.#buffer.subarray(take);
			this.consumed += take;
			left -= take;
		}
		return n - left;
	}

	async cancel(): Promise<void> {
		await this.#reader.cancel().catch(() => {});
	}
}

/** Up to `cap` bytes of a stream; `truncated` when there was more. */
async function readCapped(
	stream: ReadableStream<Uint8Array>,
	cap: number,
): Promise<{ bytes: Uint8Array; truncated: boolean }> {
	const reader = new ByteReader(stream);
	const bytes = await reader.read(cap);
	const more = (await reader.read(1)).length > 0;
	await reader.cancel();
	return { bytes, truncated: more };
}

/** Decompress a stream: raw deflate (a ZIP member) or gzip (a TAR.GZ). */
function inflate(
	stream: ReadableStream<Uint8Array>,
	format: "deflate-raw" | "gzip",
): ReadableStream<Uint8Array> {
	return stream.pipeThrough(
		new DecompressionStream(format) as unknown as TransformStream<Uint8Array, Uint8Array>,
	);
}

function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
	return new Blob([bytes as unknown as ArrayBuffer]).stream();
}
// #endregion

// #region ZIP
const u16 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const u32 = (b: Uint8Array, i: number) =>
	(b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;

const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;
const SPECIAL = new Set([0o020000, 0o060000, 0o010000, 0o140000]);

/** The end-of-central-directory record is 22 bytes, after which a comment of up to 64 KiB may follow. */
const EOCD_WINDOW = 22 + 0xffff;
/** The largest central directory read (20 000 entries with long names fit well inside it). */
const MAX_DIRECTORY = 32 * 1024 * 1024;
/** Compressed bytes read from a member's start to sniff its first {@link HEAD} bytes. */
const HEAD_COMPRESSED = 64 * 1024;

/** One central-directory entry. */
interface ZipEntry {
	name: string;
	host: number;
	flags: number;
	method: number;
	compressed: number;
	size: number;
	external: number;
	local: number;
}

/** An archive the inspector reads: in memory, or a stored object by ranges and one stream. */
export interface ArchiveSource {
	/** The archive's length in bytes. */
	size: number;
	/** Bytes `[start, end)` of the archive. */
	range(start: number, end: number): Promise<Uint8Array>;
	/** The archive from its first byte. Called at most once. */
	stream(): ReadableStream<Uint8Array>;
}

/** An archive held in memory, as an {@link ArchiveSource}. */
export function memorySource(bytes: Uint8Array): ArchiveSource {
	return {
		size: bytes.length,
		range: (start, end) => Promise.resolve(bytes.subarray(start, end)),
		stream: () => streamOf(bytes),
	};
}

/** A ZIP's central directory, read from its end: every entry, in directory order. */
async function zipDirectory(source: ArchiveSource): Promise<ZipEntry[]> {
	const tailStart = Math.max(0, source.size - EOCD_WINDOW);
	const tail = await source.range(tailStart, source.size);
	let eocd = -1;
	for (let i = tail.length - 22; i >= 0; i--) {
		if (u32(tail, i) === 0x06054b50) {
			eocd = i;
			break;
		}
	}
	if (eocd === -1) {
		refuse("This ZIP has no readable directory. It may be damaged or only part of a file.");
	}
	const count = u16(tail, eocd + 10);
	const dirSize = u32(tail, eocd + 12);
	const dirOffset = u32(tail, eocd + 16);
	if (count === 0xffff || dirSize === 0xffffffff || dirOffset === 0xffffffff) {
		refuse(
			"This ZIP uses the ZIP64 format, which can't be inspected yet. Save a regular ZIP instead.",
		);
	}
	if (dirOffset + dirSize > tailStart + eocd) {
		refuse("This ZIP's directory points past its end. It may be damaged.");
	}
	if (dirSize > MAX_DIRECTORY) {
		refuse(`This archive holds more than ${ARCHIVE_LIMITS.maxMembers.toLocaleString("en")} files.`);
	}
	const dir = await source.range(dirOffset, dirOffset + dirSize);
	const decoder = new TextDecoder();
	const entries: ZipEntry[] = [];
	let at = 0;
	for (let n = 0; n < count; n++) {
		if (at + 46 > dir.length || u32(dir, at) !== 0x02014b50) {
			refuse("This ZIP's directory is damaged.");
		}
		const nameLength = u16(dir, at + 28);
		const extraLength = u16(dir, at + 30);
		const commentLength = u16(dir, at + 32);
		entries.push({
			name: decoder.decode(dir.subarray(at + 46, at + 46 + nameLength)),
			host: dir[at + 5],
			flags: u16(dir, at + 8),
			method: u16(dir, at + 10),
			compressed: u32(dir, at + 20),
			size: u32(dir, at + 24),
			external: u32(dir, at + 38),
			local: u32(dir, at + 42),
		});
		at += 46 + nameLength + extraLength + commentLength;
	}
	return entries;
}

/**
 * A ZIP's entry names, from its central directory alone, for the classifier's sample of a file too
 * large to hold. `null` when the directory cannot be read: the inspection then refuses the file.
 */
export async function zipEntryNamesOf(source: ArchiveSource): Promise<string[] | null> {
	try {
		return (await zipDirectory(source)).map((e) => e.name);
	} catch {
		return null;
	}
}

/**
 * Inspect a ZIP: every entry's path, flags, kind and method from the directory first, then one pass
 * through the file in offset order for each member's first bytes and any archive nested in it. So a
 * stored ZIP is read once from start to end, never held, and members that overlap (an archive-bomb
 * trick) are refused.
 */
async function inspectZip(source: ArchiveSource, depth: number, budget: Budget): Promise<void> {
	const files: ZipEntry[] = [];
	for (const entry of await zipDirectory(source)) {
		const { name, flags, host, external, method, size } = entry;
		checkMemberPath(name);
		if (flags & 1) refuse(`${shown(name)} is password-protected, so it can't be checked.`);
		if (host === 3) {
			const type = (external >>> 16) & S_IFMT;
			if (type === S_IFLNK) {
				refuse(`${shown(name)} is a link. A product's archive can't hold links.`);
			}
			if (SPECIAL.has(type)) refuse(`${shown(name)} is a device or special file.`);
		}
		if (name.endsWith("/")) continue;
		if (method !== 0 && method !== 8) {
			refuse(
				`${
					shown(name)
				} is compressed in a way that can't be inspected. Use standard ZIP compression.`,
			);
		}
		count(budget, size);
		files.push(entry);
	}
	if (files.length === 0) return;

	files.sort((a, b) => a.local - b.local);
	const reader = new ByteReader(source.stream());
	try {
		for (const entry of files) {
			const { name, method, compressed, local } = entry;
			if (local < reader.consumed) {
				refuse("This ZIP's members overlap, which is how archive bombs work.");
			}
			await reader.skip(local - reader.consumed);
			const header = await reader.read(30);
			if (header.length < 30 || u32(header, 0) !== 0x04034b50) {
				refuse(`${shown(name)} can't be found where the ZIP's directory says it is.`);
			}
			const skipped = u16(header, 26) + u16(header, 28);
			if ((await reader.skip(skipped)) < skipped || reader.consumed + compressed > source.size) {
				refuse(`${shown(name)} runs past the end of the ZIP.`);
			}
			const prefix = await reader.read(Math.min(compressed, HEAD_COMPRESSED));
			const open = (data: Uint8Array) =>
				method === 0 ? streamOf(data) : inflate(streamOf(data), "deflate-raw");
			const head = (await readCapped(open(prefix), HEAD)).bytes;
			checkMemberBytes(name, head);
			const kind = nestedKind(head);
			if (kind) {
				if (compressed > ARCHIVE_LIMITS.maxNested) {
					refuse(
						`${
							shown(name)
						} is an archive inside the archive larger than 64 MB, so it can't be opened.`,
					);
				}
				const rest = await reader.read(compressed - prefix.length);
				const whole = new Uint8Array(compressed);
				whole.set(prefix);
				whole.set(rest, prefix.length);
				await nested(name, kind, open(whole), depth, budget);
			} else {
				await reader.skip(compressed - prefix.length);
			}
		}
	} finally {
		await reader.cancel();
	}
}
// #endregion

// #region TAR
function field(h: Uint8Array, start: number, length: number): string {
	const raw = h.subarray(start, start + length);
	const end = raw.indexOf(0);
	return new TextDecoder().decode(end === -1 ? raw : raw.subarray(0, end));
}

function sizeOf(h: Uint8Array): number {
	if (h[124] & 0x80) {
		// base-256 (GNU), for members past 8 GiB.
		let n = 0;
		for (let i = 125; i < 136; i++) n = n * 256 + h[i];
		return n;
	}
	const text = field(h, 124, 12).trim();
	return text ? parseInt(text, 8) : 0;
}

/** The `path` record of a pax extended header, if any. */
function paxPath(data: Uint8Array): string | null {
	const text = new TextDecoder().decode(data);
	let at = 0;
	while (at < text.length) {
		const space = text.indexOf(" ", at);
		if (space === -1) break;
		const length = parseInt(text.slice(at, space), 10);
		if (!Number.isFinite(length) || length <= 0) break;
		const record = text.slice(space + 1, at + length - 1);
		const eq = record.indexOf("=");
		if (eq > 0 && record.slice(0, eq) === "path") return record.slice(eq + 1);
		at += length;
	}
	return null;
}

async function inspectTar(
	stream: ReadableStream<Uint8Array>,
	depth: number,
	budget: Budget,
	gzipped: boolean,
): Promise<void> {
	const reader = new ByteReader(stream);
	let longName: string | null = null;
	let first = true;
	try {
		for (;;) {
			const header = await reader.read(512);
			if (header.length === 0 && !first) break;
			if (first && (header.length < 512 || field(header, 257, 5) !== "ustar")) {
				refuse(
					gzipped
						? "This .gz file isn't a TAR archive inside. Only .tar.gz archives can be sold."
						: "This TAR archive isn't in a format that can be inspected (ustar or pax).",
				);
			}
			first = false;
			if (header.length < 512) refuse("This TAR archive ends part-way through a member.");
			if (header.every((b) => b === 0)) break;
			const type = String.fromCharCode(header[156] || 0x30);
			const size = sizeOf(header);
			const padded = Math.ceil(size / 512) * 512;
			const prefix = field(header, 345, 155);
			let name = prefix ? `${prefix}/${field(header, 0, 100)}` : field(header, 0, 100);
			if (longName !== null) {
				name = longName;
				longName = null;
			}

			if (type === "L" || type === "x") {
				if (size > 1 << 20) refuse("This TAR archive has an oversized header.");
				const data = await reader.read(size);
				await reader.skip(padded - size);
				longName = type === "L"
					? new TextDecoder().decode(data).replace(/\0.*$/s, "")
					: paxPath(data);
				continue;
			}
			if (type === "g" || type === "K") {
				await reader.skip(padded);
				continue;
			}
			checkMemberPath(name);
			if (type === "1" || type === "2") {
				refuse(`${shown(name)} is a link. A product's archive can't hold links.`);
			}
			if (type === "3" || type === "4" || type === "6") {
				refuse(`${shown(name)} is a device or special file.`);
			}
			if (type === "5") {
				await reader.skip(padded);
				continue;
			}
			if (type !== "0" && type !== "7") {
				refuse(`${shown(name)} is an entry of a kind that can't be inspected.`);
			}

			count(budget, size);
			const head = await reader.read(Math.min(size, HEAD));
			checkMemberBytes(name, head);
			const kind = nestedKind(head);
			if (kind) {
				if (size > ARCHIVE_LIMITS.maxNested) {
					refuse(
						`${
							shown(name)
						} is an archive inside the archive larger than 64 MB, so it can't be opened.`,
					);
				}
				const rest = await reader.read(size - head.length);
				const whole = new Uint8Array(size);
				whole.set(head);
				whole.set(rest, head.length);
				await nested(name, kind, streamOf(whole), depth, budget);
			} else {
				await reader.skip(size - head.length);
			}
			await reader.skip(padded - size);
		}
	} finally {
		await reader.cancel();
	}
}
// #endregion

// #region Nesting
async function nested(
	name: string,
	kind: SaleOriginalArchive,
	stream: ReadableStream<Uint8Array>,
	depth: number,
	budget: Budget,
): Promise<void> {
	if (depth + 1 > ARCHIVE_LIMITS.maxDepth) {
		await stream.cancel().catch(() => {});
		refuse(`${shown(name)} is nested more than ${ARCHIVE_LIMITS.maxDepth} archives deep.`);
	}
	if (kind === "zip") {
		const { bytes, truncated } = await readCapped(stream, ARCHIVE_LIMITS.maxNested);
		if (truncated) {
			refuse(
				`${shown(name)} is an archive inside the archive larger than 64 MB, so it can't be opened.`,
			);
		}
		await inspectZip(memorySource(bytes), depth + 1, budget);
		return;
	}
	const inner = kind === "tgz" ? inflate(stream, "gzip") : stream;
	await inspectTar(inner, depth + 1, budget, kind === "tgz");
}
// #endregion

// #region The inspection
/**
 * Open `bytes` as the archive `kind` the classifier named, and every archive nested in it, against
 * {@link ARCHIVE_LIMITS} and the member rules above. Answers the member count and the unpacked size,
 * or the seller's reason.
 */
export function inspectArchive(
	bytes: Uint8Array,
	kind: SaleOriginalArchive,
): Promise<ArchiveVerdict> {
	return inspectArchiveSource(memorySource(bytes), kind);
}

/**
 * {@link inspectArchive} on an {@link ArchiveSource}: a stored archive too large to hold is read by
 * ranges (a ZIP's directory) and one stream from its first byte (Decision #659).
 */
export async function inspectArchiveSource(
	source: ArchiveSource,
	kind: SaleOriginalArchive,
): Promise<ArchiveVerdict> {
	const budget: Budget = { members: 0, unpacked: 0, archiveBytes: source.size };
	try {
		if (kind === "zip") await inspectZip(source, 1, budget);
		else {
			const raw = source.stream();
			const stream = kind === "tgz" ? inflate(raw, "gzip") : raw;
			await inspectTar(stream, 1, budget, kind === "tgz");
		}
		return { ok: true, members: budget.members, unpacked: budget.unpacked };
	} catch (error) {
		if (error instanceof Refused) return { ok: false, reason: error.message };
		// A stream that would not decompress, or bytes that end early.
		return {
			ok: false,
			reason: "This archive couldn't be read to the end. It may be damaged or only part of a file.",
		};
	}
}
// #endregion
