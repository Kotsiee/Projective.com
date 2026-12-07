import { type AssetItem, mediaProxyHref } from "@projective/types/files";
import { PORTFOLIO_LIMITS, type WorkPieceMediaKind } from "@projective/types/profile";
import { FilesService } from "@web/features/files/core/FilesService.ts";
import { MediaService, putToTicket } from "@web/features/files/core/MediaService.ts";
import { extractMetadata } from "@web/features/files/core/media/extract.ts";
import { candidateFromAsset } from "@web/features/files/core/media/media-pick.ts";

/**
 * portfolio-upload — a file DROPPED on the owner's Selected work, or on the piece editor's grid, on
 * its way into their library (Decision #688), and a row PICKED from that library in the File Picker
 * (Decision #693), which is already there: {@link sortPicks} only decides which rows a piece holds.
 * Nothing here publishes anything: the file lands in the caller's private library exactly as the
 * File Picker would put it there, and the piece's save publishes it through the same screened path
 * as a file picked from the library.
 *
 * Pictures and videos go through the media pipeline's own upload (quarantine, malware scan, decode,
 * tiers; a video's poster is cut in the browser); a glTF model goes through the `/files` hub's
 * upload, because the media pipeline admits pictures and videos only.
 */

// #region What a file is

/** The picture formats the media pipeline decodes. */
const STILL_MIMES = /^image\/(png|jpeg|webp|gif|avif|heic|heif)$/i;

/** What a dropped file would become as a portfolio item, or `null` when a piece cannot hold it. */
export function itemKindOfFile(file: Pick<File, "name" | "type">): WorkPieceMediaKind | null {
	const name = file.name.toLowerCase();
	if (/\.(glb|gltf)$/.test(name) || /^model\/gltf(-binary|\+json)$/i.test(file.type)) {
		return "model";
	}
	if (file.type.startsWith("video/")) return "video";
	if (STILL_MIMES.test(file.type)) return "image";
	return null;
}

/** A drop, split into what the piece can take (in order, up to `room`) and what it cannot. */
export function sortDrop(
	files: readonly File[],
	room: number,
): { take: Array<{ file: File; kind: WorkPieceMediaKind }>; refused: string | null } {
	const take: Array<{ file: File; kind: WorkPieceMediaKind }> = [];
	let unsupported = 0;
	let tooBig = 0;
	let over = 0;
	for (const file of files) {
		const kind = itemKindOfFile(file);
		if (!kind) {
			unsupported += 1;
			continue;
		}
		if (kind === "model" && file.size > PORTFOLIO_LIMITS.modelMb * 1024 * 1024) {
			tooBig += 1;
			continue;
		}
		if (take.length >= room) {
			over += 1;
			continue;
		}
		take.push({ file, kind });
	}
	const notes: string[] = [];
	if (unsupported) {
		notes.push(
			unsupported === 1
				? "That file isn't a picture, a video or a 3D model (.glb or .gltf)."
				: `${unsupported} files aren't pictures, videos or 3D models (.glb or .gltf).`,
		);
	}
	if (tooBig) notes.push(`A 3D model can be up to ${PORTFOLIO_LIMITS.modelMb} MB.`);
	if (over) notes.push(`A piece holds up to ${PORTFOLIO_LIMITS.items} items.`);
	return { take, refused: notes.length ? notes.join(" ") : null };
}

// #endregion

// #region Picked from the library

/** A library row a piece can hold, as the draft takes it. */
export interface PickedItem {
	kind: WorkPieceMediaKind;
	sourceAssetId: string;
	/** The still the card draws (a picture's rendition, a video's poster); `null` for a model. */
	preview: string | null;
	/** A video with no poster yet: the source the card draws its first frame from. */
	videoSrc?: string;
	label: string;
}

const NOT_A_PIECE_FILE = "That file isn't a picture, a video or a 3D model (.glb or .gltf).";
const FROM_A_DRIVE = "Files from a connected drive can't be used here. Upload the file instead.";
const STILL_PROCESSING = "That file is still being processed. Choose it again in a moment.";

/**
 * What a library row the File Picker handed back becomes in a piece, or the sentence that says why
 * it cannot be one. A picture or a video must pass the showcase's own test (`candidateFromAsset`: on
 * the platform's storage, done processing, of known size), so the piece editor and the showcase take
 * the same library; a 3D model is a glTF file within the model limit.
 */
export function itemOfAsset(asset: AssetItem): PickedItem | { refusal: string } {
	const sourceAssetId = asset.assetId ?? asset.id;
	const gltf = /\.(glb|gltf)$/i.test(asset.name);
	if (gltf || asset.category === "3D") {
		if (!gltf) return { refusal: "Choose a glTF model (.glb or .gltf)." };
		if (asset.source !== "supabase") return { refusal: FROM_A_DRIVE };
		if (asset.status !== "uploaded") return { refusal: STILL_PROCESSING };
		if (asset.sizeBytes > PORTFOLIO_LIMITS.modelMb * 1024 * 1024) {
			return { refusal: `A 3D model can be up to ${PORTFOLIO_LIMITS.modelMb} MB.` };
		}
		return { kind: "model", sourceAssetId, preview: null, label: asset.name };
	}
	if (asset.kind !== "image" && asset.kind !== "video") return { refusal: NOT_A_PIECE_FILE };
	const candidate = candidateFromAsset(asset, true);
	if ("refusal" in candidate) return candidate;
	if (candidate.kind === "image") {
		return {
			kind: "image",
			sourceAssetId,
			preview: mediaProxyHref(sourceAssetId, { tier: "md" }),
			label: asset.name,
		};
	}
	return {
		kind: "video",
		sourceAssetId,
		preview: asset.thumbnailUrl,
		videoSrc: asset.thumbnailUrl ? undefined : candidate.src,
		label: asset.name,
	};
}

