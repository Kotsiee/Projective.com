import {
	ASSET_METADATA_VERSION,
	type AssetMetadata,
	ONLY_PICTURES_PUBLIC,
	PUBLIC_COPY_MAX_EDGE,
	SNIFF_BYTES,
	sniffBytes,
	unsupportedReason,
} from "@projective/types/files";
import { downloadObject, removeObjects, uploadObject } from "../../core/storage-signed.ts";
import { isPublicBucket } from "../../core/storage-url.ts";
import { getServiceClient } from "../../core/supabase.ts";
import { MediaRejectedError, MediaUnavailableError } from "../media/pipeline.ts";
import { MediaFlaggedError, screenForPublication } from "../media/publication-gate.ts";
import type { ReadActor } from "../read-actor.ts";

/**
 * public-copy — what a library picture made Public is served as (T&S SN3; Decision #340 ruling T3 (a),
 * Decision #621 (B) Option A; SEC Z4, P-3).
 *
 * Making a library file Public used to stream its ORIGINAL to anyone, EXIF and all. Now only a picture
 * may be made Public, and the world gets a copy: the original decoded, screened by the publication gate,
 * fit within {@link PUBLIC_COPY_MAX_EDGE} and re-encoded as WebP (no EXIF, nothing a polyglot could
 * carry). The copy is a `files.items` row of purpose `public_copy`, derived from the original, kept
 * private beside it in the same bucket: the media proxy serves it to whoever reaches the original
 * through the public arm alone (`live-objects.ts`, `files.fn_reads_public_copy`). The original stays
 * exactly as uploaded, readable by everyone who could read it before.
 *
 * {@link publishPublicCopies} runs before the visibility changes; {@link retirePublicCopies} after it
 * changes back. A picture already in a public bucket (a rendition, a seeded public asset) is published
 * already and needs no copy.
 */

// #region Types
/** The library row a copy is cut from (the columns `setVisibility` reads). */
export interface PublicCopySource {
	id: string;
	bucket_id: string;
	storage_path: string;
	mime_type: string | null;
	display_name: string | null;
	original_name: string | null;
	owner_user_id: string;
	owner_type: string;
	owner_entity_id: string | null;
}

/** A refusal, as the visibility route answers it. */
export interface PublicCopyRefusal {
	status: 422 | 503;
	message: string;
	errors?: Record<string, string>;
}

/** One cut copy, so a later refusal in the same request can take it back. */
interface CutCopy {
	id: string;
	bucket: string;
	path: string;
}
// #endregion

// #region Reads
/** Whether a row is a library picture whose Public bytes must be a copy (not in a public bucket). */
export function needsPublicCopy(row: Pick<PublicCopySource, "bucket_id">): boolean {
	return !isPublicBucket(row.bucket_id);
}

/** Whether a declared type may be made Public at all: pictures only (#621 (B), Option A; videos after SN5). */
export function mayBePublic(mime: string | null): boolean {
	return !!mime && mime.toLowerCase().startsWith("image/");
}

/** The live copy of one original, or `null` when none was cut (the service role: copies are never listed). */
export async function publicCopyOf(
	itemId: string,
): Promise<{ bucket: string; path: string; mime: string } | null> {
	const { data, error } = await getServiceClient().schema("files").from("items")
		.select("bucket_id, storage_path, mime_type")
		.eq("derived_from_id", itemId).eq("purpose", "public_copy").is("deleted_at", null)
		.eq("status", "uploaded").order("created_at", { ascending: false }).limit(1).maybeSingle();
	if (error || !data) return null;
	const row = data as { bucket_id: string; storage_path: string; mime_type: string | null };
	return { bucket: row.bucket_id, path: row.storage_path, mime: row.mime_type ?? "image/webp" };
}
// #endregion

// #region Publish + retire
async function retireCut(cut: CutCopy): Promise<void> {
	try {
		await getServiceClient().schema("files").from("items")
			.update({ deleted_at: new Date().toISOString() }).eq("id", cut.id);
	} catch { /* the row stays; it points at an object about to be removed and is served nowhere */ }
	await removeObjects(cut.bucket, [cut.path]);
}

