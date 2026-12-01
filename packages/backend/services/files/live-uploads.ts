import {
	type AssetItem,
	type AssetMetadata,
	type DedupVerdict,
	describeFile,
	type FileStatus,
	LIBRARY_UPLOAD_MAX_BYTES,
	libraryLocation,
	quarantineLocation,
	refusedUploadReason,
	type StorageLocation,
	type UploadComplete,
	type UploadInit,
	type UploadStatus,
	type UploadTicket,
	workspaceLocation,
} from "@projective/types/files";
import { SALE_ORIGINAL_UPLOAD_CHUNK_BYTES } from "@projective/types/catalogue";
import { getServiceClient, getUserClient } from "../../core/supabase.ts";
import {
	downloadObject,
	removeObjects,
	resumableUploadEndpoint,
	signedUploadUrl,
	uploadObject,
} from "../../core/storage-signed.ts";
import { storedObjectSize } from "../../core/storage-stream.ts";
import { admitLargeUpload, LARGE_UPLOAD_CHECKING, saleOriginalCeiling } from "./large-uploads.ts";
import type { ReadActor } from "../read-actor.ts";
import { objectName, writeTiers } from "../media/library.ts";
import { canFileInto, dedupVerdicts, type FilesOwner, readAsset, readQuota } from "./live-library.ts";
import { admitUpload, INTAKE, LIBRARY_ANY, markUpload, settleAdmission } from "./admission.ts";
import { declarationRoom, TOO_MANY_PENDING } from "./declarations.ts";
import { INTAKE_FILE_MAX_BYTES, intakeFileAllowed } from "@projective/types/services";

/**
 * live-uploads — the `/files` hub's upload handshake, live: declare → PUT → complete.
 *
 *  1. {@link initUpload} records a `pending_upload` row under the caller's OWN session (the items policy
 *     and `files.fn_guard_pipeline_columns` both hold: a client may only DECLARE an upload, in the
 *     private `quarantine` bucket) and mints a signed, single-object upload URL. Bytes never pass
 *     through an application request.
 *  2. The browser PUTs the file straight to storage.
 *  3. {@link completeUpload} claims the row (`pending_upload → scanning`, so two completes cannot both
 *     process one upload), reads the stored bytes once and runs them through the one admission
 *     sequence under the `library_any` policy (`admission.ts`: sniff, policy, malware scan, decode,
 *     envelope; T&S SN2), re-digests the content in full (a client's hash is a hint, never evidence),
 *     writes a picture's WebP tiers, and promotes the original out of quarantine into the owner's
 *     private `personal` bucket (or the entity's `workspace`). Only then is it `uploaded`.
 *
 * The promotion runs as the service role — it writes exactly the columns the pipeline guard withholds
 * from a client — and is reached only after the caller's session has proved the row is theirs.
 *
 * "scanning" is the claim's status while the sniff, the malware scan (T&S SN1, Decision #621) and the
 * byte-level checks above run; the scan's record lands on the row as `metadata.av` (AV-2).
 */

type Actor = ReadActor & { accessToken: string };
type Result<T> = { ok: true; data: T; status?: number; message?: string } | {
	ok: false;
	status: number;
	message: string;
	errors?: Record<string, string>;
};

const UNAVAILABLE = "Uploads are unavailable right now. Try again in a moment.";
const DENIED_OWNER = "You can't add files to that library.";

/** Where an owner's library original lives once it has left quarantine. */
export function destinationFor(owner: FilesOwner, userId: string, assetId: string, filename: string): StorageLocation {
	return owner.ownerType === "user"
		? libraryLocation(userId, assetId, filename)
		: workspaceLocation(owner.ownerId, "library", assetId, filename);
}

function mib(bytes: number): string {
	return bytes >= 1024 ** 3
		? `${Math.round(bytes / 1024 ** 3)} GB`
		: `${Math.round(bytes / (1024 * 1024))} MB`;
}

/** The owner a declared row files into. */
function ownerOf(
	row: { owner_type: string; owner_user_id: string; owner_entity_id: string | null },
): FilesOwner {
	return row.owner_type === "user"
		? { ownerType: "user", ownerId: row.owner_user_id }
		: { ownerType: row.owner_type as FilesOwner["ownerType"], ownerId: row.owner_entity_id ?? "" };
}

