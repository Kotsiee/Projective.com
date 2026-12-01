import { piiCategories } from "@projective/types/comms";
import {
	type MediaVerdict,
	MediaVerdictSchema,
	MODERATION_IMAGE_THRESHOLDS_PARAM,
	type ModerationImageThresholds,
	ModerationImageThresholdsSchema,
	type ModerationOverride,
	NODE_PURPOSE,
	PUBLICATION_SCREEN_UNAVAILABLE,
	type PublicationPurpose,
	type PublicationRefusalCategory,
	publicationRefusalMessage,
	type PublicationScores,
	SafetyNodeErrorSchema,
	SCREEN_RETURN_FRAMES,
	SCREEN_STILL_MAX_EDGE,
	SCREEN_STILL_QUALITY,
} from "@projective/types/files";
import {
	type AutomatedFindingInput,
	type ModerationHostedThresholds,
	SIGHTENGINE_OFFENSIVE_CLASSES,
	SIGHTENGINE_VIOLENCE_CLASSES,
	type SightengineImageResponse,
} from "@projective/types/ops";
import { serverEnv } from "../../core/env.ts";
import {
	callSafetyNode,
	SAFETY_NODE_TIMEOUT_MS,
	type SafetyNodeConfig,
	safetyNodeConfig,
	type SafetyNodeFetch,
} from "../../core/safety-node.ts";
import { getServiceClient } from "../../core/supabase.ts";
import { ReportsBackendService } from "../moderation/ReportsBackendService.ts";
import {
	checkImage,
	glassFrontImage,
	readHostedThresholds,
	SIGHTENGINE_MODEL_VERSION,
	type SightengineConfig,
	sightengineConfig,
	type SightengineFetch,
} from "../moderation/sightengine.ts";
import type { EncodedImage, StillsJob, StillsResult } from "./image-jobs.ts";
import { MediaPipeline, MediaRejectedError, MediaUnavailableError } from "./pipeline.ts";

/**
 * publication-gate — NudeNet and OCR on the safety node, then Sightengine's violence and hate-symbol
 * models, before anything reaches the Glass Front (T&S SN3, SN4; EPI §6.3; SEC Z1, Z3–Z6, P-1, P-3,
 * P-4; Decisions #148, #340 rulings T2, T2 (b), (c), T3 (a), T3 (b), #345 (e)).
 *
 * Every write of a picture to a public surface calls {@link screenForPublication} once, on the bytes
 * of the library original it is cut from, before a byte is written: the rendition cut
 * (`showcase-rendition.ts`: avatars, showcase, catalogue media, group photos) and the copy a library
 * picture made Public is served as (`files/public-copy.ts`). Re-hosted favicons are the one exception
 * (EPI §6.3): they are image-sniffed, capped at 64 KiB and never a person's own upload.
 *
 * ## What it does
 *
 * 1. The pipeline decodes the original once and fits it within 1280 px (the still the node screens),
 *    plus any larger still the caller publishes from the same decode.
 * 2. `POST /screen/image` screens that still: NudeNet's exposed labels and OCR's contact entities
 *    against `moderation_image_thresholds`, sent with each request (Decision #345 (e)). An animated GIF
 *    also goes to `POST /screen/video`, which samples one frame every 2 s, at most 30, the first and
 *    last always (ruling T2). So does a video (T&S SN5): its remuxed bytes ({@link PublicationRequest}
 *    `video`), while the still is its poster, so every thumbnail cut from that poster was screened. The node's `ocr_text` runs through Tier 1 (`piiCategories`) in memory.
 * 3. A picture the node passed goes to the hosted classifier ({@link screenHosted}, T&S SN4):
 *    Sightengine's `violence` and `offensive-2.0` models, on the same still and, for an animation,
 *    the very frames the node sampled (`return_frames`), against `moderation_hosted_thresholds`. A
 *    picture the node refused is not sent: one refusal is enough, and a sub-processor sees no more
 *    than it must. Sightengine is never asked about nudity, and never stands in for the node.
 * 4. **clean** (NudeNet ∪ OCR ∪ Sightengine found nothing) → the caller cuts and writes. **flagged** →
 *    nothing public is written: a {@link MediaFlaggedError} (a 422 naming what was found), a
 *    correction notice, and one automated finding per detector that fired (`nudenet`, `ocr`,
 *    `sightengine`; ids and scores only). The library original stays uploaded and private.
 *    **unavailable** → a {@link MediaUnavailableError} (a 503); nothing publishes unscreened.
 * 5. Every verdict the node or Sightengine answers is kept in `files.publication_screenings`, through
 *    `files.record_publication_screening`, which also sends the notice.
 *
 * The gate fails closed (EPI §3.2): production with `MODERATION_BACKEND_LIVE` or
 * `HOSTED_MODERATION_LIVE` off, or without a usable node or Sightengine credentials, refuses every
 * publication with a 503. Development publishes unscreened after one log line, and
 * `pj.dev.moderation` simulates each verdict there.
 *
 * Nothing here keeps a byte of the picture or a word of its text: the bytes go to the node and, for a
 * public picture the node passed, to Sightengine (a sub-processor sent Glass Front material only, EPI
 * §3.4, §3.5 rule 2), and nowhere else; `ocr_text` and the returned frames are read once and dropped;
 * every row and log line carries ids, labels, entity types and scores only.
 */

