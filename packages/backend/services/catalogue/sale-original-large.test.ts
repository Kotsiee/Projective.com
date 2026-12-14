import { assert, assertEquals } from "@std/assert";
import { createHash } from "node:crypto";
import { SALE_ORIGINAL_SCAN_CEILING_BYTES } from "@projective/types/catalogue";
import type { MalwareScanOutcome } from "../files/malware-scan.ts";
import { judgeStoredSaleOriginal, SALE_ORIGINAL_LARGE_SVG } from "./sale-original-large.ts";
import { SALE_ORIGINAL_INFECTED, SALE_ORIGINAL_TOO_LARGE } from "./sale-original-verdict.ts";
import { test } from "@projective/testing";

/*
 * sale-original-large (MARKETPLACE SC9 phase 2, Decision #659): a file too large to hold is judged by
 * ranges and streams: the format from a sample, one pass for the digest and the archive's members, a
 * second stream to the scan. Nothing past the sample is ever held.
 */

// #region Fixtures
const MiB = 1024 * 1024;
const RECORD = {
	engine: "clamav 1.5.4",
	db_version: "28198",
	verdict: "clean" as const,
	at: "2026-12-01T12:00:00Z",
};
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

/** A stored ZIP of `entries`, with a central directory. */
function zipOf(entries: [string, Uint8Array][]): Uint8Array {
	const enc = new TextEncoder();
	const locals: Uint8Array[] = [];
	const centrals: Uint8Array[] = [];
	let offset = 0;
	for (const [n, data] of entries) {
		const name = enc.encode(n);
		const fixed = [...le16(20), ...le16(0), ...le16(0), ...le16(0), ...le16(0), ...le32(0)];
		const local = join(
			le32(0x04034b50),
			fixed,
			le32(data.length),
			le32(data.length),
			le16(name.length),
			le16(0),
			name,
			data,
		);
		centrals.push(join(
			le32(0x02014b50),
			le16(20),
			fixed,
			le32(data.length),
			le32(data.length),
			le16(name.length),
			le16(0),
			le16(0),
			le16(0),
			le16(0),
			le32(0),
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
		le32(0x06054b50),
		le16(0),
		le16(0),
		le16(entries.length),
		le16(entries.length),
		le32(dir.length),
		le32(offset),
		le16(0),
	);
}

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** `bytes` in storage, every read counted; `scan` answers `outcome` and reads the stream it is given. */
function stored(
	bytes: Uint8Array,
	outcome: MalwareScanOutcome = { kind: "clean", record: RECORD },
) {
	const calls = { ranges: [] as [number, number][], streams: 0, scans: [] as string[], scanned: 0 };
	const deps = {
		range: (start: number, end: number) => {
			calls.ranges.push([start, end]);
			return Promise.resolve(bytes.slice(start, end));
		},
		stream: () => {
			calls.streams++;
			let at = 0;
			return Promise.resolve(
				new ReadableStream<Uint8Array>({
					pull(c) {
						if (at >= bytes.length) return c.close();
						c.enqueue(bytes.slice(at, at + 65_536));
						at += 65_536;
					},
				}),
			);
		},
		scan: async (open: () => Promise<ReadableStream<Uint8Array>>, digest: string) => {
			calls.scans.push(digest);
			for await (const chunk of await open()) calls.scanned += chunk.length;
			return outcome;
		},
	};
	return {
		deps,
		calls,
		file: (name: string) => ({
			bucket: "quarantine",
			path: `u/a/${name}`,
			size: bytes.length,
			name,
		}),
	};
}

function wav(size: number): Uint8Array {
	const bytes = new Uint8Array(size);
	bytes.set(
		join(
			[..."RIFF"].map((c) => c.charCodeAt(0)),
			le32(size - 8),
			[..."WAVE"].map((c) => c.charCodeAt(0)),
		),
	);
	for (let i = 44; i < size; i += 4099) bytes[i] = i & 0xff;
	return bytes;
}
// #endregion

test("a large WAV is judged from a sample, hashed in one pass and scanned on a second", async () => {
	const bytes = wav(3 * MiB + 17);
	const { deps, calls, file } = stored(bytes);
	const checked = await judgeStoredSaleOriginal(file("take.wav"), {}, deps);
	assert(checked.kind === "judged");
	assertEquals(checked.judgement, {
		admitted: true,
		format: "wav",
		reason: null,
		scan: { outcome: "clean", ...RECORD },
	});
	assertEquals(checked.sha256, sha(bytes));
	assertEquals(calls.scans, [sha(bytes)]);
	assertEquals(calls.scanned, bytes.length);
	assertEquals(calls.streams, 2);
	// The sample: the first and last MiB, nothing else.
	assertEquals(calls.ranges, [[0, MiB], [bytes.length - MiB, bytes.length]]);
});

test("a large ZIP's members are inspected on the hashing pass, and a program refuses it before any scan", async () => {
	const filler = new Uint8Array(2 * MiB).fill(7);
	const kit = zipOf([["kit/readme.md", new TextEncoder().encode("# Kit")], [
		"kit/big.bin",
		filler,
	]]);
	const good = stored(kit);
	const admitted = await judgeStoredSaleOriginal(good.file("kit.zip"), {}, good.deps);
	assert(admitted.kind === "judged" && admitted.judgement.admitted);
	assertEquals([admitted.sha256, admitted.format?.archive], [sha(kit), "zip"]);
	assertEquals(good.calls.streams, 2);

	const exe = join([0x4d, 0x5a], new Array(200).fill(0));
	const bad = stored(zipOf([["kit/tool.exe", exe], ["kit/big.bin", filler]]));
	const refused = await judgeStoredSaleOriginal(bad.file("kit.zip"), {}, bad.deps);
	assert(refused.kind === "judged" && !refused.judgement.admitted);
	assert(refused.judgement.reason?.includes("is a program"), refused.judgement.reason ?? "");
	assertEquals([bad.calls.scans.length, bad.calls.streams], [0, 1]);
});

test("a format refusal reads only the sample: no pass, no scan", async () => {
	const gif = new Uint8Array(2 * MiB);
	gif.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
	const { deps, calls, file } = stored(gif);
	const checked = await judgeStoredSaleOriginal(file("loop.gif"), {}, deps);
	assert(checked.kind === "judged" && !checked.judgement.admitted && checked.sha256 === null);
	assertEquals([calls.streams, calls.scans.length], [0, 0]);
});

test("a large SVG is refused: it can only be sanitised in memory", async () => {
	const svg = new TextEncoder().encode(
		`<svg xmlns="http://www.w3.org/2000/svg">${" ".repeat(2 * MiB)}</svg>`,
	);
	const { deps, file } = stored(svg);
	const checked = await judgeStoredSaleOriginal(file("map.svg"), {}, deps);
	assert(checked.kind === "judged");
	assertEquals(checked.judgement.reason, SALE_ORIGINAL_LARGE_SVG);
});

test("an infected file is refused with its digest; a scan that cannot run is no verdict", async () => {
	const bytes = wav(2 * MiB);
	const infected = stored(bytes, {
		kind: "infected",
		record: { ...RECORD, verdict: "infected", signature: "Eicar-Test-Signature" },
	});
	const refused = await judgeStoredSaleOriginal(infected.file("x.wav"), {}, infected.deps);
	assert(refused.kind === "judged");
	assertEquals([refused.judgement.reason, refused.sha256], [SALE_ORIGINAL_INFECTED, sha(bytes)]);

	const down = stored(bytes, { kind: "unavailable", cause: "node" });
	const waits: number[] = [];
	const wait = (ms: number) => {
		waits.push(ms);
		return Promise.resolve();
	};
	assertEquals(await judgeStoredSaleOriginal(down.file("x.wav"), {}, { ...down.deps, wait }), {
		kind: "unavailable",
	});
	// Asked again after each pause (the node may be busy with another large file), then it stands.
	assertEquals([down.calls.scans.length, waits], [5, [20_000, 40_000, 60_000, 120_000]]);
});

test("past what the scan reads in full, nothing is read at all", async () => {
	const { deps, calls } = stored(new Uint8Array(8));
	const checked = await judgeStoredSaleOriginal(
		{ bucket: "personal", path: "p", size: SALE_ORIGINAL_SCAN_CEILING_BYTES + 1, name: "huge.mov" },
		{},
		deps,
	);
	assert(checked.kind === "judged");
	assertEquals(checked.judgement.reason, SALE_ORIGINAL_TOO_LARGE);
	assertEquals([calls.ranges.length, calls.streams], [0, 0]);
});