/** Lower-case hex SHA-256 of a byte array. */
async function sha256Hex(bytes: Uint8Array): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", bytes as unknown as ArrayBuffer);
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// #region Init

/**
 * A buyer question's file (MARKETPLACE SC13, Decisions #639 (1), #648 (1a′)): the buyer's own library,
 * its root, at the Link tier, whatever owner, folder or tier was declared: the seller's grant then opens
 * it under #402, and no share link exists. The intake types and size are checked here first; the bytes
 * are judged by the `intake` admission policy. Any other upload passes through unchanged.
 */
function intakeDeclaration(actor: Actor, input: UploadInit): Result<UploadInit> {
	if (input.purpose !== "intake") return { ok: true, data: input };
	if (!intakeFileAllowed(input.name, input.mimeType)) {
		return {
			ok: false,
			status: 422,
			message: "Send a picture, a PDF, a text or Office document, or a ZIP.",
			errors: { file: "type" },
		};
	}
	if (input.sizeBytes > INTAKE_FILE_MAX_BYTES) {
		return {
			ok: false,
			status: 422,
			message: `This file is larger than ${mib(INTAKE_FILE_MAX_BYTES)}.`,
			errors: { file: "too_large" },
		};
	}
	return {
		ok: true,
		data: {
			...input,
			ownerType: "user",
			ownerId: actor.userId,
			folderId: null,
			visibility: "link",
		},
	};
}

/**
 * Declare an upload into a library the caller holds and answer with a scoped ticket.
 *
 * The allowance is METERED here: over it, the upload is refused only once the platform enforces
 * storage quotas (fail-open until a human flips `storage_quota_enforced`), and otherwise warned about.
 */