// #region Outcomes

/** A refusal by the gate: the picture shows something a public surface may not (a 422). */
export class MediaFlaggedError extends MediaRejectedError {
	constructor(readonly categories: readonly PublicationRefusalCategory[]) {
		super(publicationRefusalMessage(categories));
		this.name = "MediaFlaggedError";
	}
}

/** The sentence an animation the node cannot sample gets (its `415`): it is refused, never let through. */
export const ANIMATION_UNCHECKABLE =
	"This animation can't be checked, so it can't be published. Choose a still picture instead.";

/** The sentence a video the node cannot sample gets (its `415` or `413`, T&S SN5). */
export const VIDEO_UNCHECKABLE =
	"This video can't be checked, so it can't be published. Try a shorter MP4, MOV or WebM file.";

/** The model versions a development simulation records. */
export const SIMULATED_VERSIONS = { simulated: "pj.dev.moderation" } as const;
// #endregion

// #region The request

/** One picture on its way to a public surface. */
export interface PublicationRequest {
	/** The library original's bytes, as stored. */
	bytes: Uint8Array;
	/** Its sniffed MIME (a processable still). */
	mime: string;
	purpose: PublicationPurpose;
	/** The library file being published: the screening row and any finding cite it. */
	itemId: string;
	/** Who asked to publish it: the notice goes to them, and a finding names them. */
	actorUserId: string;
	/** `pj.dev.moderation`, already read by a development build's route resolver. */
	override?: ModerationOverride | null;
	/** Longer edges to fit the same decoded original within, for the caller to publish (T3 (a)). */
	publishEdges?: readonly number[];
	/**
	 * A video being published (T&S SN5): its remuxed bytes, already stripped on the node
	 * (`video-remux.ts`). `bytes` and `mime` above are then its poster, screened as a picture of its
	 * own; the video goes to `/screen/video`, and the frames the node sampled to Sightengine.
	 */
	video?: { bytes: Uint8Array; mime: string };
}

/** What a screened picture hands back: the stills asked for in {@link PublicationRequest.publishEdges}. */
export interface ScreenedPicture {
	stills: EncodedImage[];
	source: StillsResult["source"];
	/** `false` when development let it through unscreened (the gate off). */
	screened: boolean;
}

/** One verdict as the database keeps it. */
export interface ScreeningRecord {
	itemId: string;
	purpose: PublicationPurpose;
	verdict: "clean" | "flagged";
	scores: PublicationScores;
	modelVersions: Record<string, string>;
	actorUserId: string;
	/** Set on the one flagged verdict that sends the correction notice. */
	notify: readonly PublicationRefusalCategory[];
}

/** Everything the gate reads besides the picture; a test supplies each. */
export interface PublicationGateDeps {
	/** `DENO_ENV === "development"`: the only environment that may skip or simulate. */
	development?: boolean;
	/** `MODERATION_BACKEND_LIVE`. */
	gate?: boolean;
	/** The node's settings, `null` when they are not usable. */
	config?: SafetyNodeConfig | null;
	fetch?: SafetyNodeFetch;
	/** The pipeline's `stills` job. */
	stills?: (job: StillsJob) => Promise<StillsResult>;
	/** `moderation_image_thresholds`, or `null` to let the node's env defaults decide. */
	thresholds?: () => Promise<ModerationImageThresholds | null>;
	/** Keep one verdict (and send its notice). */
	record?: (row: ScreeningRecord) => Promise<boolean>;
	/** File one automated finding. */
	file?: (finding: AutomatedFindingInput) => Promise<boolean>;
	/** `HOSTED_MODERATION_LIVE` (T&S SN4). */
	hostedGate?: boolean;
	/** Sightengine's credentials, `null` when they are not usable. */
	hostedConfig?: SightengineConfig | null;
	hostedFetch?: SightengineFetch;
	/** `moderation_hosted_thresholds`: the param, its defaults when absent, `null` when it is ill-formed. */
	hostedThresholds?: () => Promise<ModerationHostedThresholds | null>;
}
// #endregion

