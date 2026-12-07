import { FilesService } from "@features/files/core/FilesService.ts";
import { putToTicket } from "@features/files/core/MediaService.ts";

/**
 * credential-upload — the certificate a member keeps with a certification row (Decision #694 (D)):
 * their own proof, uploaded the way every library file is (declare it at `/api/files/upload-init`,
 * PUT the bytes to the signed ticket, finish it at `/api/files/upload-complete`) into their own
 * library at the Private tier, through the ordinary library admission policy. Nothing makes it
 * public: the profile read shows it to its owner alone, and a visitor never learns it exists.
 *
 * Client-safe: it only fetches `/api/files/*`.
 */

// #region Rules

/** What the picker offers: a PDF or a photo/scan of the certificate. */
export const CREDENTIAL_ACCEPT = ".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg";

/** The largest certificate accepted: a scan, not a portfolio. */
export const CREDENTIAL_MAX_BYTES = 10 * 1024 * 1024;

const ALLOWED = /\.(pdf|png|jpe?g)$/i;

/** Why a picked file cannot be a certificate, or null when it can. */
export function credentialFileProblem(file: { name: string; size: number }): string | null {
	if (!ALLOWED.test(file.name)) return "Attach a PDF, PNG or JPG.";
	if (file.size <= 0) return "This file is empty.";
	if (file.size > CREDENTIAL_MAX_BYTES) return "Attach a file under 10 MB.";
	return null;
}
// #endregion

// #region Upload

/** A finished certificate file, or why it could not be uploaded. */
export type CredentialUpload =
	| { ok: true; fileId: string; name: string; mimeType: string }
	| { ok: false; message: string };

/** Upload one certificate into the owner's private library, reporting progress from 0 to 1. */
export async function uploadCredentialFile(
	file: File,
	ownerId: string,
	onProgress?: (fraction: number) => void,
): Promise<CredentialUpload> {
	const problem = credentialFileProblem(file);
	if (problem) return { ok: false, message: problem };
	const mimeType = file.type ||
		(/\.pdf$/i.test(file.name) ? "application/pdf" : "application/octet-stream");
	const ticket = await FilesService.uploadInit({
		name: file.name.slice(0, 200) || "certificate",
		mimeType,
		sizeBytes: file.size,
		fingerprint: null,
		folderId: null,
		ownerType: "user",
		ownerId,
		visibility: "private",
	});
	if (!ticket.ok || !ticket.data) {
		return { ok: false, message: ticket.message ?? "This file couldn't be uploaded." };
	}
	// The same bytes already in the library: keep that file rather than store a second copy.
	if (ticket.data.dedup.verdict === "exact_duplicate" && ticket.data.dedup.existing) {
		onProgress?.(1);
		return { ok: true, fileId: ticket.data.dedup.existing.id, name: file.name, mimeType };
	}
	const landed = await putToTicket(ticket.data, file, onProgress);
	if (!landed) return { ok: false, message: "The upload was interrupted. Try again." };
	const done = await FilesService.uploadComplete({
		assetId: ticket.data.assetId,
		etag: null,
		metadata: null,
	});
	if (!done.ok || !done.data) {
		return { ok: false, message: done.message ?? "This file couldn't be uploaded." };
	}
	return { ok: true, fileId: done.data.id, name: done.data.name ?? file.name, mimeType };
}
// #endregion
