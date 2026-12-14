import {
	clampCrop,
	type ColorSummary,
	cropBox,
	type CropState,
	fitWithin,
	planTiers,
	RENDITION_ASPECT,
	RENDITION_MAX_EDGE,
	RENDITION_QUALITY,
	RENDITION_SHAPE,
	type RenditionPurpose,
	TIER_QUALITY,
	type VariantTier,
} from "@projective/types/files";
import { type Bitmap, decodeImage, encodeWebp, placeholderOf, renderCrop, resize } from "./image-codec.ts";

/**
 * image-jobs — the two things the media pipeline is ever asked to do with a still, as pure async
 * functions of their input bytes.
 *
 *  - **ingest** — a new LIBRARY upload has passed quarantine: decode it (which is itself the proof
 *    that it is the picture it claims to be), and write the three WebP tiers the picker and the hub
 *    browse with. The original bytes are kept exactly as uploaded.
 *  - **render** — cut a RENDITION for a public surface: clamp the editor's crop against the pixels
 *    actually decoded, cut it at native resolution (capped per purpose), and write that full object
 *    plus its tiers. Re-encoding is also the sanitiser: what reaches a public bucket is a fresh WebP
 *    the pipeline drew, carrying no EXIF (location, device) and nothing a polyglot could smuggle.
 *  - **stills** — the whole decoded original, fit within each edge asked for and re-encoded: the
 *    still the publication gate screens (≤ 1280 px, EPI §6.3) and the copy a Public library picture is
 *    served as (T&S SN3, ruling T3 (a)). One decode, however many sizes.
 *
 * Ingest and render return the placeholder facts (BlurHash + colour summary) computed from the
 * smallest tier.
 * Run inside the decoder sandbox by `image-worker.ts`; importable directly by tests.
 */

// #region Types

export type ImageJob =
	| { kind: "ingest"; bytes: Uint8Array; mime: string }
	| {
		kind: "render";
		bytes: Uint8Array;
		mime: string;
		purpose: RenditionPurpose;
		crop: CropState;
	}
	| StillsJob;

/** Fit the whole decoded original within each of `edges` (never an upscale) and encode each as WebP. */
export interface StillsJob {
	kind: "stills";
	bytes: Uint8Array;
	mime: string;
	edges: readonly number[];
	quality: number;
}

/** One encoded WebP object. */
export interface EncodedImage {
	bytes: Uint8Array;
	width: number;
	height: number;
}

export interface ImageJobResult {
	/** The decoded, upright source. */
	source: { width: number; height: number; animated: boolean; hasAlpha: boolean };
	/** A render's own object (the full crop); `null` for an ingest, which keeps its original bytes. */
	full: EncodedImage | null;
	tiers: Record<VariantTier, EncodedImage>;
	blurhash: string | null;
	colors: ColorSummary | null;
	/** The crop actually applied after clamping against the decoded picture (render only). */
	crop: CropState | null;
}

/** A `stills` job's answer: one still per requested edge, in the order asked. */
export interface StillsResult {
	/** The decoded, upright source. `animated` sends a GIF to the node's frame sampler too. */
	source: { width: number; height: number; animated: boolean; hasAlpha: boolean };
	stills: EncodedImage[];
}

/** What a job resolves with: a `stills` job its stills, the others their tiers. */
export type ImageJobOutput<J extends ImageJob> = J extends StillsJob ? StillsResult
	: ImageJobResult;

/** The pipeline's one message to a decoder: run `job`, and answer with the same `id`. */
export interface ImageJobRequest {
	id: number;
	job: ImageJob;
}

/** A decoder's one reply per request. `rejection` marks a refusal of the INPUT, not a fault. */
export type ImageJobReply =
	| { id: number; ok: true; result: ImageJobResult | StillsResult }
	| { id: number; ok: false; rejection: boolean; message: string };

