import type { SupabaseClient } from "supabaseClient";
import {
	classifySaleOriginal,
	SALE_ORIGINAL_CHECK_MAX_BYTES,
	SALE_ORIGINAL_POLICY,
} from "@projective/types/catalogue";
import type { MalwareOverride } from "@projective/types/files";
import { fetchStoredObject } from "../../core/storage-stream.ts";
import { getServiceClient } from "../../core/supabase.ts";
import { type MalwareScanOutcome, scanForMalware } from "../files/malware-scan.ts";
import { inspectArchive } from "./sale-original-archive.ts";
import { type LargeFileRef, recheckLargeSaleOriginal } from "./sale-original-large.ts";
import {
	judgementOfScan,
	recordSaleOriginalVerdict,
	SALE_ORIGINAL_CHECKING,
	SALE_ORIGINAL_SCAN_UNAVAILABLE,
	SALE_ORIGINAL_TOO_LARGE,
	type SaleOriginalJudgement,
} from "./sale-original-verdict.ts";

export * from "./sale-original-verdict.ts";
export type { LargeFileRef } from "./sale-original-large.ts";

/**
 * sale-original — the check a library file passes before a product may deliver it (MARKETPLACE SC9
 * phase 2, Decision #658; ASSET_DELIVERY_ARCHITECTURE.md §8.2, §8.3).
 *
 * Run when a seller attaches files to a product (a save) and again before it is published, on the
 * files' current bytes:
 *
 *  1. **Format**: `classifySaleOriginal` decides what the bytes are against the whitelist.
 *  2. **Archive**: a ZIP, TAR or TAR.GZ is opened (`sale-original-archive.ts`).
 *  3. **Malware**: the safety node scans the file (`scanForMalware`, failing closed). A document the
 *     node flags as carrying macros is refused too: a product file never carries them. A scan that
 *     cannot run is not a verdict: nothing is recorded, and the caller answers 503 to try again.
 *
 * Each verdict is recorded in `catalogue.sale_original_checks` by file and content hash, refusals
 * included, so the same bytes are judged once per whitelist revision. `catalogue.fn_freeze_product_version`
 * publishes only files admitted for their current bytes, so a client calling the publish door directly
 * meets the same rule.
 *
 * Files are found under the caller's own JWT (a file they cannot read is left to the door, which refuses
 * it), and only then read as the service role. A file over {@link SALE_ORIGINAL_CHECK_MAX_BYTES} is
 * never read into memory: its verdict is recorded when its upload is admitted (`files/large-uploads.ts`),
 * and one without a verdict for its current bytes is checked again from storage in the background
 * (`sale-original-large.ts`, Decision #659). No classifier pass on originals
 * (ruling A10, #658): the public previews get it in phase 4.
 */

// #region Types
/** A file the check refused, for the editor to name. */
export interface SaleOriginalRefused {
	fileId: string;
	name: string;
	reason: string;
}

/** What checking a product's files concluded. */
export type SaleOriginalChecks =
	| { kind: "checked"; refused: SaleOriginalRefused[] }
	| { kind: "unavailable"; message: string };

/** What the check needs that a test replaces. */
export interface SaleOriginalDeps {
	scan?: (bytes: Uint8Array, requestId: string) => Promise<MalwareScanOutcome>;
	read?: (bucket: string, path: string) => Promise<Uint8Array | null>;
	service?: SupabaseClient;
	/** Start the background check of a file over 64 MB (default: `recheckLargeSaleOriginal`). */
	recheck?: (file: LargeFileRef, malwareOverride: MalwareOverride | null) => void;
}

interface FileRow {
	id: string;
	display_name: string;
	bucket_id: string;
	storage_path: string;
	size_bytes: number;
	content_hash: string | null;
}

interface CheckRow {
	file_id: string;
	content_hash: string;
	admitted: boolean;
	reason: string | null;
	policy: string;
}
// #endregion

// #region One file
/**
 * The verdict on one file's bytes: its format, its archive, then the scan. `"unavailable"` when the
 * scan could not run, which is never a verdict.
 */
export async function judgeSaleOriginal(
	bytes: Uint8Array,
	name: string,
	scan: (bytes: Uint8Array) => Promise<MalwareScanOutcome>,
): Promise<SaleOriginalJudgement | "unavailable"> {
	if (bytes.length > SALE_ORIGINAL_CHECK_MAX_BYTES) {
		return { admitted: false, format: "", reason: SALE_ORIGINAL_TOO_LARGE, scan: {} };
	}
	const verdict = classifySaleOriginal(bytes, name);
	if (!verdict.ok) return { admitted: false, format: "", reason: verdict.reason, scan: {} };
	if (verdict.archive) {
		const archive = await inspectArchive(bytes, verdict.archive);
		if (!archive.ok) {
			return { admitted: false, format: verdict.format, reason: archive.reason, scan: {} };
		}
	}
	return judgementOfScan(verdict.format, await scan(bytes));
}

