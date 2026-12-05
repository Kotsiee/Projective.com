import {
	ASSET_METADATA_VERSION,
	type AssetMetadata,
	type CropState,
	INITIAL_CROP,
	type PublicationPurpose,
	renditionLocation,
	type RenditionPurpose,
	SHOWCASE_VIDEO_MIME,
	SNIFF_BYTES,
	sniffBytes,
	TIER_LONG_EDGE,
	unsupportedReason,
	VARIANT_TIERS,
	variantObjectPath,
	type VariantTier,
} from "@projective/types/files";
import type { ProfileOwnerType } from "@projective/types/profile";
import { safetyNodeConfig } from "../../core/safety-node.ts";
import { getServiceClient } from "../../core/supabase.ts";
import { downloadObject, removeObjects, uploadObject } from "../../core/storage-signed.ts";
import { fail, type FieldErrors, ok, type ServiceResult } from "../ServiceResult.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";
import { decodeDataUrl, type LibrarySource, readLibrarySource } from "./library.ts";
import { MediaPipeline, MediaRejectedError, MediaUnavailableError } from "./pipeline.ts";
import { MediaFlaggedError, screenForPublication } from "./publication-gate.ts";
import { remuxOnNode, VIDEO_UNREADABLE } from "./video-remux.ts";

/**
 * showcase-rendition — the public RENDITION every showcase and avatar is drawn from.
 *
 * A library asset is private; what a profile, a listing or a group conversation shows is a public
 * copy cut from it: a still re-drawn by the pipeline (crop clamped to the decoded pixels, WebP tiers,
 * no EXIF). A video (T&S SN5; SEC Z2 / P-2) is remuxed on the safety node first, its metadata stripped
 * (`video-remux.ts`), and the remuxed bytes are what is screened and published, with poster tiers
 * re-cut from the poster the gate screened. Before anything is cut, the publication gate screens the
 * original (`publication-gate.ts`, T&S SN3): a flagged picture or video writes no public object at all. The cut is made with the service role and recorded as a `files.items` row owned by the surface's owner,
 * so the surface's own door (`org.save_showcase`, `catalogue.apply_listing_media`, …) can decide,
 * under the caller's session, whether it may be used. If that door refuses, the caller retires the
 * rendition, so a refused write never leaves a public object behind.
 */

// #region Types
/** Who a rendition is recorded as belonging to. */
export interface RenditionOwner {
	type: ProfileOwnerType;
	id: string;
}

/** A rendition written to storage + its row, which can be retired again if the surface refuses it. */
export interface Rendition {
	id: string;
	bucket: "avatars" | "showcase";
	paths: string[];
}

/** What to cut: the purpose decides the frame and the bucket. */
export interface RenditionRequest {
	target: RenditionPurpose;
	crop?: CropState;
	/** The showcase slot, for the row's display name. */
	position?: number;
	/** The surface the gate records it for (default: `target`): a listing's `catalogue`, a `group_photo`. */
	screening?: PublicationPurpose;
}

/** A cut showcase item: its rendition and what it is. */
export interface ShowcaseCut {
	rendition: Rendition;
	kind: "image" | "video";
	/** The library asset it was cut from. */
	sourceId: string;
}
// #endregion

// #region Write + retire
const UNAVAILABLE = "Your changes couldn't be saved right now. Try again in a moment.";
/** The refusal a video offered where only a still fits (a profile photo, a group photo). */
export const VIDEO_REFUSED = "This has to be a still picture. Choose a picture instead.";
/** The 503 a video gets where no safety node is set up: it is never published unstripped. */
export const VIDEO_NEEDS_NODE =
	"Videos can't be published right now. Try again later, or choose a picture.";

/**
 * The refusal a rendition cut answers, for the callers that map errors themselves: a flagged picture
 * names `flagged`, any other refusal of the input `unsupported` (422); everything else is a 503.
 */