// #region Live edges

async function readThresholds(): Promise<ModerationImageThresholds | null> {
	try {
		const { data, error } = await getServiceClient().schema("security").from("platform_params")
			.select("value").eq("key", MODERATION_IMAGE_THRESHOLDS_PARAM).maybeSingle();
		if (error || !data) return null;
		const parsed = ModerationImageThresholdsSchema.safeParse((data as { value: unknown }).value);
		if (!parsed.success) {
			console.error(
				`[media:publication-gate] ${MODERATION_IMAGE_THRESHOLDS_PARAM} is not a threshold map`,
			);
			return null;
		}
		return parsed.data;
	} catch {
		return null;
	}
}

async function recordScreening(row: ScreeningRecord): Promise<boolean> {
	try {
		const { error } = await getServiceClient().schema("files").rpc("record_publication_screening", {
			p_item_id: row.itemId,
			p_purpose: row.purpose,
			p_verdict: row.verdict,
			p_scores: row.scores,
			p_model_versions: row.modelVersions,
			p_actor_user_id: row.actorUserId,
			p_notify: row.notify,
		});
		if (error) {
			console.error(
				`[media:publication-gate] the verdict on ${row.itemId} was not kept: ${error.code}`,
			);
		}
		return !error;
	} catch {
		return false;
	}
}

async function fileFinding(finding: AutomatedFindingInput): Promise<boolean> {
	const filed = await ReportsBackendService.fileAutomatedFinding(finding);
	if (!filed.ok) {
		console.error(
			`[media:publication-gate] the ${finding.detector} finding on ${finding.subjectId} was not filed`,
		);
	}
	return filed.ok;
}

const LIVE: Required<
	Pick<PublicationGateDeps, "stills" | "thresholds" | "record" | "file" | "hostedThresholds">
> = {
	stills: (job) => MediaPipeline.run(job),
	thresholds: readThresholds,
	record: recordScreening,
	file: fileFinding,
	hostedThresholds: readHostedThresholds,
};
// #endregion

// #region The node

/** The name `/screen/video` is sent each motion file under, by its sniffed MIME. */
const MOTION_FILE_NAMES: Readonly<Record<string, string>> = {
	"image/gif": "animation.gif",
	"video/mp4": "video.mp4",
	"video/quicktime": "video.mov",
	"video/webm": "video.webm",
};

/** What one route answered: a verdict, or why there is none. */
export type NodeAnswer =
	| { kind: "verdict"; verdict: MediaVerdict }
	| { kind: "unavailable" }
	| { kind: "refused"; message: string };

/**
 * Send one picture (`image`) or animation / video (`video`) to the node. `returnFrames` asks
 * `/screen/video` for the frames it sampled, for the hosted classifier to screen the same set.
 */