// #endregion

// #region Files
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function readStored(bucket: string, path: string): Promise<Uint8Array | null> {
	const response = await fetchStoredObject(bucket, path, { method: "GET" });
	if (response.status !== 200 || !response.body) {
		await response.body?.cancel();
		return null;
	}
	return new Uint8Array(await response.arrayBuffer());
}

/**
 * Check every one of `fileIds` the caller can read as a sale original, recording each new verdict.
 * Answers the files refused (a refusal recorded earlier for the same bytes included), or
 * `unavailable` when a scan or a read could not run, so the caller answers 503 and nothing is
 * published or saved on a guess.
 */
export async function checkSaleOriginals(
	db: SupabaseClient,
	fileIds: readonly string[],
	options: { malwareOverride?: MalwareOverride | null } = {},
	deps: SaleOriginalDeps = {},
): Promise<SaleOriginalChecks> {
	const ids = [...new Set(fileIds.filter((id) => UUID_RE.test(id)))];
	if (ids.length === 0) return { kind: "checked", refused: [] };
	const files = await db.schema("files").from("items")
		.select("id, display_name, bucket_id, storage_path, size_bytes, content_hash")
		.in("id", ids).eq("status", "uploaded").eq("source", "supabase").is("deleted_at", null);
	if (files.error) {
		return { kind: "unavailable", message: "We couldn't check these files just now." };
	}
	const rows = (files.data ?? []) as FileRow[];
	if (rows.length === 0) return { kind: "checked", refused: [] };

	const service = deps.service ?? getServiceClient();
	const known = await service.schema("catalogue").from("sale_original_checks")
		.select("file_id, content_hash, admitted, reason, policy").in("file_id", rows.map((r) => r.id));
	if (known.error) {
		return { kind: "unavailable", message: "We couldn't check these files just now." };
	}
	const byKey = new Map(
		((known.data ?? []) as CheckRow[]).map((c) => [`${c.file_id}:${c.content_hash}`, c]),
	);

	const scan = deps.scan ??
		((bytes: Uint8Array, requestId: string) =>
			scanForMalware(bytes, { override: options.malwareOverride ?? null, requestId }));
	const read = deps.read ?? readStored;
	const refused: SaleOriginalRefused[] = [];
	let unavailable = false;

	for (const file of rows) {
		const hash = file.content_hash ?? "";
		const prior = byKey.get(`${file.id}:${hash}`);
		if (prior && prior.policy === SALE_ORIGINAL_POLICY) {
			if (!prior.admitted) {
				refused.push({ fileId: file.id, name: file.display_name, reason: prior.reason ?? "" });
			}
			continue;
		}
		if (file.size_bytes > SALE_ORIGINAL_CHECK_MAX_BYTES) {
			// Never read into memory: checked from storage in the background, and recorded, so the seller's
			// next save finds the verdict (an upload records one when it is admitted).
			(deps.recheck ?? recheckLargeSaleOriginal)(file, options.malwareOverride ?? null);
			refused.push({ fileId: file.id, name: file.display_name, reason: SALE_ORIGINAL_CHECKING });
			continue;
		}
		const bytes = await read(file.bucket_id, file.storage_path).catch(() => null);
		const judgement: SaleOriginalJudgement | "unavailable" = bytes
			? await judgeSaleOriginal(bytes, file.display_name, (b) => scan(b, file.id))
			: "unavailable";
		if (judgement === "unavailable") {
			unavailable = true;
			continue;
		}
		if (!(await recordSaleOriginalVerdict(service, file.id, hash, judgement))) {
			unavailable = true;
			continue;
		}
		if (!judgement.admitted) {
			refused.push({ fileId: file.id, name: file.display_name, reason: judgement.reason ?? "" });
		}
	}
	if (unavailable && refused.length === 0) {
		return { kind: "unavailable", message: SALE_ORIGINAL_SCAN_UNAVAILABLE };
	}
	return { kind: "checked", refused };
}

/** The sentence a refused set reads as: the first file and why, and how many more. */
export function refusedSentence(refused: readonly SaleOriginalRefused[]): string {
	const [first, ...rest] = refused;
	const more = rest.length === 0
		? ""
		: ` ${rest.length} more ${rest.length === 1 ? "file was" : "files were"} refused too.`;
	return `${first.name}: ${first.reason}${more}`;
}
// #endregion
