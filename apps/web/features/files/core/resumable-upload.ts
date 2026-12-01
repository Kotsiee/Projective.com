import type {
	AssetItem,
	AssetOwnerType,
	ContentFingerprint,
	UploadTicket,
} from "../types/file-types.ts";
import { FilesService } from "./FilesService.ts";

/**
 * resumable-upload — a file to sell, sent to storage resumably (MARKETPLACE SC9 phase 2, Decision #659;
 * ASSET_DELIVERY_ARCHITECTURE.md §8.4).
 *
 * The same handshake as every upload (init → bytes → complete), with the bytes sent over TUS 1.0.0 in
 * the 6 MB chunks Supabase requires: init declares the upload with `purpose: "sale_original"` and its
 * ticket carries `resumable` (the signed endpoint and token: no user JWT, since an island holds none).
 * The upload is created once, then each chunk is a `PATCH` at the offset storage confirmed last.
 *
 * **Resuming.** When a chunk fails (the connection dropped, the tab slept) the next attempt asks the
 * upload's URL for its offset (`HEAD`) and carries on from there. The upload's URL, ticket and asset id
 * are kept in `localStorage` by the file's identity (name, size, last modified), so choosing the same
 * file again after a reload resumes it too, until the signed token expires (two hours).
 *
 * **Finishing.** Complete answers the finished file for one within the library's 50 MB, or `202` for
 * a larger one, which the server checks in the background: {@link waitForCheck} asks
 * `GET /api/files/upload-status` until it is done.
 */

// #region Types
/** How far an upload has got. */
export interface UploadProgress {
	sent: number;
	total: number;
}

/** How an upload to sell ended. */
export type SellUploadOutcome =
	| { kind: "done"; asset: AssetItem }
	| { kind: "checking"; assetId: string; message: string | null }
	| { kind: "failed"; message: string; resumable: boolean }
	| { kind: "cancelled" };

/** Where and how to upload. */
export interface SellUploadOptions {
	ownerType: AssetOwnerType;
	ownerId: string;
	folderId?: string | null;
	signal?: AbortSignal;
	onProgress?: (progress: UploadProgress) => void;
	fingerprintOf?: (file: File) => Promise<ContentFingerprint | null>;
	/** Seams for a test. */
	store?: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
	fetcher?: typeof fetch;
	/** Attempts per chunk before the upload stops and waits for the seller to resume it. */
	attempts?: number;
}

/** What is kept between attempts, by the file's identity. */
interface Saved {
	assetId: string;
	location: string | null;
	ticket: UploadTicket;
}
// #endregion

// #region Keeping an upload
const SAVE_PREFIX = "pj.upload.sell:";

/** The key a file's upload is kept under: what identifies the same file chosen again. */
export function uploadKey(
	file: Pick<File, "name" | "size" | "lastModified">,
	ownerId: string,
): string {
	return `${SAVE_PREFIX}${ownerId}:${file.size}:${file.lastModified}:${file.name}`;
}

function defaultStore(): SellUploadOptions["store"] {
	try {
		return globalThis.localStorage ?? null;
	} catch {
		return null;
	}
}

function load(store: SellUploadOptions["store"], key: string): Saved | null {
	try {
		const raw = store?.getItem(key);
		if (!raw) return null;
		const saved = JSON.parse(raw) as Saved;
		// A token past its expiry is refused by storage: start again.
		if (!saved.ticket?.resumable || Date.parse(saved.ticket.expiresAt) <= Date.now() + 60_000) {
			store?.removeItem(key);
			return null;
		}
		return saved;
	} catch {
		return null;
	}
}

function save(store: SellUploadOptions["store"], key: string, saved: Saved): void {
	try {
		store?.setItem(key, JSON.stringify(saved));
	} catch { /* a full or blocked store only costs resuming after a reload */ }
}

function forget(store: SellUploadOptions["store"], key: string): void {
	try {
		store?.removeItem(key);
	} catch { /* nothing to forget */ }
}

/** Whether a file has an upload that can resume (it was interrupted in this browser). */
export function hasResumableUpload(file: File, ownerId: string): boolean {
	return load(defaultStore(), uploadKey(file, ownerId)) !== null;
}
// #endregion

// #region TUS
const TUS = "1.0.0";

function base64(text: string): string {
	return btoa(String.fromCharCode(...new TextEncoder().encode(text)));
}