export async function screenOnNode(
	config: SafetyNodeConfig,
	route: "image" | "video",
	file: Blob,
	request: Pick<PublicationRequest, "purpose" | "itemId">,
	thresholds: ModerationImageThresholds | null,
	fetcher: SafetyNodeFetch | undefined,
	returnFrames = false,
): Promise<NodeAnswer> {
	const form = new FormData();
	form.append("purpose", NODE_PURPOSE[request.purpose]);
	form.append(
		route,
		file,
		route === "image" ? "still.webp" : MOTION_FILE_NAMES[file.type] ?? "video.mp4",
	);
	if (thresholds) form.append("moderation_image_thresholds", JSON.stringify(thresholds));
	if (route === "video" && returnFrames) form.append("return_frames", SCREEN_RETURN_FRAMES);
	const response = await callSafetyNode(config, {
		method: "POST",
		path: `/screen/${route}`,
		body: form,
		timeoutMs: route === "image"
			? SAFETY_NODE_TIMEOUT_MS.screenImage
			: SAFETY_NODE_TIMEOUT_MS.screenVideo,
		requestId: request.itemId,
	}, fetcher);
	if (!response) return { kind: "unavailable" };

	const body = await response.json().catch(() => null);
	if (response.status !== 200) {
		const typed = SafetyNodeErrorSchema.safeParse(body);
		console.error(
			`[media:publication-gate] /screen/${route} answered ${response.status}` +
				(typed.success ? ` ${typed.data.error}` : " (untyped)") + ` for ${request.itemId}`,
		);
		// An animation the node cannot sample (no known duration) or will not take is refused outright:
		// letting it through unsampled is what ruling T2 forbids.
		if (route === "video" && (response.status === 415 || response.status === 413)) {
			return {
				kind: "refused",
				message: file.type === "image/gif" ? ANIMATION_UNCHECKABLE : VIDEO_UNCHECKABLE,
			};
		}
		return { kind: "unavailable" };
	}
	const parsed = MediaVerdictSchema.safeParse(body);
	if (!parsed.success) {
		console.error(
			`[media:publication-gate] /screen/${route}'s 200 does not match the contract for ${request.itemId}`,
		);
		return { kind: "unavailable" };
	}
	return { kind: "verdict", verdict: parsed.data };
}

/** What one verdict found, and its row's scores (Tier 1's categories beside the node's). */
function judge(
	verdict: MediaVerdict,
): { found: PublicationRefusalCategory[]; scores: PublicationScores; tier1: string[] } {
	// Tier 1 over the OCR text, in memory: the node's Presidio misses what the corpus catches (a
	// call-led phone number, a payment handle). The text is never kept; only category names are.
	const tier1 = [...new Set(verdict.ocr_text.flatMap((text) => text ? piiCategories(text) : []))];
	const found: PublicationRefusalCategory[] = [];
	if (verdict.scores.categories.length > 0) found.push("nudity");
	if (verdict.scores.text_entities.length > 0 || tier1.length > 0) found.push("contact_details");
	return { found, scores: { ...verdict.scores, ...(tier1.length > 0 ? { tier1 } : {}) }, tier1 };
}

/** The highest score per label (or entity) across frames: what a finding's evidence carries. */
function topScores(rows: ReadonlyArray<{ key: string; score: number }>): Record<string, number> {
	const out: Record<string, number> = {};
	for (const r of rows) out[r.key] = Math.max(out[r.key] ?? 0, r.score);
	return out;
}
// #endregion

// #region The hosted classifier (T&S SN4)

/** The sentence a picture Sightengine will not read gets (its `media_error`): refused, never let through. */
export const PICTURE_UNCHECKABLE =
	"This picture can't be checked, so it can't be published. Choose another picture.";

/** How many pictures go to Sightengine at once. */
const HOSTED_CONCURRENCY = 4;

const VIOLENCE_LABELS: ReadonlySet<string> = new Set(SIGHTENGINE_VIOLENCE_CLASSES);
const HATE_LABELS: ReadonlySet<string> = new Set(SIGHTENGINE_OFFENSIVE_CLASSES);

/**
 * The labels one answer scored at or over their thresholds, or `null` when a threshold names a label
 * the answer does not carry (a changed response, read as no answer: fail closed).
 */
export function hostedLabels(
	body: SightengineImageResponse,
	thresholds: ModerationHostedThresholds["image"],
): Array<{ label: string; score: number }> | null {
	const found: Array<{ label: string; score: number }> = [];
	for (const [label, limit] of Object.entries(thresholds)) {
		if (limit === undefined) continue;
		const value = VIOLENCE_LABELS.has(label) ? body.violence.classes[label] : body.offensive[label];
		if (value === undefined) return null;
		if (value >= limit) found.push({ label, score: Math.round(value * 10_000) / 10_000 });
	}
	return found;
}

/** What the hosted screen needs besides the pictures. */
export interface HostedScreenContext {
	development: boolean;
	gate: boolean;
	config: SightengineConfig | null;
	fetch?: SightengineFetch;
	thresholds: () => Promise<ModerationHostedThresholds | null>;
	record: (row: ScreeningRecord) => Promise<boolean>;
	file: (finding: AutomatedFindingInput) => Promise<boolean>;
}