/**
 * Library rows the File Picker handed back, split into what the piece takes (in the order picked,
 * up to `room`) and the sentence for the rest — the library counterpart of {@link sortDrop}.
 */
export function sortPicks(
	assets: readonly AssetItem[],
	room: number,
): { take: PickedItem[]; refused: string | null } {
	const take: PickedItem[] = [];
	const notes = new Set<string>();
	let over = 0;
	for (const asset of assets) {
		const item = itemOfAsset(asset);
		if ("refusal" in item) {
			notes.add(item.refusal);
			continue;
		}
		if (take.length >= room) {
			over += 1;
			continue;
		}
		take.push(item);
	}
	if (over) notes.add(`A piece holds up to ${PORTFOLIO_LIMITS.items} items.`);
	return { take, refused: notes.size ? [...notes].join(" ") : null };
}

// #endregion

// #region Upload

/** A file that reached the library: the asset a save publishes, and the still the tray draws. */
export type UploadedItem =
	| { ok: true; assetId: string; preview: string | null }
	| { ok: false; message: string };

/**
 * Put one dropped file into the caller's library. `onProgress` reports the PUT (0–1). Never throws:
 * a failure answers with the sentence the tray shows.
 */
export async function uploadPortfolioFile(
	file: File,
	kind: WorkPieceMediaKind,
	ownerId: string,
	onProgress: (fraction: number) => void,
): Promise<UploadedItem> {
	try {
		return kind === "model"
			? await uploadModel(file, ownerId, onProgress)
			: await uploadMedia(file, onProgress);
	} catch {
		return { ok: false, message: `${file.name} couldn't be uploaded. Try again.` };
	}
}

/**
 * Put one dropped picture or video into the caller's library through the media pipeline — the
 * showcase's drop uses it too (`showcase-drop.ts`). Never throws.
 */
export async function uploadLibraryMedia(
	file: File,
	onProgress: (fraction: number) => void,
): Promise<UploadedItem> {
	try {
		return await uploadMedia(file, onProgress);
	} catch {
		return { ok: false, message: `${file.name} couldn't be uploaded. Try again.` };
	}
}

async function uploadMedia(
	file: File,
	onProgress: (fraction: number) => void,
): Promise<UploadedItem> {
	const poster = file.type.startsWith("video/") ? extractMetadata(file) : null;
	const init = await MediaService.uploadInit({
		name: file.name,
		mimeType: file.type || "application/octet-stream",
		sizeBytes: file.size,
	});
	if (!init.ok || !init.data) {
		return { ok: false, message: init.message ?? "The upload couldn't start." };
	}
	if (!await putToTicket(init.data, file, onProgress)) {
		return { ok: false, message: "The upload didn't finish. Check your connection and try again." };
	}
	let posterDataUrl: string | null = null;
	let durationMs: number | null = null;
	if (poster) {
		const meta = await poster;
		if (meta.media.kind === "video") {
			posterDataUrl = meta.media.posterDataUrl;
			durationMs = meta.media.durationMs;
		}
	}
	const done = await MediaService.uploadComplete({
		assetId: init.data.assetId,
		posterDataUrl,
		durationMs,
	});
	if (!done.ok || !done.data) {
		return { ok: false, message: done.message ?? `${file.name} couldn't be used.` };
	}
	const asset = done.data;
	return { ok: true, assetId: asset.id, preview: asset.preview || asset.thumb || null };
}

async function uploadModel(
	file: File,
	ownerId: string,
	onProgress: (fraction: number) => void,
): Promise<UploadedItem> {
	const init = await FilesService.uploadInit({
		name: file.name,
		mimeType: file.type || (/\.gltf$/i.test(file.name) ? "model/gltf+json" : "model/gltf-binary"),
		sizeBytes: file.size,
		fingerprint: null,
		folderId: null,
		ownerType: "user",
		ownerId,
		visibility: "private",
	});
	if (!init.ok || !init.data) {
		return { ok: false, message: init.message ?? "The upload couldn't start." };
	}
	const ticket = init.data;
	if (ticket.dedup.verdict === "exact_duplicate" && ticket.dedup.existing) {
		onProgress(1);
		return { ok: true, assetId: ticket.dedup.existing.id, preview: null };
	}
	let etag: string | null = null;
	if (!ticket.signedUrl.startsWith("#")) {
		const put = await fetch(ticket.signedUrl, {
			method: "PUT",
			headers: ticket.headers,
			body: file,
		});
		if (!put.ok) {
			return {
				ok: false,
				message: "The upload didn't finish. Check your connection and try again.",
			};
		}
		etag = put.headers.get("etag");
	}
	onProgress(1);
	const done = await FilesService.uploadComplete({ assetId: ticket.assetId, etag, metadata: null });
	if (!done.ok || !done.data) {
		return { ok: false, message: done.message ?? `${file.name} couldn't be used.` };
	}
	return { ok: true, assetId: done.data.id, preview: null };
}

// #endregion
