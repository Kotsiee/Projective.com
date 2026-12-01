import { createHash } from "node:crypto";
import {
	classifySaleOriginalSample,
	SALE_ORIGINAL_SAMPLE_BYTES,
	SALE_ORIGINAL_SCAN_CEILING_BYTES,
	type SaleOriginalFormat,
} from "@projective/types/catalogue";
import { type MalwareOverride, sniffBytes } from "@projective/types/files";
import { readStoredRange, streamStoredObject } from "../../core/storage-stream.ts";
import { getServiceClient } from "../../core/supabase.ts";
import { type MalwareScanOutcome, scanLargeForMalware } from "../files/malware-scan.ts";
import {
	type ArchiveSource,
	inspectArchiveSource,
	zipEntryNamesOf,
} from "./sale-original-archive.ts";
import {
	judgementOfScan,
	recordSaleOriginalVerdict,
	SALE_ORIGINAL_TOO_LARGE,
	type SaleOriginalJudgement,
} from "./sale-original-verdict.ts";

/**
 * sale-original-large — the sale-original check for a file too large to hold (MARKETPLACE SC9 phase 2,
 * Decision #659; ASSET_DELIVERY_ARCHITECTURE.md §8.4: "large objects must stream").
 *
 * The same three steps as `sale-original.ts`, read from storage without ever holding the file:
 *
 *  1. **Format**: `classifySaleOriginalSample` on the first and last MiB, the size, and a ZIP's entry
 *     names from its central directory's own range.
 *  2. **One pass from start to end**: the SHA-256 of the whole file, and, for a ZIP, TAR or TAR.GZ, the
 *     archive inspection on the same bytes as they pass (`inspectArchiveSource`). The digest is the
 *     file's content hash and the one the scan route checks the body against.
 *  3. **Malware**: a second stream, to the safety node's `/scan/large` (`scanLargeForMalware`).
 *
 * Run by the background admission of a large upload (`files/large-uploads.ts`) on the quarantine
 * object, and by {@link recheckLargeSaleOriginal} on a library file whose verdict is for an older
 * whitelist. A scan that cannot run is never a verdict.
 */

// #region Types
/** A stored object to judge. */
export interface StoredOriginal {
	bucket: string;
	path: string;
	/** Its size in bytes, as storage reported it. */
	size: number;
	/** The file's name, for the classifier and the seller's sentence. */
	name: string;
}

/** What the large check concluded. */
export type LargeJudgement =
	| {
		kind: "judged";
		judgement: SaleOriginalJudgement;
		/** The whole file's SHA-256: `null` when a refusal came before the pass that computes it. */
		sha256: string | null;
		/** The whitelist's reading of the bytes, when the format passed. */
		format: SaleOriginalFormat | null;
	}
	| { kind: "unavailable" };

/** Storage and the scan, which a test replaces. */
export interface LargeJudgeDeps {
	range?: (start: number, end: number) => Promise<Uint8Array>;
	stream?: () => Promise<ReadableStream<Uint8Array>>;
	scan?: (
		open: () => Promise<ReadableStream<Uint8Array>>,
		sha256: string,
	) => Promise<MalwareScanOutcome>;
	/** The pause before asking the scan again (default: real time). */
	wait?: (ms: number) => Promise<void>;
}

/** Per call: the development malware override and the id the node logs the verdict under. */
export interface LargeJudgeOptions {
	malwareOverride?: MalwareOverride | null;
	requestId?: string;
}

/** A stored file over 64 MB the large-file check reads from storage. */
export interface LargeFileRef {
	id: string;
	display_name: string;
	bucket_id: string;
	storage_path: string;
	size_bytes: number;
	/** The server's digest from when it was admitted: what a refusal before the pass is recorded under. */
	content_hash: string | null;
}
// #endregion

// #region The pass
/**
 * The pauses before asking a busy or unreachable scan again: about four minutes in all, long enough for
 * another seller's large scan to finish (a 2 GiB file takes about 80 s on the local node).
 */
export const SCAN_RETRY_MS: readonly number[] = [20_000, 40_000, 60_000, 120_000];

/** The sentence for an SVG past the library's limit: it is sanitised in memory, so it can't be checked. */
export const SALE_ORIGINAL_LARGE_SVG =
	"An SVG this large can't be checked, so it can't be sold. Keep it under 50 MB.";

const refused = (reason: string, format = ""): SaleOriginalJudgement => ({
	admitted: false,
	format,
	reason,
	scan: {},
});

/**
 * A stream that hashes every chunk it hands on, and keeps hashing what is left once its reader stops
 * early (an archive inspection ends at the last member, before a ZIP's directory): `finish()` drains
 * the rest and answers the digest of the whole file.
 */
function hashingTap(source: ReadableStream<Uint8Array>) {
	const reader = source.getReader();
	const hash = createHash("sha256");
	let ended = false;
	const read = async () => {
		const next = await reader.read();
		if (next.done) ended = true;
		else hash.update(next.value);
		return next;
	};
	const stream = new ReadableStream<Uint8Array>({
		async pull(controller) {
			const next = await read();
			try {
				if (next.done) controller.close();
				else controller.enqueue(next.value);
			} catch { /* the reader stopped while this chunk was read: it is hashed already */ }
		},
		cancel() {
			// The inspection is done with it; finish() reads the rest for the digest.
		},
	}, { highWaterMark: 0 });
	return {
		stream,
		async finish(): Promise<string> {
			while (!ended) await read();
			return hash.digest("hex");
		},
		abort: () => reader.cancel().catch(() => {}),
	};
}

