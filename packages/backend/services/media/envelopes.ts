import {
	ASSET_METADATA_VERSION,
	type AssetMetadata,
	durationLabelOf,
} from "@projective/types/files";
import type { ImageJobResult } from "./image-jobs.ts";

/**
 * envelopes — the `files.items.metadata` envelope the server writes for media it decoded. Shared by the
 * one admission sequence (`services/files/admission.ts`) and the media library's readers, so the two
 * cannot disagree about what a decoded picture's row says.
 */

/** The envelope written to `files.items.metadata` for a still the pipeline decoded. */
export function imageEnvelope(result: ImageJobResult): AssetMetadata {
	return {
		version: ASSET_METADATA_VERSION as 1,
		source: "server",
		extractedAt: new Date().toISOString(),
		media: {
			kind: "image",
			width: result.source.width,
			height: result.source.height,
			aspectRatio: Math.round((result.source.width / result.source.height) * 10_000) / 10_000,
			blurhash: result.blurhash,
			colors: result.colors,
			animated: result.source.animated,
			vector: false,
			hasAlpha: result.source.hasAlpha,
		},
		notes: result.source.animated
			? ["Animated: only the first frame is kept in the previews."]
			: [],
	};
}

/** The envelope for a video, measured from its poster still (the server does not decode video). */
export function videoEnvelope(poster: ImageJobResult, durationMs: number): AssetMetadata {
	return {
		version: ASSET_METADATA_VERSION as 1,
		source: "server",
		extractedAt: new Date().toISOString(),
		media: {
			kind: "video",
			width: poster.source.width,
			height: poster.source.height,
			aspectRatio: Math.round((poster.source.width / poster.source.height) * 10_000) / 10_000,
			durationMs,
			durationLabel: durationLabelOf(durationMs),
			blurhash: poster.blurhash,
			colors: poster.colors,
			posterAtMs: 0,
			// The poster is kept as the stored WebP tiers, not inline on the row.
			posterDataUrl: null,
		},
		notes: ["Poster stored as image tiers."],
	};
}
