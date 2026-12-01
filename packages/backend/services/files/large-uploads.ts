import {
	SALE_ORIGINAL_MAX_MIB_PARAM,
	SALE_ORIGINAL_MIME,
	saleOriginalMaxBytes,
} from "@projective/types/catalogue";
import {
	ASSET_METADATA_VERSION,
	type AssetMetadata,
	describeFile,
	type MalwareOverride,
	type MalwareScanRecord,
	type StorageLocation,
} from "@projective/types/files";
import { copyObject, removeObjects } from "../../core/storage-signed.ts";
import { getServiceClient } from "../../core/supabase.ts";
import { judgeStoredSaleOriginal, type LargeJudgement } from "../catalogue/sale-original-large.ts";
import { recordSaleOriginalVerdict } from "../catalogue/sale-original-verdict.ts";
import { markUpload } from "./admission.ts";

/**
 * large-uploads — the background admission of a file uploaded to be sold that is larger than the
 * library's 50 MB (MARKETPLACE SC9 phase 2, Decision #659; ASSET_DELIVERY_ARCHITECTURE.md §8.4).
 *
 * `completeUpload` claims the row (`pending_upload → scanning`), answers `202`, and hands the row
 * here. The file is never held: `judgeStoredSaleOriginal` reads the quarantine object by ranges and
 * streams (the sale whitelist, the archive rules, a digest of the whole file, and the safety node's
 * `/scan/large`). Then:
 *
 * - **admitted**: storage copies the object into the owner's library (server-side, no bytes pass
 *   through the app), the row is promoted to `uploaded` with the server's digest, type and envelope,
 *   the verdict is recorded in `catalogue.sale_original_checks` (so attaching it to a product needs no
 *   second check), and the quarantine object is removed;
 * - **refused**: the object is removed and the row is `error` (`quarantined` when it was infected),
 *   with the seller's sentence as its envelope's first note;
 * - **unavailable** (the scan could not run, or storage failed): the row goes back to
 *   `pending_upload` with a note, and the object stays, so finishing again retries the check.
 *
 * A server that stops mid-check leaves the row `scanning`; the upload sweep marks it `error` after
 * `upload_scanning_max_minutes` (T&S SN2). The browser asks `GET /api/files/upload-status` how it ended.
 */

// #region Sentences
/** The uploader's sentence while a large file is checked. */
export const LARGE_UPLOAD_CHECKING =
	"Checking this file for sale. It joins your files when the check finishes, in a few minutes.";

/** The uploader's sentence when the check could not run: finishing again retries it. */
export const LARGE_UPLOAD_UNAVAILABLE =
	"We couldn't check this file just now. It's kept for a day: try again in a moment.";
// #endregion

// #region The ceiling
/**
 * The largest file a seller may upload to sell right now: `sale_original_max_mib`, never past what the
 * scan reads in full (`saleOriginalMaxBytes`). A failed read uses the default.
 */
export async function saleOriginalCeiling(): Promise<number> {
	try {
		const { data } = await getServiceClient().schema("security").from("platform_params")
			.select("value").eq("key", SALE_ORIGINAL_MAX_MIB_PARAM).maybeSingle();
		return saleOriginalMaxBytes((data as { value?: unknown } | null)?.value);
	} catch {
		return saleOriginalMaxBytes(null);
	}
}
// #endregion

// #region The admission
/** The claimed row the background admission finishes. */
export interface LargeUploadRow {
	id: string;
	storage_path: string;
	display_name: string;
	/** The stored object's size, from storage's own `HEAD`. */
	size: number;
}

/** The admission's seams; the live judge, storage and rows by default. A test supplies each. */
export interface LargeUploadDeps {
	judge?: (row: LargeUploadRow) => Promise<LargeJudgement>;
	copy?: (from: string, to: StorageLocation) => Promise<boolean>;
	remove?: (bucket: string, paths: string[]) => Promise<boolean>;
	promote?: (id: string, update: Record<string, unknown>) => Promise<void>;
	mark?: typeof markUpload;
	record?: (
		fileId: string,
		hash: string,
		judgement: Extract<LargeJudgement, { kind: "judged" }>["judgement"],
	) => Promise<boolean>;
}