async function cutCopy(
	actor: ReadActor & { accessToken: string },
	row: PublicCopySource,
): Promise<CutCopy> {
	const bytes = await downloadObject(row.bucket_id, row.storage_path);
	if (!bytes) throw new MediaUnavailableError("That file couldn't be read. Try again in a moment.");
	const sniffed = sniffBytes(bytes.subarray(0, SNIFF_BYTES));
	const reason = unsupportedReason(sniffed, false);
	if (reason || !sniffed) {
		throw new MediaRejectedError(
			sniffed?.family === "image" || !sniffed
				? "This picture's format can't be made public. Upload it as a JPG, PNG, WebP or GIF."
				: ONLY_PICTURES_PUBLIC,
		);
	}
	const screened = await screenForPublication({
		bytes,
		mime: sniffed.mime,
		purpose: "public_copy",
		itemId: row.id,
		actorUserId: actor.userId ?? row.owner_user_id,
		override: actor.moderationOverride ?? null,
		publishEdges: [PUBLIC_COPY_MAX_EDGE],
	});
	const copy = screened.stills[0];
	const id = crypto.randomUUID();
	const dir = row.storage_path.includes("/")
		? row.storage_path.slice(0, row.storage_path.lastIndexOf("/"))
		: "";
	const path = `${dir ? `${dir}/` : ""}public-${id}.webp`;
	const cut: CutCopy = { id, bucket: row.bucket_id, path };
	if (!await uploadObject(row.bucket_id, path, copy.bytes, "image/webp")) {
		throw new MediaUnavailableError("The public copy couldn't be stored. Try again in a moment.");
	}
	const metadata: AssetMetadata = {
		version: ASSET_METADATA_VERSION as 1,
		source: "server",
		extractedAt: new Date().toISOString(),
		media: {
			kind: "image",
			width: copy.width,
			height: copy.height,
			aspectRatio: Math.round((copy.width / copy.height) * 10_000) / 10_000,
			blurhash: null,
			colors: null,
			animated: false,
			vector: false,
			hasAlpha: screened.source.hasAlpha,
		},
		notes: [],
	};
	const inserted = await getServiceClient().schema("files").from("items").insert({
		id,
		owner_user_id: row.owner_user_id,
		owner_type: row.owner_type,
		owner_entity_id: row.owner_entity_id,
		bucket_id: row.bucket_id,
		storage_path: path,
		display_name: row.display_name ?? "Public copy",
		original_name: row.original_name ?? row.display_name ?? "public-copy.webp",
		mime_type: "image/webp",
		size_bytes: copy.bytes.byteLength,
		category: "Image",
		metadata,
		status: "uploaded",
		visibility: "private",
		source: "supabase",
		purpose: "public_copy",
		derived_from_id: row.id,
	});
	if (inserted.error) {
		await removeObjects(row.bucket_id, [path]);
		throw new MediaUnavailableError("The public copy couldn't be recorded. Try again in a moment.");
	}
	return cut;
}

/**
 * Cut, screen and store the Public copy of every row that needs one and has none yet. All or nothing:
 * a refusal or an outage for one row takes back the copies cut for the others, and nothing changes
 * visibility. Answers `null` when every row may be made Public.
 */
export async function publishPublicCopies(
	actor: ReadActor & { accessToken: string },
	rows: readonly PublicCopySource[],
): Promise<PublicCopyRefusal | null> {
	const cuts: CutCopy[] = [];
	try {
		for (const row of rows) {
			if (!needsPublicCopy(row) || await publicCopyOf(row.id)) continue;
			cuts.push(await cutCopy(actor, row));
		}
		return null;
	} catch (error) {
		await Promise.all(cuts.map(retireCut));
		if (error instanceof MediaFlaggedError) {
			return { status: 422, message: error.message, errors: { visibility: "flagged" } };
		}
		if (error instanceof MediaRejectedError) {
			return { status: 422, message: error.message, errors: { visibility: error.message } };
		}
		console.error(
			`[files:public-copy] ${error instanceof Error ? error.name : "error"} while publishing`,
		);
		return {
			status: 503,
			message: error instanceof MediaUnavailableError
				? error.message
				: "Sharing couldn't be changed right now. Try again in a moment.",
		};
	}
}

/** Take back the Public copies of files that are no longer Public: rows soft-deleted, objects removed. */
export async function retirePublicCopies(itemIds: readonly string[]): Promise<void> {
	if (itemIds.length === 0) return;
	const { data, error } = await getServiceClient().schema("files").from("items")
		.select("id, bucket_id, storage_path")
		.in("derived_from_id", [...itemIds]).eq("purpose", "public_copy").is("deleted_at", null);
	if (error || !data) return;
	await Promise.all(
		(data as Array<{ id: string; bucket_id: string; storage_path: string }>).map((r) =>
			retireCut({ id: r.id, bucket: r.bucket_id, path: r.storage_path })
		),
	);
}
// #endregion