export async function initUpload(actor: Actor, declared: UploadInit): Promise<Result<UploadTicket>> {
	const intake = intakeDeclaration(actor, declared);
	if (!intake.ok) return intake;
	const input = intake.data;
	const owner: FilesOwner = { ownerType: input.ownerType, ownerId: input.ownerId };
	if (!(await canFileInto(actor, owner))) return { ok: false, status: 403, message: DENIED_OWNER };
	if (input.sizeBytes <= 0) {
		return { ok: false, status: 422, message: "This file is empty.", errors: { file: "empty" } };
	}
	// A type that runs on a double-click is refused before a byte is sent (#662); admission refuses it
	// again on the stored name, whatever was declared here.
	const refusedType = refusedUploadReason(input.name);
	if (refusedType) {
		return { ok: false, status: 422, message: refusedType, errors: { file: "type" } };
	}
	// A Public file is served as its screened copy, cut when it is made Public (T&S SN3, ruling T3 (a)):
	// nothing is Public before its bytes exist.
	if (input.visibility === "public") {
		return {
			ok: false,
			status: 422,
			message: "Upload the file first, then make it public.",
			errors: { visibility: "public_after_upload" },
		};
	}
	// A person may have only so many uploads waiting to finish (T&S SN2, SEC V6).
	const room = await declarationRoom(actor.accessToken, actor.userId);
	if (!room.ok) {
		return {
			ok: false,
			status: 429,
			message: TOO_MANY_PENDING,
			errors: { file: "too_many_pending" },
		};
	}
	// A file to sell may be far larger (ruling A7, Decision #659): it is uploaded resumably and checked in
	// the background. Anything else keeps the library's limit, whatever the buckets allow.
	const saleOriginal = input.purpose === "sale_original";
	const limit = saleOriginal ? await saleOriginalCeiling() : LIBRARY_UPLOAD_MAX_BYTES;
	if (input.sizeBytes > limit) {
		return { ok: false, status: 422, message: `This file is larger than ${mib(limit)}.`, errors: { file: "too_large" } };
	}

	const db = getUserClient(actor.accessToken).schema("files");
	if (input.folderId) {
		const target = await db.from("folders").select("owner_type, owner_user_id, owner_entity_id")
			.eq("id", input.folderId).is("deleted_at", null).maybeSingle();
		const t = target.data as { owner_type: string; owner_user_id: string; owner_entity_id: string | null } | null;
		if (!t || t.owner_type !== owner.ownerType || (t.owner_entity_id ?? t.owner_user_id) !== owner.ownerId) {
			return { ok: false, status: 404, message: "That folder isn't in this library." };
		}
	}

	const quota = await readQuota(actor, owner);
	let note: string | undefined;
	if (quota.ok && quota.data.limitMib !== null) {
		const projected = quota.data.usedMib + input.sizeBytes / (1024 * 1024);
		const over = Math.round((projected - quota.data.limitMib) * 10) / 10;
		if (over > 0) {
			if (quota.data.enforced) {
				// The route emits `entitlement.denied` — a RAISE inside Postgres would roll back that
				// telemetry row, so the app layer owns it (Decision #58).
				return {
					ok: false,
					status: 422,
					message: `This upload is ${over} MB over your storage allowance.`,
					errors: { quota: `Over by ${over} MB.` },
				};
			}
			note = `This upload takes you ${over} MB past your storage allowance.`;
		}
	}

	const [verdict] = await dedupVerdicts(actor, {
		fingerprints: [input.fingerprint ?? {
			// An insecure context has no `crypto.subtle`, so a browser may genuinely be unable to hash:
			// that costs the duplicate prompt, never the upload. No stored row carries this digest.
			algo: "sha-256",
			hash: "0".repeat(64),
			sizeBytes: input.sizeBytes,
			sampled: false,
		}],
		folderId: input.folderId,
		names: [input.name],
	}, owner);

	const assetId = crypto.randomUUID();
	const ext = (/\.([a-z0-9]{1,8})$/i.exec(input.name)?.[1] ?? "bin").toLowerCase();
	const location = quarantineLocation(actor.userId, assetId, objectName(input.name, ext));
	const { error } = await db.from("items").insert({
		id: assetId,
		owner_user_id: actor.userId,
		owner_type: owner.ownerType,
		owner_entity_id: owner.ownerType === "user" ? null : owner.ownerId,
		folder_id: input.folderId ?? null,
		bucket_id: location.bucket,
		storage_path: location.path,
		display_name: input.name,
		original_name: input.name,
		mime_type: input.mimeType,
		size_bytes: input.sizeBytes,
		category: describeFile(input.name, input.mimeType).category,
		content_hash: input.fingerprint?.hash ?? null,
		hash_algo: input.fingerprint?.algo ?? null,
		hash_sampled: input.fingerprint?.sampled ?? false,
		status: "pending_upload",
		visibility: input.visibility,
		source: "supabase",
		purpose: "library",
	});
	if (error) {
		if (error.code === "42501") return { ok: false, status: 403, message: DENIED_OWNER };
		throw new Error(`files.items insert failed: ${error.message}`);
	}

	const signed = await signedUploadUrl(location.bucket, location.path);
	const endpoint = saleOriginal ? resumableUploadEndpoint() : null;
	if (!signed || (saleOriginal && !endpoint)) {
		await markUpload(assetId, "error");
		return { ok: false, status: 503, message: UNAVAILABLE };
	}
	return {
		ok: true,
		status: 201,
		message: note,
		data: {
			assetId,
			bucket: "quarantine",
			path: location.path,
			signedUrl: signed.url,
			expiresAt: signed.expiresAt,
			headers: { "content-type": input.mimeType || "application/octet-stream", "x-upsert": "false" },
			dedup: verdict ?? ({ verdict: "new", existing: null } satisfies DedupVerdict),
			...(saleOriginal && endpoint
				? {
					resumable: {
						endpoint,
						token: signed.token,
						chunkBytes: SALE_ORIGINAL_UPLOAD_CHUNK_BYTES,
					},
				}
				: {}),
		},
	};
}

// #endregion

// #region Complete

interface PendingRow {
	id: string;
	owner_type: string;
	owner_user_id: string;
	owner_entity_id: string | null;
	bucket_id: string;
	storage_path: string;
	/** Set when another pipeline declared the row (`contact`, Decision #276) — never finished here. */
	target_bucket: string | null;
	display_name: string;
	mime_type: string;
	size_bytes: number | string;
	status: string;
	purpose: string;
}

/**
 * Finish an upload the caller declared. Idempotent for a caller retrying after a lost response: an
 * upload already `uploaded` answers with the finished asset rather than processing it twice.
 *
 * `input.metadata` is the browser's reading of the bytes (a video's duration and poster, a PDF's page
 * count) — kept only where the server has no reading of its own, and never trusted for anything a read
 * decision rests on.
 */