/** Create the upload; answers its URL. */
async function create(
	fetcher: typeof fetch,
	ticket: UploadTicket,
	file: File,
	signal?: AbortSignal,
): Promise<string | null> {
	const r = ticket.resumable!;
	const metadata = [
		`bucketName ${base64(ticket.bucket)}`,
		`objectName ${base64(ticket.path)}`,
		`contentType ${base64(ticket.headers["content-type"] ?? "application/octet-stream")}`,
	].join(",");
	const response = await fetcher(r.endpoint, {
		method: "POST",
		headers: {
			"tus-resumable": TUS,
			"upload-length": String(file.size),
			"upload-metadata": metadata,
			"x-signature": r.token,
			"x-upsert": "false",
		},
		signal,
	});
	await response.body?.cancel();
	if (response.status !== 201) return null;
	const location = response.headers.get("location");
	return location ? new URL(location, r.endpoint).href : null;
}

/** The offset storage holds for an upload, or `null` when it no longer knows it. */
async function offsetOf(
	fetcher: typeof fetch,
	location: string,
	token: string,
	signal?: AbortSignal,
): Promise<number | null> {
	const response = await fetcher(location, {
		method: "HEAD",
		headers: { "tus-resumable": TUS, "x-signature": token },
		signal,
	});
	if (response.status !== 200 && response.status !== 204) return null;
	const offset = Number(response.headers.get("upload-offset"));
	return Number.isSafeInteger(offset) && offset >= 0 ? offset : null;
}

/** Send one chunk at `offset`; answers the new offset, or `null` when it did not land. */
async function patch(
	fetcher: typeof fetch,
	location: string,
	token: string,
	chunk: Blob,
	offset: number,
	signal?: AbortSignal,
): Promise<number | null> {
	const response = await fetcher(location, {
		method: "PATCH",
		headers: {
			"tus-resumable": TUS,
			"upload-offset": String(offset),
			"content-type": "application/offset+octet-stream",
			"x-signature": token,
		},
		body: chunk,
		signal,
	});
	await response.body?.cancel();
	if (response.status !== 204 && response.status !== 200) return null;
	const next = Number(response.headers.get("upload-offset"));
	return Number.isSafeInteger(next) ? next : null;
}
// #endregion

// #region Uploading
const INTERRUPTED = "The upload was interrupted. Choose Resume to carry on from where it stopped.";

const delay = (ms: number, signal?: AbortSignal) =>
	new Promise<void>((resolve) => {
		const timer = setTimeout(resolve, ms);
		signal?.addEventListener("abort", () => {
			clearTimeout(timer);
			resolve();
		}, { once: true });
	});

/**
 * Upload `file` to sell: declare it (or pick up the upload kept for it), send what storage does not
 * yet hold, and finish it. Never throws.
 */
