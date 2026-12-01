import { FilesService } from "@features/files/core/FilesService.ts";
import { putToTicket } from "@features/files/core/MediaService.ts";

/**
 * intake-upload — one file a buyer gives as an answer, uploaded the way every library file is
 * (MARKETPLACE SC13, Decisions #639 (1), #648 (1a′)): declare it (`/api/files/upload-init`), PUT the
 * bytes to the signed ticket, finish it (`/api/files/upload-complete`). `purpose: "intake"` tells the
 * server to file it in the buyer's own library at the Link tier, no share link minted, and to admit
 * it through the `intake` policy (pictures, PDF, text, Office, ZIP; 10 MB). The seller is granted it
 * only when the answer reaches them; until then it is the buyer's alone.
 *
 * Client-safe: it only fetches `/api/files/*`.
 */

/** A finished answer file, or why it could not be uploaded. */
export type IntakeUpload =
	| { ok: true; fileId: string; name: string }
	| { ok: false; message: string };

/** Upload one file for a buyer question, reporting progress from 0 to 1. */
export async function uploadIntakeFile(
	file: File,
	onProgress?: (fraction: number) => void,
): Promise<IntakeUpload> {
	const ticket = await FilesService.uploadInit({
		name: file.name.slice(0, 200) || "file",
		mimeType: file.type || "application/octet-stream",
		sizeBytes: file.size,
		fingerprint: null,
		folderId: null,
		// The server files an answer's upload under the signed-in buyer whatever is declared here.
		ownerType: "user",
		ownerId: "me",
		visibility: "link",
		purpose: "intake",
	});
	if (!ticket.ok || !ticket.data) {
		return { ok: false, message: ticket.message ?? "This file couldn't be uploaded." };
	}
	const landed = await putToTicket(ticket.data, file, onProgress);
	if (!landed) return { ok: false, message: "The upload was interrupted. Try again." };
	const done = await FilesService.uploadComplete({
		assetId: ticket.data.assetId,
		etag: null,
		purpose: "intake",
	});
	if (!done.ok || !done.data) {
		return { ok: false, message: done.message ?? "This file couldn't be uploaded." };
	}
	return { ok: true, fileId: ticket.data.assetId, name: done.data.name ?? file.name };
}