export async function completeUpload(actor: Actor, input: UploadComplete): Promise<Result<AssetItem>> {
	const mine = await getUserClient(actor.accessToken).schema("files").from("items")
		.select("id, owner_type, owner_user_id, owner_entity_id, bucket_id, storage_path, target_bucket, display_name, mime_type, size_bytes, status, purpose")
		.eq("id", input.assetId).eq("owner_user_id", actor.userId).maybeSingle();
	if (mine.error && mine.error.code !== "22P02") throw new Error(`files.items read failed: ${mine.error.message}`);
	const row = mine.data as PendingRow | null;
	// A row another pipeline declared (`target_bucket`, e.g. a /contact attachment) is that pipeline's to finish.
	if (!row || row.purpose !== "library" || row.target_bucket) {
		return { ok: false, status: 404, message: "That upload could not be found." };
	}
	if (row.status === "uploaded") {
		const done = await readAsset(actor, row.id);
		return done ? { ok: true, data: done } : { ok: false, status: 404, message: "That upload could not be found." };
	}
	if (row.status !== "pending_upload" || row.bucket_id !== "quarantine") {
		return { ok: false, status: 409, message: "This upload can't be finished. Upload the file again." };
	}

	const service = getServiceClient().schema("files");
	const claim = await service.from("items")
		.update({ status: "scanning", updated_at: new Date().toISOString() })
		.eq("id", row.id).eq("status", "pending_upload").select("id");
	if (claim.error) throw new Error(`files.items claim failed: ${claim.error.message}`);
	if (!claim.data || claim.data.length === 0) {
		return { ok: false, status: 409, message: "This upload is already being processed." };
	}

	const written: Array<{ bucket: string; path: string }> = [];
	try {
		// The size storage holds, before anything is read: only a file within the library's limit is ever
		// read into memory.
		const size = await storedObjectSize("quarantine", row.storage_path);
		if (!size) {
			await markUpload(row.id, "error");
			return {
				ok: false,
				status: 422,
				message: "The file didn't finish uploading. Try again.",
				errors: { file: "missing" },
			};
		}
		const owner = ownerOf(row);
		if (size > LIBRARY_UPLOAD_MAX_BYTES) {
			return await completeLarge(actor, row, owner, size, input);
		}
		const bytes = await downloadObject("quarantine", row.storage_path);
		if (!bytes || bytes.byteLength === 0) {
			await markUpload(row.id, "error");
			return { ok: false, status: 422, message: "The file didn't finish uploading. Try again.", errors: { file: "missing" } };
		}

		const admission = await admitUpload({
			policy: input.purpose === "intake" ? INTAKE : LIBRARY_ANY,
			bytes,
			rowId: row.id,
			displayName: row.display_name,
			declaredMime: row.mime_type,
			clientMetadata: input.metadata ?? undefined,
			malwareOverride: actor.malwareOverride,
		});
		if (admission.kind !== "admitted") {
			const settled = await settleAdmission(row, admission);
			return { ok: false, ...settled };
		}
		const { mime, stored, decoded } = admission;
		const destination = destinationFor(
			owner,
			row.owner_user_id,
			row.id,
			objectName(row.display_name, admission.ext),
		);

		let tiers: Awaited<ReturnType<typeof writeTiers>> = [];
		if (decoded) {
			const tierPaths: string[] = [];
			tiers = await writeTiers(
				destination.bucket,
				destination.path,
				decoded.tiers,
				tierPaths,
				false,
			);
			for (const p of tierPaths) written.push({ bucket: destination.bucket, path: p });
		}

		if (
			!await uploadObject(
				destination.bucket,
				destination.path,
				stored,
				admission.inert ? "text/plain" : mime,
			)
		) {
			throw new Error("storage refused the original");
		}
		written.push({ bucket: destination.bucket, path: destination.path });

		const update: Record<string, unknown> = {
			bucket_id: destination.bucket,
			storage_path: destination.path,
			mime_type: mime,
			size_bytes: stored.byteLength,
			category: describeFile(row.display_name, mime).category,
			// The server's own digest of the WHOLE file replaces the client's hint — it is what a later
			// duplicate check can actually rely on.
			content_hash: await sha256Hex(stored),
			hash_algo: "sha-256",
			hash_sampled: false,
			status: "uploaded",
			// Always the server's envelope: whatever the client declared with the row never survives.
			metadata: admission.metadata,
			updated_at: new Date().toISOString(),
		};
		const promoted = await service.from("items").update(update).eq("id", row.id);
		if (promoted.error) throw new Error(promoted.error.message);

		if (tiers.length > 0) {
			const variants = await service.from("item_variants").upsert(
				tiers.map((t) => ({
					item_id: row.id,
					tier: t.tier,
					bucket_id: destination.bucket,
					storage_path: t.path,
					mime_type: "image/webp",
					width: t.width,
					height: t.height,
					size_bytes: t.size,
				})),
				{ onConflict: "item_id,tier" },
			);
			if (variants.error) throw new Error(variants.error.message);
		}

		await removeObjects("quarantine", [row.storage_path]);
		const asset = await readAsset(actor, row.id);
		return asset
			? { ok: true, data: asset, message: "Upload complete." }
			: { ok: false, status: 503, message: UNAVAILABLE };
	} catch (error) {
		for (const bucket of new Set(written.map((w) => w.bucket))) {
			await removeObjects(bucket, written.filter((w) => w.bucket === bucket).map((w) => w.path));
		}
		// Storage failed, not the file: put the row back so a retry can finish it.
		await markUpload(row.id, "pending_upload");
		console.error("[files:upload-complete]", error instanceof Error ? error.message : error);
		return { ok: false, status: 503, message: UNAVAILABLE };
	}
}