export function renditionRefusal(
	error: unknown,
	field = "sourceAssetId",
): { status: 422 | 503; message: string; errors?: FieldErrors } {
	if (error instanceof MediaFlaggedError) {
		return { status: 422, message: error.message, errors: { [field]: "flagged" } };
	}
	if (error instanceof MediaRejectedError) {
		return { status: 422, message: error.message, errors: { [field]: "unsupported" } };
	}
	return {
		status: 503,
		message: error instanceof MediaUnavailableError ? error.message : UNAVAILABLE,
	};
}

/** Retire a rendition the surface would not take: soft-delete its row, remove its objects. */
export async function retireRendition(rendition: Rendition): Promise<void> {
	try {
		await getServiceClient().schema("files").from("items")
			.update({ deleted_at: new Date().toISOString() })
			.eq("id", rendition.id);
	} catch { /* the row stays; it references objects about to be removed and lists nowhere */ }
	await removeObjects(rendition.bucket, rendition.paths);
}

/** The display name a rendition row carries in the owner's history. */
function renditionName(purpose: RenditionPurpose, position: number | undefined): string {
	return purpose === "avatar" ? "Profile photo" : `Showcase slot ${position ?? 1}`;
}

/**
 * Cut and store a rendition of `source` for `request.target`. Stills are re-drawn by the pipeline
 * (crop clamped against the decoded pixels, re-encoded WebP, no EXIF); a video is remuxed, screened and
 * published by {@link writeVideoRendition} (showcase only; anywhere else {@link VIDEO_REFUSED}, a
 * {@link MediaRejectedError}). `displayName` overrides the name
 * the row carries in the owner's history (default: "Profile photo" / "Showcase slot N").
 */
export async function writeRendition(
	owner: RenditionOwner,
	actor: ReadActor & { accessToken: string },
	source: LibrarySource,
	request: RenditionRequest,
	displayName?: string,
): Promise<Rendition> {
	const purpose = request.target;
	const bucket = purpose === "avatar" ? "avatars" as const : "showcase" as const;
	const id = crypto.randomUUID();
	const rendition: Rendition = { id, bucket, paths: [] };
	if (source.kind !== "image") {
		if (purpose !== "showcase") throw new MediaRejectedError(VIDEO_REFUSED);
		return await writeVideoRendition(owner, actor, source, request, displayName);
	}
	const service = getServiceClient();

	try {
		const bytes = await downloadObject(source.bucket, source.path);
		if (!bytes) throw new MediaUnavailableError("That file couldn't be read. Try another.");

		const variants: Array<
			{ tier: VariantTier; path: string; width: number; height: number; size: number }
		> = [];

		const sniffed = sniffBytes(bytes.subarray(0, SNIFF_BYTES));
		const reason = unsupportedReason(sniffed, false);
		if (reason || !sniffed) {
			throw new MediaRejectedError(reason ?? "That file can't be used here.");
		}
		// Nothing reaches a public bucket unscreened (T&S SN3): the original, decoded and fit within
		// 1280 px, before any tier is cut. A refusal throws, and nothing below runs.
		await screenForPublication({
			bytes,
			mime: sniffed.mime,
			purpose: request.screening ?? purpose,
			itemId: source.id,
			actorUserId: actor.userId ?? owner.id,
			override: actor.moderationOverride ?? null,
		});
		const result = await MediaPipeline.run({
			kind: "render",
			bytes,
			mime: sniffed.mime,
			purpose,
			crop: request.crop ?? INITIAL_CROP,
		});
		if (!result.full) throw new MediaUnavailableError("The picture couldn't be processed.");
		const location = renditionLocation(bucket, owner.id, id, "full.webp");
		const fullPath = location.path;
		const mime = "image/webp";
		const size = result.full.bytes.byteLength;
		if (!await uploadObject(bucket, fullPath, result.full.bytes, mime, { immutable: true })) {
			throw new MediaUnavailableError("The picture couldn't be stored.");
		}
		rendition.paths.push(fullPath);
		for (const tier of VARIANT_TIERS) {
			const t = result.tiers[tier];
			const tierPath = variantObjectPath(fullPath, tier);
			if (!await uploadObject(bucket, tierPath, t.bytes, "image/webp", { immutable: true })) {
				throw new MediaUnavailableError("The picture couldn't be stored.");
			}
			rendition.paths.push(tierPath);
			variants.push({
				tier,
				path: tierPath,
				width: t.width,
				height: t.height,
				size: t.bytes.byteLength,
			});
		}
		const metadata: AssetMetadata = {
			version: ASSET_METADATA_VERSION as 1,
			source: "server",
			extractedAt: new Date().toISOString(),
			media: {
				kind: "image",
				width: result.full.width,
				height: result.full.height,
				aspectRatio: Math.round((result.full.width / result.full.height) * 10_000) / 10_000,
				blurhash: result.blurhash,
				colors: result.colors,
				animated: false,
				vector: false,
				hasAlpha: result.source.hasAlpha,
			},
			notes: [],
		};

		const inserted = await service.schema("files").from("items").insert({
			id,
			owner_user_id: owner.type === "user" ? owner.id : actor.userId,
			owner_type: owner.type,
			owner_entity_id: owner.type === "user" ? null : owner.id,
			bucket_id: bucket,
			storage_path: fullPath,
			display_name: displayName ?? renditionName(purpose, request.position),
			original_name: source.name,
			mime_type: mime,
			size_bytes: size,
			category: mime.startsWith("video/") ? "Video" : "Image",
			metadata,
			status: "uploaded",
			visibility: "public",
			source: "supabase",
			purpose,
			derived_from_id: source.id,
		});
		if (inserted.error) throw new MediaUnavailableError("The picture couldn't be recorded.");
		if (variants.length > 0) {
			const tiers = await service.schema("files").from("item_variants").insert(
				variants.map((v) => ({
					item_id: id,
					tier: v.tier,
					bucket_id: bucket,
					storage_path: v.path,
					mime_type: "image/webp",
					width: v.width,
					height: v.height,
					size_bytes: v.size,
				})),
			);
			if (tiers.error) throw new MediaUnavailableError("The picture couldn't be recorded.");
		}
		return rendition;
	} catch (error) {
		await retireRendition(rendition);
		throw error;
	}
}

