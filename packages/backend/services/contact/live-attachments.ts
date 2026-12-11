import {
	type ContactAttachment,
	type ContactAttachmentDiscarded,
	type ContactAttachmentInit,
	type ContactAttachmentSweep,
	type ContactAttachmentTicket,
} from "@projective/types/contact";
import {
	contactLocation,
	describeFile,
	type MalwareOverride,
	quarantineLocation,
} from "@projective/types/files";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { getServiceClient, getUserClient } from "../../core/supabase.ts";
import {
	downloadObject,
	removeObjects,
	signedUploadUrl,
	uploadObject,
} from "../../core/storage-signed.ts";
import { objectName } from "../media/library.ts";
import { admitUpload, CONTACT, markUpload, settleAdmission } from "../files/admission.ts";
import { declarationRoom, TOO_MANY_PENDING } from "../files/declarations.ts";

/**
 * live-attachments — a `/contact` request's files, through the files upload pipeline (Decision #276).
 *
 * The same three steps as `/files` (`services/files/live-uploads.ts`), with a different destination:
 *
 *  1. {@link initContactUpload} records a `pending_upload` row in `quarantine` under the caller's OWN
 *     session — the items policy and `files.fn_guard_pipeline_columns` hold exactly as for a library
 *     upload — marked `target_bucket = 'contact'` so only this pipeline will finish it (the library's
 *     `completeUpload` refuses a row with a target bucket), and mints a signed, single-object upload
 *     URL. The bytes never pass through an application request.
 *  2. The browser PUTs the file straight to storage, reporting byte progress.
 *  3. {@link completeContactUpload} claims the row (`pending_upload → scanning`, so two completes
 *     cannot both run), reads the stored bytes, decides what they really are
 *     (`classifyContactBytes`: a program or a web page is refused as hostile and the row parked
 *     `quarantined`; a type the bucket does not take, or bytes with no recognisable format, are
 *     refused as `error`), digests them in full, and promotes the original into
 *     `contact/{userId}/{assetId}/…` with `purpose = 'contact'` — only then `uploaded`, and only then
 *     linkable by `ops.submit_contact_request`. A refused file's bytes are never kept; a picture the
 *     known-image match holds (T&S H1) keeps them in quarantine for preservation, which the sweep and
 *     Remove below leave alone, and its sender sees the same refusal as any other.
 *
 * The promotion runs as the service role (it writes the columns the pipeline guard withholds from a
 * client) and is reached only after the caller's session has proved the row is theirs. "Checking" is
 * the byte sniff, the type rule above and the malware scan on the safety node
 * (`files/malware-scan.ts`, T&S SN1), as for every upload on the platform: an infected file is
 * refused as hostile, and a scan that could not run leaves the row `pending_upload` behind a 503.
 *
 * A file that is never sent does not linger. {@link discardContactUpload} is Remove: the caller's
 * session soft-deletes their own unsent row (`ops.discard_contact_attachment`) and the service role
 * deletes its bytes. {@link sweepContactUploads} is the hourly job for the rest (a form closed with
 * files on it): `ops.fn_claim_stale_contact_attachments` soft-deletes the batch and the bytes are
 * deleted the same way — through the Storage API, because storage objects cannot be deleted from SQL.
 */

type Actor = { userId: string; accessToken: string; malwareOverride?: MalwareOverride };

const UNAVAILABLE = "Attachments are unavailable right now. Try again in a moment.";
const NOT_FOUND = "That attachment could not be found. Attach the file again.";

// #region Init
/** Declare a contact attachment and answer with where to PUT its bytes. */
export async function initContactUpload(
	actor: Actor,
	input: ContactAttachmentInit,
): Promise<ServiceResult<ContactAttachmentTicket>> {
	// A person may have only so many uploads waiting to finish (T&S SN2, SEC V6).
	const room = await declarationRoom(actor.accessToken, actor.userId);
	if (!room.ok) {
		return fail(429, { message: TOO_MANY_PENDING, errors: { file: "too_many_pending" } });
	}
	const assetId = crypto.randomUUID();
	const ext = (/\.([a-z0-9]{1,8})$/i.exec(input.name)?.[1] ?? "bin").toLowerCase();
	const location = quarantineLocation(actor.userId, assetId, objectName(input.name, ext));
	const { error } = await getUserClient(actor.accessToken).schema("files").from("items").insert({
		id: assetId,
		owner_user_id: actor.userId,
		owner_type: "user",
		owner_entity_id: null,
		folder_id: null,
		bucket_id: location.bucket,
		storage_path: location.path,
		target_bucket: "contact",
		display_name: input.name,
		original_name: input.name,
		mime_type: input.mimeType,
		size_bytes: input.sizeBytes,
		category: describeFile(input.name, input.mimeType).category,
		status: "pending_upload",
		visibility: "private",
		source: "supabase",
		purpose: "library",
	});
	if (error) {
		if (error.code === "42501") return fail(401, { message: "Sign in to attach files." });
		console.error("[contact:attachment-init]", error.message);
		return fail(503, { message: UNAVAILABLE, details: { code: error.code ?? null } });
	}

	const signed = await signedUploadUrl(location.bucket, location.path);
	if (!signed) {
		await markUpload(assetId, "error");
		return fail(503, { message: UNAVAILABLE });
	}
	return ok({
		attachmentId: assetId,
		signedUrl: signed.url,
		headers: { "content-type": input.mimeType || "application/octet-stream", "x-upsert": "false" },
		expiresAt: signed.expiresAt,
	}, { status: 201 });
}
// #endregion