export async function uploadToSell(
	file: File,
	opts: SellUploadOptions,
): Promise<SellUploadOutcome> {
	const store = opts.store === undefined ? defaultStore() : opts.store;
	const fetcher = opts.fetcher ?? fetch.bind(globalThis);
	const attempts = opts.attempts ?? 4;
	const key = uploadKey(file, opts.ownerId);
	const signal = opts.signal;
	const progress = (sent: number) => opts.onProgress?.({ sent, total: file.size });

	try {
		let saved = load(store, key);
		if (!saved) {
			const fingerprint = await (opts.fingerprintOf?.(file) ?? Promise.resolve(null)).catch(() =>
				null
			);
			if (signal?.aborted) return { kind: "cancelled" };
			const init = await FilesService.uploadInit({
				name: file.name,
				mimeType: file.type || "application/octet-stream",
				sizeBytes: file.size,
				fingerprint,
				folderId: opts.folderId ?? null,
				ownerType: opts.ownerType,
				ownerId: opts.ownerId,
				visibility: "private",
				purpose: "sale_original",
			});
			if (!init.ok || !init.data?.resumable) {
				return {
					kind: "failed",
					message: init.message ?? "This upload could not be started.",
					resumable: false,
				};
			}
			saved = { assetId: init.data.assetId, location: null, ticket: init.data };
			save(store, key, saved);
		}
		const token = saved.ticket.resumable!.token;
		const chunkBytes = saved.ticket.resumable!.chunkBytes;

		let offset = 0;
		if (saved.location) {
			const known = await offsetOf(fetcher, saved.location, token, signal).catch(() => null);
			if (known === null) saved.location = null;
			else offset = known;
		}
		if (!saved.location) {
			saved.location = await create(fetcher, saved.ticket, file, signal);
			if (!saved.location) {
				forget(store, key);
				return {
					kind: "failed",
					message: "Storage wouldn't start this upload. Try again.",
					resumable: false,
				};
			}
			save(store, key, saved);
		}
		progress(offset);

		let failures = 0;
		while (offset < file.size) {
			if (signal?.aborted) return { kind: "cancelled" };
			const end = Math.min(offset + chunkBytes, file.size);
			const next = await patch(
				fetcher,
				saved.location,
				token,
				file.slice(offset, end),
				offset,
				signal,
			)
				.catch(() => null);
			if (next !== null && next > offset) {
				offset = next;
				failures = 0;
				progress(offset);
				continue;
			}
			if (signal?.aborted) return { kind: "cancelled" };
			failures++;
			if (failures >= attempts) return { kind: "failed", message: INTERRUPTED, resumable: true };
			await delay(1000 * 2 ** (failures - 1), signal);
			// Ask storage what it holds before sending again: a chunk may have landed without its answer.
			const known = await offsetOf(fetcher, saved.location, token, signal).catch(() => null);
			if (known !== null) offset = known;
		}

		const finished = await FilesService.uploadComplete({
			assetId: saved.assetId,
			etag: null,
			purpose: "sale_original",
		});
		if (!finished.ok || !finished.data) {
			// A check that could not run leaves the upload waiting with its bytes: resuming finishes it again.
			const after = await FilesService.uploadStatus(saved.assetId);
			const waiting = after.ok && after.data?.status === "pending_upload";
			if (!waiting) forget(store, key);
			return {
				kind: "failed",
				message: finished.message ?? "The file uploaded but couldn't be finished.",
				resumable: waiting,
			};
		}
		forget(store, key);
		return finished.data.status === "scanning"
			? { kind: "checking", assetId: saved.assetId, message: finished.message ?? null }
			: { kind: "done", asset: finished.data };
	} catch {
		if (signal?.aborted) return { kind: "cancelled" };
		return { kind: "failed", message: INTERRUPTED, resumable: true };
	}
}

/** How a background check ended. */
export type CheckOutcome =
	| { kind: "done"; asset: AssetItem }
	| { kind: "refused"; message: string }
	| { kind: "retry"; message: string }
	| { kind: "cancelled" };

/**
 * Wait for the background check of a large file to sell (`202` from complete): ask its status every
 * few seconds until it is admitted, refused, or back to be finished again.
 */
export async function waitForCheck(
	assetId: string,
	opts: { signal?: AbortSignal; intervalMs?: number; maxMs?: number } = {},
): Promise<CheckOutcome> {
	const started = Date.now();
	const interval = opts.intervalMs ?? 3000;
	const maxMs = opts.maxMs ?? 30 * 60 * 1000;
	while (Date.now() - started < maxMs) {
		if (opts.signal?.aborted) return { kind: "cancelled" };
		const status = await FilesService.uploadStatus(assetId);
		if (status.ok && status.data) {
			const s = status.data;
			if (s.status === "uploaded" && s.asset) return { kind: "done", asset: s.asset };
			if (s.status === "error" || s.status === "quarantined") {
				return { kind: "refused", message: s.message ?? "This file couldn't be uploaded." };
			}
			if (s.status === "pending_upload" && s.message) return { kind: "retry", message: s.message };
		}
		await delay(interval, opts.signal);
	}
	return {
		kind: "retry",
		message: "The check is taking longer than expected. Look for the file in your files.",
	};
}

/** Finish an upload whose check could not run, after it went back to waiting. */
export async function finishAgain(assetId: string): Promise<SellUploadOutcome> {
	const finished = await FilesService.uploadComplete({
		assetId,
		etag: null,
		purpose: "sale_original",
	});
	if (!finished.ok || !finished.data) {
		return {
			kind: "failed",
			message: finished.message ?? "The file couldn't be finished.",
			resumable: false,
		};
	}
	return finished.data.status === "scanning"
		? { kind: "checking", assetId, message: finished.message ?? null }
		: { kind: "done", asset: finished.data };
}
// #endregion