/**
 * The poster a video is shown with, to be screened as a picture of its own: the library's largest
 * tier (the picker's upload cuts them), else the capture the upload kept in its metadata (the `/files`
 * hub stores the browser's poster there and cuts no tiers). `null` when there is neither.
 */
export async function readPoster(
	source: Pick<LibrarySource, "tiers" | "metadata">,
	read: (bucket: string, path: string) => Promise<Uint8Array | null> = downloadObject,
): Promise<Uint8Array | null> {
	const tier = source.tiers.lg ?? source.tiers.md ?? source.tiers.sm;
	if (tier) return await read(tier.bucket, tier.path);
	const media = (source.metadata as
		| { media?: { kind?: string; posterDataUrl?: string | null } }
		| null)?.media;
	return media?.kind === "video" && media.posterDataUrl ? decodeDataUrl(media.posterDataUrl) : null;
}

/**
 * Publish one library video as a showcase rendition (T&S SN5; SEC Z2, P-2; Decision #340, ruling T2):
 *
 * 1. The original is remuxed on the safety node (`/remux/video`): every tag, chapter and extra stream
 *    goes, the packets stay as uploaded; the answer is hash-checked and sniffed again, so a body that
 *    is not a showcase video is refused. No node, no video: a 503 in every environment.
 * 2. The gate screens the poster as a picture of its own and the REMUXED video on `/screen/video`
 *    (one frame every 2 s, at most 30), then Sightengine on the poster and those same frames; one
 *    flagged frame refuses the whole video. The poster's tiers are cut from the screened decode
 *    (`publishEdges`), so every thumbnail published is the screened poster.
 * 3. The remuxed bytes and the tiers are written to `showcase`. The library original stays private,
 *    and its client-made metadata (the poster's `data:` URL) never reaches the public row.
 */