// #endregion

// #region A large file to sell (MARKETPLACE SC9 phase 2, Decision #659)

/**
 * Finish an upload larger than the library's limit: only a file declared to be sold may be, up to the
 * sale ceiling. It is checked in the background (`large-uploads.ts`) and answered `202` with the row
 * as it stands (`scanning`); the caller asks {@link uploadStatus} how it ended.
 */
async function completeLarge(
	actor: Actor,
	row: PendingRow,
	owner: FilesOwner,
	size: number,
	input: UploadComplete,
): Promise<Result<AssetItem>> {
	const saleOriginal = input.purpose === "sale_original";
	const cap = saleOriginal ? await saleOriginalCeiling() : LIBRARY_UPLOAD_MAX_BYTES;
	if (!saleOriginal || size > cap) {
		await removeObjects("quarantine", [row.storage_path]);
		await markUpload(row.id, "error");
		return {
			ok: false,
			status: 422,
			message: `This file is larger than ${mib(cap)}.`,
			errors: { file: "too_large" },
		};
	}
	const ext = (/\.([a-z0-9]{1,8})$/i.exec(row.display_name)?.[1] ?? "bin").toLowerCase();
	const destination = destinationFor(
		owner,
		row.owner_user_id,
		row.id,
		objectName(row.display_name, ext),
	);
	void admitLargeUpload(
		{ id: row.id, storage_path: row.storage_path, display_name: row.display_name, size },
		destination,
		{ malwareOverride: actor.malwareOverride },
	);
	const pending = await readAsset(actor, row.id).catch(() => null);
	return pending
		? { ok: true, status: 202, data: pending, message: LARGE_UPLOAD_CHECKING }
		: { ok: false, status: 503, message: UNAVAILABLE };
}

/** The uploader's sentence for an upload that stopped without saying why. */
const STOPPED = "This file couldn't be uploaded. Upload it again.";

/**
 * Where one of the caller's own uploads stands: a large file's background check, or any upload. The
 * row is read under the caller's JWT, so another person's upload is "not found".
 */
export async function uploadStatus(actor: Actor, assetId: string): Promise<Result<UploadStatus>> {
	const mine = await getUserClient(actor.accessToken).schema("files").from("items")
		.select("id, status, metadata, purpose, target_bucket")
		.eq("id", assetId).eq("owner_user_id", actor.userId).is("deleted_at", null).maybeSingle();
	if (mine.error && mine.error.code !== "22P02") {
		throw new Error(`files.items read failed: ${mine.error.message}`);
	}
	const row = mine.data as
		| {
			id: string;
			status: FileStatus;
			metadata: AssetMetadata | null;
			purpose: string;
			target_bucket: string | null;
		}
		| null;
	if (!row || row.purpose !== "library" || row.target_bucket) {
		return { ok: false, status: 404, message: "That upload could not be found." };
	}
	const note = row.metadata?.notes?.[0] ?? null;
	const message = row.status === "error" || row.status === "quarantined"
		? note ?? STOPPED
		: row.status === "pending_upload"
		? note
		: null;
	const asset = row.status === "uploaded" ? await readAsset(actor, row.id) : null;
	return { ok: true, data: { assetId: row.id, status: row.status, message, asset } };
}

// #endregion