function envelope(note: string | null, av?: MalwareScanRecord): AssetMetadata {
	return {
		version: ASSET_METADATA_VERSION,
		source: "server",
		extractedAt: new Date().toISOString(),
		media: { kind: "generic" },
		notes: note ? [note.slice(0, 200)] : [],
		...(av ? { av } : {}),
	};
}

/** The scan record a judgement carries, when the node (or the development override) gave one. */
function avOf(scan: Record<string, unknown>): MalwareScanRecord | undefined {
	const { outcome: _outcome, ...record } = scan;
	return typeof record.engine === "string" && typeof record.verdict === "string"
		? record as unknown as MalwareScanRecord
		: undefined;
}

/**
 * Admit one claimed large upload. Never throws: every outcome leaves the row settled (or `scanning`
 * for the sweep, if even settling failed).
 */
export async function admitLargeUpload(
	row: LargeUploadRow,
	destination: StorageLocation,
	options: { malwareOverride?: MalwareOverride | null } = {},
	deps: LargeUploadDeps = {},
): Promise<void> {
	const judge = deps.judge ?? ((r: LargeUploadRow) =>
		judgeStoredSaleOriginal(
			{ bucket: "quarantine", path: r.storage_path, size: r.size, name: r.display_name },
			{ malwareOverride: options.malwareOverride ?? null, requestId: r.id },
		));
	const copy = deps.copy ??
		((from: string, to: StorageLocation) => copyObject("quarantine", from, to.bucket, to.path));
	const remove = deps.remove ?? removeObjects;
	const mark = deps.mark ?? markUpload;
	const promote = deps.promote ?? (async (id: string, update: Record<string, unknown>) => {
		const { error } = await getServiceClient().schema("files").from("items").update(update).eq(
			"id",
			id,
		);
		if (error) throw new Error(error.message);
	});
	const record = deps.record ??
		((
			fileId: string,
			hash: string,
			judgement: Parameters<NonNullable<LargeUploadDeps["record"]>>[2],
		) => recordSaleOriginalVerdict(getServiceClient(), fileId, hash, judgement));

	let checked: LargeJudgement;
	try {
		checked = await judge(row);
	} catch (error) {
		console.error(
			"[files:large-upload] check failed",
			error instanceof Error ? error.message : error,
		);
		checked = { kind: "unavailable" };
	}
	if (checked.kind === "unavailable") {
		await mark(row.id, "pending_upload", envelope(LARGE_UPLOAD_UNAVAILABLE));
		return;
	}

	const { judgement, sha256, format } = checked;
	if (!judgement.admitted || !sha256 || !format) {
		const infected = judgement.scan.outcome === "infected";
		await remove("quarantine", [row.storage_path]);
		await mark(
			row.id,
			infected ? "quarantined" : "error",
			envelope(
				judgement.reason ?? "This file can't be sold.",
				infected ? avOf(judgement.scan) : undefined,
			),
		);
		return;
	}

	const mime = SALE_ORIGINAL_MIME[format.format] ?? "application/octet-stream";
	try {
		if (!(await copy(row.storage_path, destination))) throw new Error("storage refused the copy");
		await promote(row.id, {
			bucket_id: destination.bucket,
			storage_path: destination.path,
			mime_type: mime,
			size_bytes: row.size,
			category: describeFile(row.display_name, mime).category,
			content_hash: sha256,
			hash_algo: "sha-256",
			hash_sampled: false,
			status: "uploaded",
			metadata: envelope(null, avOf(judgement.scan)),
			updated_at: new Date().toISOString(),
		});
	} catch (error) {
		console.error(
			"[files:large-upload] promote failed",
			error instanceof Error ? error.message : error,
		);
		await remove(destination.bucket, [destination.path]);
		await mark(row.id, "pending_upload", envelope(LARGE_UPLOAD_UNAVAILABLE));
		return;
	}
	// The verdict lets a product attach the file without a second check; a failed write only costs that
	// (the next save checks it again in the background).
	await record(row.id, sha256, judgement);
	await remove("quarantine", [row.storage_path]);
}
// #endregion