async function writeVideoRendition(
	owner: RenditionOwner,
	actor: ReadActor & { accessToken: string },
	source: LibrarySource,
	request: RenditionRequest,
	displayName?: string,
): Promise<Rendition> {
	const bucket = "showcase" as const;
	const id = crypto.randomUUID();
	const rendition: Rendition = { id, bucket, paths: [] };
	const service = getServiceClient();
	try {
		const original = await downloadObject(source.bucket, source.path);
		if (!original) throw new MediaUnavailableError("That file couldn't be read. Try another.");
		const sniffed = sniffBytes(original.subarray(0, SNIFF_BYTES));
		if (!sniffed || sniffed.family !== "video" || !SHOWCASE_VIDEO_MIME.includes(sniffed.mime)) {
			throw new MediaRejectedError(VIDEO_UNREADABLE);
		}
		const posterBytes = await readPoster(source);
		const poster = posterBytes ? sniffBytes(posterBytes.subarray(0, SNIFF_BYTES)) : null;
		if (!posterBytes || !poster || poster.family !== "image") {
			throw new MediaRejectedError("This video has no poster to show. Upload it again.");
		}

		const node = safetyNodeConfig();
		if (!node) {
			console.error(
				`[media:rendition] no safety node: video ${source.id} is not published unstripped`,
			);
			throw new MediaUnavailableError(VIDEO_NEEDS_NODE);
		}
		const purpose = request.screening ?? "showcase";
		const remuxed = await remuxOnNode(
			node,
			{ bytes: original, mime: sniffed.mime, ext: sniffed.ext },
			purpose,
			source.id,
		);
		if (remuxed.kind === "unavailable") throw new MediaUnavailableError(VIDEO_NEEDS_NODE);
		if (remuxed.kind === "refused") throw new MediaRejectedError(remuxed.message);

		const edges = VARIANT_TIERS.map((tier) => TIER_LONG_EDGE.showcase[tier]);
		const screened = await screenForPublication({
			bytes: posterBytes,
			mime: poster.mime,
			purpose,
			itemId: source.id,
			actorUserId: actor.userId ?? owner.id,
			override: actor.moderationOverride ?? null,
			publishEdges: edges,
			video: { bytes: remuxed.bytes, mime: remuxed.mime },
		});

		const fullPath = renditionLocation(bucket, owner.id, id, `video.${remuxed.ext}`).path;
		if (!await uploadObject(bucket, fullPath, remuxed.bytes, remuxed.mime, { immutable: true })) {
			throw new MediaUnavailableError("The video couldn't be stored.");
		}
		rendition.paths.push(fullPath);
		const variants: Array<
			{ tier: VariantTier; path: string; width: number; height: number; size: number }
		> = [];
		for (const [i, tier] of VARIANT_TIERS.entries()) {
			const still = screened.stills[i];
			if (!still) throw new MediaUnavailableError("The video's poster couldn't be processed.");
			const tierPath = variantObjectPath(fullPath, tier);
			if (!await uploadObject(bucket, tierPath, still.bytes, "image/webp", { immutable: true })) {
				throw new MediaUnavailableError("The video's poster couldn't be stored.");
			}
			rendition.paths.push(tierPath);
			variants.push({
				tier,
				path: tierPath,
				width: still.width,
				height: still.height,
				size: still.bytes.byteLength,
			});
		}

		// Fresh server metadata: the library's carries the client's poster as a `data:` URL, unscreened.
		const library = source.metadata as Partial<AssetMetadata> | null;
		const media = library?.media?.kind === "video" ? library.media : null;
		const width = media?.width ?? source.width;
		const height = media?.height ?? source.height;
		const metadata: AssetMetadata = {
			version: ASSET_METADATA_VERSION as 1,
			source: "server",
			extractedAt: new Date().toISOString(),
			media: {
				kind: "video",
				width,
				height,
				aspectRatio: Math.round((width / height) * 10_000) / 10_000,
				durationMs: media?.durationMs ?? source.durationMs ?? 0,
				durationLabel: media?.durationLabel ?? "",
				blurhash: media?.blurhash ?? null,
				colors: media?.colors ?? null,
				posterAtMs: media?.posterAtMs ?? 0,
				posterDataUrl: null,
			},
			notes: [],
		};

		const inserted = await service.schema("files").from("items").insert({
			id,
			owner_user_id: owner.type === "user" ? owner.id : actor.userId,
			owner_type: owner.type,
			owner_entity_id: owner.type === "user" ? null : owner.id,
			bucket_id: bucket,
			storage_path: fullPath,
			display_name: displayName ?? renditionName("showcase", request.position),
			original_name: source.name,
			mime_type: remuxed.mime,
			size_bytes: remuxed.bytes.byteLength,
			category: "Video",
			metadata,
			status: "uploaded",
			visibility: "public",
			source: "supabase",
			purpose: "showcase",
			derived_from_id: source.id,
		});
		if (inserted.error) throw new MediaUnavailableError("The video couldn't be recorded.");
		const tiers = await service.schema("files").from("item_variants").insert(
			variants.map((v) => ({
				item_id: id,
				tier: v.tier,
				bucket_id: bucket,
				storage_path: v.path,
				mime_type: "image/webp",
				width: v.width,
				height: v.height,
				size_bytes: v.size,
			})),
		);
		if (tiers.error) throw new MediaUnavailableError("The video couldn't be recorded.");
		return rendition;
	} catch (error) {
		await retireRendition(rendition);
		throw error;
	}
}
// #endregion