/**
 * Screen a public picture's still and frames with Sightengine (T&S SN4): resolves `true` when screened
 * clean, `false` when development let it through with the gate off; throws {@link MediaFlaggedError}
 * (422, with the notice and one finding per reason), {@link MediaRejectedError} (422) when Sightengine
 * will not read a picture, and {@link MediaUnavailableError} (503) when the screen could not run.
 * `pictures[0]` is the still every rendition is cut from; the rest are the node's sampled frames.
 */
export async function screenHosted(
	pictures: readonly Blob[],
	request: Pick<PublicationRequest, "purpose" | "itemId" | "actorUserId">,
	ctx: HostedScreenContext,
): Promise<boolean> {
	const id = request.itemId;
	// Built before any check: a purpose outside the Glass Front throws here and nothing is sent.
	const target = glassFrontImage(request.purpose);
	if (!ctx.gate || !ctx.config) {
		const why = ctx.gate
			? "SIGHTENGINE_API_USER / SIGHTENGINE_API_SECRET are not usable"
			: "HOSTED_MODERATION_LIVE is off";
		if (ctx.development) {
			console.info(`[media:publication-gate] published ${id} without the hosted screen: ${why}`);
			return false;
		}
		console.error(
			`[media:publication-gate] refused ${id}: ${why} in production, so nothing is published unscreened`,
		);
		throw new MediaUnavailableError(PUBLICATION_SCREEN_UNAVAILABLE);
	}
	const thresholds = await ctx.thresholds();
	if (!thresholds) throw new MediaUnavailableError(PUBLICATION_SCREEN_UNAVAILABLE);

	const config = ctx.config;
	const labels: Array<{ label: string; score: number; frame: number }> = [];
	for (let start = 0; start < pictures.length; start += HOSTED_CONCURRENCY) {
		const batch = pictures.slice(start, start + HOSTED_CONCURRENCY);
		const answers = await Promise.all(
			batch.map((picture) => checkImage(target, picture, config, ctx.fetch)),
		);
		for (const [offset, answer] of answers.entries()) {
			if (answer.kind === "unavailable") {
				throw new MediaUnavailableError(PUBLICATION_SCREEN_UNAVAILABLE);
			}
			if (answer.kind === "refused") throw new MediaRejectedError(PICTURE_UNCHECKABLE);
			const found = hostedLabels(answer.body, thresholds.image);
			if (!found) {
				console.error(
					`[media:publication-gate] Sightengine's answer for ${id} lacks a class the thresholds name`,
				);
				throw new MediaUnavailableError(PUBLICATION_SCREEN_UNAVAILABLE);
			}
			labels.push(...found.map((f) => ({ ...f, frame: start + offset })));
		}
	}

	const found: PublicationRefusalCategory[] = [];
	if (labels.some((l) => VIOLENCE_LABELS.has(l.label))) found.push("violence");
	if (labels.some((l) => HATE_LABELS.has(l.label))) found.push("hate_symbols");
	const kept = await ctx.record({
		itemId: id,
		purpose: request.purpose,
		verdict: found.length > 0 ? "flagged" : "clean",
		scores: { frames: pictures.length, categories: labels, text_entities: [] },
		modelVersions: { sightengine: SIGHTENGINE_MODEL_VERSION },
		actorUserId: request.actorUserId,
		notify: found,
	});
	if (found.length === 0) {
		// Every verdict is kept (EPI §6.3): a clean one the database would not take is not published.
		if (!kept) throw new MediaUnavailableError(PUBLICATION_SCREEN_UNAVAILABLE);
		return true;
	}
	for (const [reason, set] of [["violence", VIOLENCE_LABELS], ["hate", HATE_LABELS]] as const) {
		const scores = topScores(
			labels.filter((l) => set.has(l.label)).map((l) => ({ key: l.label, score: l.score })),
		);
		if (Object.keys(scores).length === 0) continue;
		await ctx.file({
			detector: "sightengine",
			subjectType: "file",
			subjectId: id,
			reportedUserId: request.actorUserId,
			reason,
			evidence: {
				ids: [id],
				categories: Object.keys(scores),
				scores,
				model: "sightengine",
				version: SIGHTENGINE_MODEL_VERSION,
			},
		});
	}
	console.warn(
		`[media:publication-gate] refused ${id} for ${request.purpose}: ${
			found.join(", ")
		} (Sightengine)`,
	);
	throw new MediaFlaggedError(found);
}

