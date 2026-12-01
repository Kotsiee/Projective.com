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
 * it), and only then read as the service role. Files over {@link SALE_ORIGINAL_CHECK_MAX_BYTES} are
 * refused until large-file uploads land (phase 2's second step). No classifier pass on originals
 * (ruling A10, #658): the public previews get it in phase 4.
 */

// #region Types
/** A verdict on one file's bytes. */
export interface SaleOriginalJudgement {
	admitted: boolean;
	format: string;
	reason: string | null;
	scan: Record<string, unknown>;
}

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
/** The seller's sentence for a file that matched a malware signature. */
export const SALE_ORIGINAL_INFECTED =
	"This file matched a known malware signature, so it can't be sold.";

/** The seller's sentence for a file past the scanner's limit. */
export const SALE_ORIGINAL_SCAN_TOO_LARGE =
	"This file is too large to be checked for malware, so it can't be sold.";

/** The seller's sentence when the scan could not run: nothing was decided, so try again. */
export const SALE_ORIGINAL_SCAN_UNAVAILABLE =
	"We couldn't check these files for malware just now, so nothing was saved. Try again in a moment.";

/** The sentence for a file past this step's ceiling. */
export const SALE_ORIGINAL_TOO_LARGE =
	"Files over 64 MB can't be sold yet. Split it, or wait for large-file uploads.";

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
	const outcome = await scan(bytes);
	switch (outcome.kind) {
		case "unavailable":
			return "unavailable";
		case "too_large":
			return {
				admitted: false,
				format: verdict.format,
				reason: SALE_ORIGINAL_SCAN_TOO_LARGE,
				scan: { outcome: "too_large" },
			};
		case "infected":
			return {
				admitted: false,
				format: verdict.format,
				reason: SALE_ORIGINAL_INFECTED,
				scan: { outcome: "infected", ...outcome.record },
			};
		case "skipped":
			return { admitted: true, format: verdict.format, reason: null, scan: { outcome: "skipped" } };
		case "clean":
			if (outcome.record.flags?.includes("macros")) {
				return {
					admitted: false,
					format: verdict.format,
					reason:
						"This document contains macros, which a product file can't carry. Save it without them.",
					scan: { outcome: "clean", ...outcome.record },
				};
			}
			return {
				admitted: true,
				format: verdict.format,
				reason: null,
				scan: { outcome: "clean", ...outcome.record },
			};
	}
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
		let judgement: SaleOriginalJudgement | "unavailable";
		if (file.size_bytes > SALE_ORIGINAL_CHECK_MAX_BYTES) {
			judgement = { admitted: false, format: "", reason: SALE_ORIGINAL_TOO_LARGE, scan: {} };
		} else {
			const bytes = await read(file.bucket_id, file.storage_path).catch(() => null);
			judgement = bytes
				? await judgeSaleOriginal(bytes, file.display_name, (b) => scan(b, file.id))
				: "unavailable";
		}
		if (judgement === "unavailable") {
			unavailable = true;
			continue;
		}
		const { error } = await service.schema("catalogue").from("sale_original_checks").upsert({
			file_id: file.id,
			content_hash: hash,
			admitted: judgement.admitted,
			format: judgement.format.slice(0, 40),
			reason: judgement.reason?.slice(0, 300) ?? null,
			scan: judgement.scan,
			policy: SALE_ORIGINAL_POLICY,
			checked_at: new Date().toISOString(),
		}, { onConflict: "file_id,content_hash" });
		if (error) {
			console.error("[catalogue:sale-original] verdict not recorded", error.code);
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