// #region Showcase cut
/** Where a showcase cut goes, and how slot 1's still-only rule is worded for that surface. */
export interface ShowcasePlacement {
	owner: RenditionOwner;
	/** The slot, 1–6. Slot 1 is the cover and takes a still only. */
	position: number;
	/** The sentence a video offered for slot 1 is refused with. */
	stillOnly?: string;
	/**
	 * The surface takes a video at any position — a portfolio item (Decision #688), whose tile is a
	 * playing clip — so slot 1's still-only rule does not apply.
	 */
	videoFirst?: boolean;
	displayName?: string;
	/** The surface the gate records it for (default `showcase`; a listing's `catalogue`). */
	screening?: PublicationPurpose;
}

/**
 * Cut one of the caller's LIBRARY assets into a public 16:10 showcase rendition — the step the profile
 * showcase and the listing showcase share. The asset is re-read under the caller's own session (an
 * asset that is not theirs is simply not found), a video is refused for slot 1, and a pipeline
 * refusal is a 422 rather than an outage. The caller places the rendition through its own door and
 * retires it if that door refuses.
 */
export async function cutShowcaseRendition(
	sourceFileId: string,
	crop: CropState | undefined,
	actor: ReadActor,
	placement: ShowcasePlacement,
): Promise<ServiceResult<ShowcaseCut>> {
	if (!canReadLive(actor)) return fail(401, { message: "Sign in to add media." });
	const source = await readLibrarySource(actor, sourceFileId);
	if (!source) {
		return fail(404, {
			message: "That file isn't in your library any more.",
			errors: { sourceAssetId: "not_found" },
		});
	}
	if (source.kind === "video" && placement.position === 1 && !placement.videoFirst) {
		return fail(422, {
			message: placement.stillOnly ?? "Slot 1 is the cover and has to be a still image.",
			errors: { position: "video_primary" },
		});
	}
	try {
		const rendition = await writeRendition(
			placement.owner,
			actor,
			source,
			{ target: "showcase", crop, position: placement.position, screening: placement.screening },
			placement.displayName,
		);
		return ok({ rendition, kind: source.kind, sourceId: source.id });
	} catch (error) {
		const refusal = renditionRefusal(error);
		return fail(refusal.status, { message: refusal.message, errors: refusal.errors });
	}
}
// #endregion