/** A node-returned frame's bytes as a WebP blob; `null` when it is not base64. */
export function frameBlob(frame: string): Blob | null {
	try {
		const binary = atob(frame);
		const bytes = new Uint8Array(binary.length);
		for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
		return bytes.length > 0 ? new Blob([bytes], { type: "image/webp" }) : null;
	} catch {
		return null;
	}
}
// #endregion

// #region The gate

/**
 * Screen one picture for a public surface. Resolves with the stills the caller publishes when it may;
 * throws {@link MediaFlaggedError} (422) when it may not, {@link MediaRejectedError} (422) when the
 * picture cannot be read or an animation cannot be sampled, and {@link MediaUnavailableError} (503)
 * when the screen could not run.
 */
export async function screenForPublication(
	request: PublicationRequest,
	deps: PublicationGateDeps = {},
): Promise<ScreenedPicture> {
	const env =
		deps.development === undefined || deps.gate === undefined || deps.hostedGate === undefined
			? serverEnv()
			: null;
	const development = deps.development ?? env?.appEnv === "development";
	const gate = deps.gate ?? env?.moderationBackendLive ?? false;
	const live = { ...LIVE, ...deps };
	const hosted: HostedScreenContext = {
		development,
		gate: deps.hostedGate ?? env?.hostedModerationLive ?? false,
		config: deps.hostedConfig !== undefined ? deps.hostedConfig : sightengineConfig(),
		fetch: deps.hostedFetch,
		thresholds: live.hostedThresholds,
		record: live.record,
		file: live.file,
	};
	const id = request.itemId;

	const decoded = await live.stills({
		kind: "stills",
		bytes: request.bytes,
		mime: request.mime,
		edges: [SCREEN_STILL_MAX_EDGE, ...(request.publishEdges ?? [])],
		quality: SCREEN_STILL_QUALITY,
	});
	const [still, ...stills] = decoded.stills;
	const out: ScreenedPicture = { stills, source: decoded.source, screened: true };

	const override = development ? request.override ?? null : null;
	if (override === "unavailable") throw new MediaUnavailableError(PUBLICATION_SCREEN_UNAVAILABLE);
	if (override === "clean" || override === "flagged") {
		console.info(`[media:publication-gate] pj.dev.moderation=${override} answered for ${id}`);
		const found: PublicationRefusalCategory[] = override === "flagged" ? ["nudity"] : [];
		const scores: PublicationScores = {
			frames: 1,
			categories: override === "flagged"
				? [{ label: "FEMALE_BREAST_EXPOSED", score: 0.99, frame: 0 }]
				: [],
			text_entities: [],
		};
		await live.record({
			itemId: id,
			purpose: request.purpose,
			verdict: override,
			scores,
			modelVersions: { ...SIMULATED_VERSIONS },
			actorUserId: request.actorUserId,
			notify: found,
		});
		if (override === "clean") return out;
		await live.file({
			detector: "nudenet",
			subjectType: "file",
			subjectId: id,
			reportedUserId: request.actorUserId,
			reason: "sexual_content",
			evidence: {
				ids: [id],
				categories: ["FEMALE_BREAST_EXPOSED"],
				scores: { FEMALE_BREAST_EXPOSED: 0.99 },
				model: "simulated",
			},
		});
		throw new MediaFlaggedError(found);
	}

	const config = deps.config !== undefined ? deps.config : safetyNodeConfig();
	if (!gate || !config) {
		const why = gate
			? "SAFETY_NODE_URL / SAFETY_NODE_TOKEN are not usable"
			: "MODERATION_BACKEND_LIVE is off";
		if (development) {
			console.info(`[media:publication-gate] published ${id} unscreened: ${why}`);
			return { ...out, screened: false };
		}
		console.error(
			`[media:publication-gate] refused ${id}: ${why} in production, so nothing is published unscreened`,
		);
		throw new MediaUnavailableError(PUBLICATION_SCREEN_UNAVAILABLE);
	}

	const thresholds = await live.thresholds();
	const answers: Array<{ route: "image" | "video"; verdict: MediaVerdict }> = [];
	const image = await screenOnNode(
		config,
		"image",
		new Blob([still.bytes as BlobPart], { type: "image/webp" }),
		request,
		thresholds,
		deps.fetch,
	);
	if (image.kind === "unavailable") throw new MediaUnavailableError(PUBLICATION_SCREEN_UNAVAILABLE);
	if (image.kind === "refused") throw new MediaRejectedError(image.message);
	answers.push({ route: "image", verdict: image.verdict });
	// An animated GIF is screened frame by frame too (ruling T2); the still above is its first frame,
	// the thumbnail every rendition of it is cut from. A video (T&S SN5) is screened the same way, on
	// its remuxed bytes, and the still above is its poster, screened as a picture of its own.
	let frames: string[] | undefined;
	const motion = request.video
		? new Blob([request.video.bytes as BlobPart], { type: request.video.mime })
		: decoded.source.animated && request.mime === "image/gif"
		? new Blob([request.bytes as BlobPart], { type: "image/gif" })
		: null;
	if (motion) {
		const video = await screenOnNode(
			config,
			"video",
			motion,
			request,
			thresholds,
			deps.fetch,
			hosted.gate && hosted.config !== null,
		);
		if (video.kind === "unavailable") {
			throw new MediaUnavailableError(PUBLICATION_SCREEN_UNAVAILABLE);
		}
		if (video.kind === "refused") throw new MediaRejectedError(video.message);
		answers.push({ route: "video", verdict: video.verdict });
		frames = video.verdict.frames;
	}

	const judged = answers.map((a) => ({ ...a, ...judge(a.verdict) }));
	const found = [...new Set(judged.flatMap((j) => j.found))];
	let notified = false;
	for (const j of judged) {
		const flagged = j.found.length > 0;
		const notify = flagged && !notified ? found : [];
		if (notify.length > 0) notified = true;
		const kept = await live.record({
			itemId: id,
			purpose: request.purpose,
			verdict: flagged ? "flagged" : "clean",
			scores: j.scores,
			modelVersions: { ...j.verdict.version },
			actorUserId: request.actorUserId,
			notify,
		});
		// Every verdict is kept (EPI §6.3): a clean one the database would not take is not published.
		if (!kept && found.length === 0) {
			throw new MediaUnavailableError(PUBLICATION_SCREEN_UNAVAILABLE);
		}
	}
	if (found.length === 0) {
		// The node passed it: Sightengine screens the same still and, for an animation or a video, the
		// same frames.
		const pictures: Blob[] = [new Blob([still.bytes as BlobPart], { type: "image/webp" })];
		if (motion && hosted.gate && hosted.config) {
			const blobs = (frames ?? []).map(frameBlob);
			if (blobs.length === 0 || blobs.some((b) => b === null)) {
				console.error(`[media:publication-gate] /screen/video returned no usable frames for ${id}`);
				throw new MediaUnavailableError(PUBLICATION_SCREEN_UNAVAILABLE);
			}
			pictures.push(...blobs as Blob[]);
		}
		frames = undefined;
		const screened = await screenHosted(pictures, request, hosted);
		return screened ? out : { ...out, screened: false };
	}
	frames = undefined;

	const labels = judged.flatMap((j) =>
		j.verdict.scores.categories.map((c) => ({ key: c.label, score: c.score }))
	);
	const entities = judged.flatMap((j) => [
		...j.verdict.scores.text_entities.map((e) => ({ key: e.entity_type, score: e.score })),
		...j.tier1.map((category) => ({ key: `tier1:${category}`, score: 1 })),
	]);
	const version = judged[0].verdict.version.nudenet.slice(0, 64);
	if (labels.length > 0) {
		const scores = topScores(labels);
		await live.file({
			detector: "nudenet",
			subjectType: "file",
			subjectId: id,
			reportedUserId: request.actorUserId,
			reason: "sexual_content",
			evidence: {
				ids: [id],
				categories: Object.keys(scores),
				scores,
				model: "nudenet+ocr",
				version,
			},
		});
	}
	if (entities.length > 0) {
		const scores = topScores(entities);
		await live.file({
			detector: "ocr",
			subjectType: "file",
			subjectId: id,
			reportedUserId: request.actorUserId,
			reason: "contact_leakage",
			evidence: {
				ids: [id],
				categories: Object.keys(scores),
				scores,
				model: "nudenet+ocr",
				version,
			},
		});
	}
	console.warn(
		`[media:publication-gate] refused ${id} for ${request.purpose}: ${found.join(", ")}`,
	);
	throw new MediaFlaggedError(found);
}
// #endregion