// #region Complete
interface PendingRow {
	id: string;
	owner_user_id: string;
	bucket_id: string;
	storage_path: string;
	target_bucket: string | null;
	display_name: string;
	mime_type: string;
	size_bytes: number | string;
	status: string;
	purpose: string;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", bytes as unknown as ArrayBuffer);
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function asAttachment(
	row: Pick<PendingRow, "id" | "display_name" | "mime_type" | "size_bytes">,
): ContactAttachment {
	return {
		id: row.id,
		name: row.display_name,
		mimeType: row.mime_type,
		sizeBytes: Number(row.size_bytes),
	};
}

/**
 * Inspect and admit an attachment the caller declared. Idempotent for a retry after a lost response:
 * an attachment already admitted answers as it is rather than being processed twice.
 */
export async function completeContactUpload(
	actor: Actor,
	attachmentId: string,
): Promise<ServiceResult<ContactAttachment>> {
	const mine = await getUserClient(actor.accessToken).schema("files").from("items")
		.select(
			"id, owner_user_id, bucket_id, storage_path, target_bucket, display_name, mime_type, size_bytes, status, purpose",
		)
		.eq("id", attachmentId).eq("owner_user_id", actor.userId).maybeSingle();
	if (mine.error && mine.error.code !== "22P02") {
		console.error("[contact:attachment-complete]", mine.error.message);
		return fail(503, { message: UNAVAILABLE });
	}
	const row = mine.data as PendingRow | null;
	if (!row) return fail(404, { message: NOT_FOUND });
	if (row.purpose === "contact" && row.status === "uploaded") {
		return ok(asAttachment(row), { message: "Attachment ready." });
	}
	if (row.target_bucket !== "contact" || row.purpose !== "library") {
		return fail(404, { message: NOT_FOUND });
	}
	if (row.status !== "pending_upload" || row.bucket_id !== "quarantine") {
		return fail(409, { message: "This file can't be finished. Attach it again." });
	}

	const service = getServiceClient().schema("files");
	const claim = await service.from("items")
		.update({ status: "scanning", updated_at: new Date().toISOString() })
		.eq("id", row.id).eq("status", "pending_upload").select("id");
	if (claim.error) {
		console.error("[contact:attachment-claim]", claim.error.message);
		return fail(503, { message: UNAVAILABLE });
	}
	if (!claim.data || claim.data.length === 0) {
		return fail(409, { message: "This file is already being checked." });
	}

	let written: string | null = null;
	try {
		const bytes = await downloadObject("quarantine", row.storage_path);
		if (!bytes || bytes.byteLength === 0) {
			await markUpload(row.id, "error");
			return fail(422, {
				message: "The file didn't finish uploading. Try again.",
				errors: { file: "missing" },
			});
		}
		const admission = await admitUpload({
			policy: CONTACT,
			bytes,
			rowId: row.id,
			displayName: row.display_name,
			declaredMime: row.mime_type,
			malwareOverride: actor.malwareOverride,
		});
		if (admission.kind !== "admitted") {
			const settled = await settleAdmission(row, admission);
			return fail(settled.status, {
				message: settled.message,
				...(settled.errors ? { errors: settled.errors } : {}),
			});
		}
		const verdict = { mime: admission.mime };
		const ext = admission.ext;
		const destination = contactLocation(
			row.owner_user_id,
			row.id,
			objectName(row.display_name, ext),
		);
		if (!await uploadObject(destination.bucket, destination.path, bytes, verdict.mime)) {
			throw new Error("storage refused the original");
		}
		written = destination.path;

		const promoted = await service.from("items").update({
			bucket_id: destination.bucket,
			storage_path: destination.path,
			target_bucket: null,
			mime_type: verdict.mime,
			size_bytes: bytes.byteLength,
			category: describeFile(row.display_name, verdict.mime).category,
			content_hash: await sha256Hex(bytes),
			hash_algo: "sha-256",
			hash_sampled: false,
			status: "uploaded",
			purpose: "contact",
			// Always the server's envelope: whatever the client declared with the row never survives.
			metadata: admission.metadata,
			updated_at: new Date().toISOString(),
		}).eq("id", row.id);
		if (promoted.error) throw new Error(promoted.error.message);

		await removeObjects("quarantine", [row.storage_path]);
		return ok(
			asAttachment({
				id: row.id,
				display_name: row.display_name,
				mime_type: verdict.mime,
				size_bytes: bytes.byteLength,
			}),
			{ message: "Attachment ready." },
		);
	} catch (error) {
		if (written) await removeObjects("contact", [written]);
		// Storage failed, not the file: put the row back so a retry can finish it.
		await markUpload(row.id, "pending_upload");
		console.error("[contact:attachment-complete]", error instanceof Error ? error.message : error);
		return fail(503, { message: UNAVAILABLE });
	}
}
// #endregion

// #region Remove + sweep
/** Delete objects through the Storage API, reporting how many could not be deleted. */
async function deleteObjects(
	objects: ReadonlyArray<{ bucket: string; path: string }>,
): Promise<number> {
	const byBucket = new Map<string, string[]>();
	for (const o of objects) {
		if (!o.bucket || !o.path) continue;
		byBucket.set(o.bucket, [...(byBucket.get(o.bucket) ?? []), o.path]);
	}
	let failed = 0;
	for (const [bucket, paths] of byBucket) {
		try {
			const { error } = await getServiceClient().storage.from(bucket).remove(paths);
			if (error) {
				failed += paths.length;
				console.error("[contact:attachment-delete]", bucket, error.message);
			}
		} catch (error) {
			failed += paths.length;
			console.error(
				"[contact:attachment-delete]",
				bucket,
				error instanceof Error ? error.message : error,
			);
		}
	}
	return failed;
}

/**
 * Remove: take back the caller's own unsent attachment. Their session soft-deletes the row (the
 * function refuses anything that is not theirs, already sent, or mid-check), then its bytes are
 * deleted. A file still uploading is removed the same way (its quarantine object, if any landed).
 */
export async function discardContactUpload(
	actor: Actor,
	attachmentId: string,
): Promise<ServiceResult<ContactAttachmentDiscarded>> {
	const { data, error } = await getUserClient(actor.accessToken).schema("ops").rpc(
		"discard_contact_attachment",
		{ p_file_id: attachmentId },
	);
	if (error) {
		if (error.code === "P0002" || error.code === "22P02") {
			return fail(404, { message: "That attachment is already gone, or was sent with a request." });
		}
		if (error.code === "55006") {
			return fail(409, { message: "This file is being checked. Remove it in a moment." });
		}
		if (error.code === "42501") return fail(401, { message: "Sign in to remove an attachment." });
		console.error("[contact:attachment-discard]", error.message);
		return fail(503, { message: UNAVAILABLE });
	}
	const row = data as { id?: string; bucket_id?: string; storage_path?: string } | null;
	if (row?.bucket_id && row.storage_path) {
		await deleteObjects([{ bucket: row.bucket_id, path: row.storage_path }]);
	}
	return ok({ id: attachmentId }, { message: "Attachment removed." });
}

/** The sweep's window: an unsent attachment older than this is abandoned. */
export const CONTACT_SWEEP_AFTER = "6 hours";

/**
 * The hourly sweep (`contact-attachment-sweep`): claim up to `limit` abandoned contact uploads (the
 * claim soft-deletes them, skipping any a submission or a Remove holds) and delete their bytes.
 * Answers how many were claimed and how many objects could not be deleted (logged; their rows are
 * already gone from every reader).
 */
export async function sweepContactUploads(
	limit: number,
): Promise<ServiceResult<ContactAttachmentSweep>> {
	const { data, error } = await getServiceClient().schema("ops").rpc(
		"fn_claim_stale_contact_attachments",
		{ p_older_than: CONTACT_SWEEP_AFTER, p_limit: limit },
	);
	if (error) {
		console.error("[contact:attachment-sweep]", error.message);
		return fail(503, { message: "The attachment sweep could not run." });
	}
	const rows = (data ?? []) as Array<{ file_id: string; bucket: string; object_path: string }>;
	const failed = await deleteObjects(rows.map((r) => ({ bucket: r.bucket, path: r.object_path })));
	return ok({ claimed: rows.length, failed });
}
// #endregion