/** The buffers a worker reply transfers rather than copies. */
export function transferablesOf(result: ImageJobResult | StillsResult): ArrayBuffer[] {
	if ("stills" in result) return result.stills.map((s) => s.bytes.buffer as ArrayBuffer);
	return [
		...(result.full ? [result.full.bytes.buffer as ArrayBuffer] : []),
		result.tiers.sm.bytes.buffer as ArrayBuffer,
		result.tiers.md.bytes.buffer as ArrayBuffer,
		result.tiers.lg.bytes.buffer as ArrayBuffer,
	];
}

// #endregion

// #region Jobs

export async function runImageJob<J extends ImageJob>(job: J): Promise<ImageJobOutput<J>> {
	return await runJob(job) as ImageJobOutput<J>;
}

async function runJob(job: ImageJob): Promise<ImageJobResult | StillsResult> {
	const decoded = await decodeImage(job.bytes, job.mime);
	const src = decoded.bitmap;
	const source = {
		width: src.width,
		height: src.height,
		animated: decoded.animated,
		hasAlpha: decoded.hasAlpha,
	};

	if (job.kind === "stills") {
		const stills: EncodedImage[] = [];
		for (const edge of job.edges) {
			const fit = fitWithin(src.width, src.height, edge);
			const still = fit.width === src.width && fit.height === src.height
				? src
				: resize(src, fit.width, fit.height);
			stills.push({
				bytes: await encodeWebp(still, job.quality),
				width: still.width,
				height: still.height,
			});
		}
		return { source, stills };
	}

	if (job.kind === "ingest") {
		const tiers = await encodeTiers(src, "library");
		const placeholder = placeholderOf(tiers.bitmaps.sm);
		return { source, full: null, tiers: tiers.encoded, ...placeholderFields(placeholder), crop: null };
	}

	const aspect = RENDITION_ASPECT[job.purpose];
	const shape = RENDITION_SHAPE[job.purpose];
	const image = { width: src.width, height: src.height };
	const crop = clampCrop(job.crop, image, aspect, shape);
	const box = cropBox(crop, image, aspect, shape);
	// Fit the box's native size under the purpose cap, then fix the height from the width so the
	// rendition's aspect is exact rather than off by a rounding pixel.
	const fitted = fitWithin(box.width, box.height, RENDITION_MAX_EDGE[job.purpose]);
	const width = fitted.width;
	const height = Math.max(1, Math.round(width / aspect));
	const cut = renderCrop(src, crop, aspect, width, height, shape);
	const full: EncodedImage = { bytes: await encodeWebp(cut, RENDITION_QUALITY), width, height };
	const tiers = await encodeTiers(cut, job.purpose);
	const placeholder = placeholderOf(tiers.bitmaps.sm);
	return { source, full, tiers: tiers.encoded, ...placeholderFields(placeholder), crop };
}

/**
 * The three tiers of `src` for `purpose`, largest first so each smaller tier is resampled from the
 * one above it — the area filter makes that as good as resampling from the source, and far cheaper.
 */
async function encodeTiers(
	src: Bitmap,
	purpose: "library" | RenditionPurpose,
): Promise<{ encoded: Record<VariantTier, EncodedImage>; bitmaps: Record<VariantTier, Bitmap> }> {
	const plan = planTiers(purpose, src.width, src.height);
	const lg = resize(src, plan.lg.width, plan.lg.height);
	const md = resize(lg, plan.md.width, plan.md.height);
	const sm = resize(md, plan.sm.width, plan.sm.height);
	const bitmaps: Record<VariantTier, Bitmap> = { sm, md, lg };
	const [smBytes, mdBytes, lgBytes] = await Promise.all([
		encodeWebp(sm, TIER_QUALITY.sm),
		encodeWebp(md, TIER_QUALITY.md),
		encodeWebp(lg, TIER_QUALITY.lg),
	]);
	return {
		bitmaps,
		encoded: {
			sm: { bytes: smBytes, width: sm.width, height: sm.height },
			md: { bytes: mdBytes, width: md.width, height: md.height },
			lg: { bytes: lgBytes, width: lg.width, height: lg.height },
		},
	};
}

function placeholderFields(
	p: { blurhash: string | null; colors: ColorSummary | null },
): { blurhash: string | null; colors: ColorSummary | null } {
	return { blurhash: p.blurhash, colors: p.colors };
}

// #endregion
