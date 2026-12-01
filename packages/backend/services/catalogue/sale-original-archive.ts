import { sniffBytes } from "@projective/types/files";
import type { SaleOriginalArchive } from "@projective/types/catalogue";

/**
 * sale-original-archive — the archive rules for a file sold as a product (MARKETPLACE SC9 phase 2,
 * Decision #658; ASSET_DELIVERY_ARCHITECTURE.md §8.3).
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
 * Every member's first bytes are sniffed, and a nested archive is opened in turn. A ZIP is read from
 * its central directory; a TAR is read as a stream, through gunzip for a TAR.GZ, so a member's bytes
 * are never all held unless it is itself an archive. The malware scan (`malware-scan.ts`) then reads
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
	// deno-lint-ignore no-control-regex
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

async function inspectZip(bytes: Uint8Array, depth: number, budget: Budget): Promise<void> {
	const floor = Math.max(0, bytes.length - 22 - 0xffff);
	let eocd = -1;
	for (let i = bytes.length - 22; i >= floor; i--) {
		if (u32(bytes, i) === 0x06054b50) {
			eocd = i;
			break;
		}
	}
	if (eocd === -1) {
		refuse("This ZIP has no readable directory. It may be damaged or only part of a file.");
	}
	const entries = u16(bytes, eocd + 10);
	const dirSize = u32(bytes, eocd + 12);
	const dirOffset = u32(bytes, eocd + 16);
	if (entries === 0xffff || dirSize === 0xffffffff || dirOffset === 0xffffffff) {
		refuse(
			"This ZIP uses the ZIP64 format, which can't be inspected yet. Save a regular ZIP instead.",
		);
	}
	if (dirOffset + dirSize > eocd) {
		refuse("This ZIP's directory points past its end. It may be damaged.");
	}

	const decoder = new TextDecoder();
	let at = dirOffset;
	for (let n = 0; n < entries; n++) {
		if (at + 46 > bytes.length || u32(bytes, at) !== 0x02014b50) {
			refuse("This ZIP's directory is damaged.");
		}
		const host = bytes[at + 5];
		const flags = u16(bytes, at + 8);
		const method = u16(bytes, at + 10);
		const compressed = u32(bytes, at + 20);
		const size = u32(bytes, at + 24);
		const nameLength = u16(bytes, at + 28);
		const extraLength = u16(bytes, at + 30);
		const commentLength = u16(bytes, at + 32);
		const external = u32(bytes, at + 38);
		const local = u32(bytes, at + 42);
		const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
		at += 46 + nameLength + extraLength + commentLength;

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

		if (local + 30 > bytes.length || u32(bytes, local) !== 0x04034b50) {
			refuse(`${shown(name)} can't be found where the ZIP's directory says it is.`);
		}
		const start = local + 30 + u16(bytes, local + 26) + u16(bytes, local + 28);
		if (start + compressed > bytes.length) refuse(`${shown(name)} runs past the end of the ZIP.`);
		const data = bytes.subarray(start, start + compressed);
		const open = () => method === 0 ? streamOf(data) : inflate(streamOf(data), "deflate-raw");

		const head = (await readCapped(open(), HEAD)).bytes;
		checkMemberBytes(name, head);
		const kind = nestedKind(head);
		if (kind) await nested(name, kind, open(), depth, budget);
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
		await inspectZip(bytes, depth + 1, budget);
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
export async function inspectArchive(
	bytes: Uint8Array,
	kind: SaleOriginalArchive,
): Promise<ArchiveVerdict> {
	const budget: Budget = { members: 0, unpacked: 0, archiveBytes: bytes.length };
	try {
		if (kind === "zip") await inspectZip(bytes, 1, budget);
		else {
			const stream = kind === "tgz" ? inflate(streamOf(bytes), "gzip") : streamOf(bytes);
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