/**
 * Judge a stored file as a sale original, by ranges and streams. Never holds more than the classifier's
 * sample, a ZIP's directory and the archive inspector's own bounds. Throws only when storage fails in a
 * way that is not the file's (the caller treats it as unavailable).
 */
export async function judgeStoredSaleOriginal(
	file: StoredOriginal,
	options: LargeJudgeOptions = {},
	deps: LargeJudgeDeps = {},
): Promise<LargeJudgement> {
	const range = deps.range ?? ((start, end) => readStoredRange(file.bucket, file.path, start, end));
	const open = deps.stream ?? (() => streamStoredObject(file.bucket, file.path));
	const scan = deps.scan ?? ((body, sha256) =>
		scanLargeForMalware(body, sha256, {
			override: options.malwareOverride ?? null,
			requestId: options.requestId,
		}));

	if (file.size > SALE_ORIGINAL_SCAN_CEILING_BYTES) {
		return {
			kind: "judged",
			judgement: refused(SALE_ORIGINAL_TOO_LARGE),
			sha256: null,
			format: null,
		};
	}

	// 1. The format, from a sample.
	const head = await range(0, Math.min(file.size, SALE_ORIGINAL_SAMPLE_BYTES));
	const tail = file.size > SALE_ORIGINAL_SAMPLE_BYTES
		? await range(file.size - SALE_ORIGINAL_SAMPLE_BYTES, file.size)
		: head;
	let used = false;
	let tap: ReturnType<typeof hashingTap> | null = null;
	const source: ArchiveSource = {
		size: file.size,
		range,
		stream: () => {
			used = true;
			if (!tap) throw new Error("the pass has not started");
			return tap.stream;
		},
	};
	const zip = sniffBytes(head.subarray(0, 64))?.mime === "application/zip";
	const verdict = classifySaleOriginalSample({
		head,
		tail,
		size: file.size,
		zipNames: zip ? await zipEntryNamesOf(source) : null,
		whole: file.size <= SALE_ORIGINAL_SAMPLE_BYTES,
	}, file.name);
	if (!verdict.ok) {
		return { kind: "judged", judgement: refused(verdict.reason), sha256: null, format: null };
	}
	if (verdict.format === "svg") {
		return {
			kind: "judged",
			judgement: refused(SALE_ORIGINAL_LARGE_SVG, verdict.format),
			sha256: null,
			format: null,
		};
	}

	// 2. One pass: the digest, and the archive's members as they go by.
	tap = hashingTap(await open());
	let sha256: string;
	try {
		if (verdict.archive) {
			const archive = await inspectArchiveSource(source, verdict.archive);
			if (!used) await tap.stream.cancel();
			if (!archive.ok) {
				await tap.abort();
				return {
					kind: "judged",
					judgement: refused(archive.reason, verdict.format),
					sha256: null,
					format: verdict,
				};
			}
		}
		sha256 = await tap.finish();
	} catch (error) {
		await tap.abort();
		throw error;
	}

	// 3. The scan, on a second stream. The node scans one large file at a time and turns another away
	// with a retryable 503, so an unavailable answer is asked again a few times before it stands.
	const wait = deps.wait ??
		((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
	let outcome = await scan(open, sha256);
	for (const pause of SCAN_RETRY_MS) {
		if (outcome.kind !== "unavailable") break;
		await wait(pause);
		outcome = await scan(open, sha256);
	}
	const judgement = judgementOfScan(verdict.format, outcome);
	if (judgement === "unavailable") return { kind: "unavailable" };
	return { kind: "judged", judgement, sha256, format: verdict };
}
// #endregion

// #region Checking again
/** Files being checked again right now, so a second save does not start a second check. */
const RECHECKING = new Set<string>();

/**
 * Check a stored file over 64 MB again in the background and record the verdict for its current
 * bytes. One check per file at a time; nothing is recorded when the scan could not run, so the next
 * save starts another.
 */
export function recheckLargeSaleOriginal(
	file: LargeFileRef,
	malwareOverride: MalwareOverride | null,
): void {
	if (RECHECKING.has(file.id)) return;
	RECHECKING.add(file.id);
	void (async () => {
		try {
			const checked = await judgeStoredSaleOriginal(
				{
					bucket: file.bucket_id,
					path: file.storage_path,
					size: file.size_bytes,
					name: file.display_name,
				},
				{ malwareOverride, requestId: file.id },
			);
			if (checked.kind === "unavailable") return;
			const hash = checked.sha256 ?? file.content_hash;
			if (!hash) return;
			await recordSaleOriginalVerdict(getServiceClient(), file.id, hash, checked.judgement);
		} catch (error) {
			console.error(
				"[catalogue:sale-original] background check failed",
				error instanceof Error ? error.message : error,
			);
		} finally {
			RECHECKING.delete(file.id);
		}
	})();
}
// #endregion
