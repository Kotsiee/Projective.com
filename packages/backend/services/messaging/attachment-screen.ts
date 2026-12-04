import {
	EXPLICIT_CONTENT_BLOCKED,
	MEDIA_NOT_ALLOWED_HERE,
	MESSAGE_MEDIA_UNCHECKABLE,
	MESSAGE_SCREEN_LABELS,
	MESSAGE_SCREEN_UNAVAILABLE,
	MESSAGE_SUGGESTIVE_THRESHOLDS,
	messageScreenRouteOf,
	type ModerationImageThresholds,
	DEFAULT_MODERATION_IMAGE_THRESHOLDS,
	SCREEN_STILL_MAX_EDGE,
	SCREEN_STILL_QUALITY,
	SUGGESTIVE_CONTENT_BLOCKED,
} from "@projective/types/files";
import type { AutomatedFindingInput } from "@projective/types/ops";
import { serverEnv } from "../../core/env.ts";
import {
	type SafetyNodeConfig,
	safetyNodeConfig,
	type SafetyNodeFetch,
} from "../../core/safety-node.ts";
import { getServiceClient, getUserClient } from "../../core/supabase.ts";
import { downloadObject } from "../../core/storage-signed.ts";
import type { StillsJob, StillsResult } from "../media/image-jobs.ts";
import { MediaPipeline } from "../media/pipeline.ts";
import { type NodeAnswer, readThresholds, screenOnNode } from "../media/publication-gate.ts";
import { ReportsBackendService } from "../moderation/ReportsBackendService.ts";
import type { WriteRefusal } from "../projects/live-writes.ts";
import type { ReadActor } from "../read-actor.ts";
import { commsClient } from "./live-queries.ts";
import { sendIsPreEngagement } from "./send-screen.ts";

/**
 * attachment-screen — the pre-hire attachment screen at the send door (PRODUCT_SPEC §Messaging 1.C,
 * the creative safe harbor's limit; Decision #684).
 *
 * The private zone is report-driven (Decision #148): nothing a person sends inside a project room, a
 * team's or business's room (`entity_channel`), or a conversation between people who are already
 * connected or have had an escrow funded between them, is scanned. The carve-out is the direct
 * conversation before a hire (`dm`, `group`, `service_inquiry`), in two tiers, each screened on the
 * self-hosted safety node BEFORE `comms.send_message` writes anything:
 *
 * - **explicit** — exposed nudity is refused for the whole pre-hire phase, as
 *   `comms.fn_send_is_pre_engagement` answers it (Decision #683, the predicate the profanity mask
 *   reads);
 * - **suggestive** — lingerie, swimwear and other covered labels are refused only on a first
 *   contact: a pre-hire thread no other participant has sent a human message in yet. Once the other
 *   side has written, suggestive media goes through; explicit media still waits for a hire.
 *
 * One rule outranks every phase: a conversation somebody under 18 is part of, the sender included
 * (`comms.fn_send_reaches_minor`), is screened for both tiers always, in a project room and an entity
 * channel too, because explicit or suggestive media is never shown to a minor (the owner's rule,
 * 2026-12-03). Its refusals name nobody and no age ({@link MEDIA_NOT_ALLOWED_HERE}), and either tier
 * found there files a `child_safety` finding, which the review queue takes first.
 *
 * {@link screenAttachments} runs after Tier 1's text screen and before the insert:
 *
 * 1. **Scope.** {@link threadScreenScope} / {@link roomScreenScope}: the minor door and the pre-hire
 *    door together, then, before a hire only, {@link threadIsFirstContact} (an auto-reply is not an
 *    answer, exactly as `comms.tg_dm_auto_reply`'s first-contact test reads it). A lookup that throws
 *    is taken as its screening answer (fails closed).
 * 2. **Which files.** Only pictures (`image/jpeg|png|gif|webp`) and videos (`video/mp4|quicktime|webm`),
 *    by the MIME the upload pipeline sniffed. Everything else already passed the pipeline's own
 *    quarantine: the byte sniff, the refusal of programs, scripts and disk images (#396, #662), and the
 *    ClamAV scan (SN2), before the file ever reached the sender's library.
 * 3. **The node.** A still is decoded and fit within 1280 px and sent to `POST /screen/image`; an
 *    animated GIF also goes to `POST /screen/video`, and a video goes there as stored (the node samples
 *    one frame every 2 s, at most 30, the first and last always). One call per file carries both tiers'
 *    labels: the `moderation_image_thresholds` param narrowed to NudeNet's exposed labels, and, on a
 *    first contact, {@link MESSAGE_SUGGESTIVE_THRESHOLDS}. OCR's contact entities are a public-zone
 *    rule, so a message screen never waits on Presidio.
 * 4. **Verdict.** Any exposed label → `422`, `errors.attachmentIds = "explicit_content"`,
 *    `details.blocked = true`, and one automated `nudenet` finding (ids and scores only) for the review
 *    queue. Only covered labels → `422` `"suggestive_content"`, with no finding: suggestive media
 *    breaks no rule, it is only held back from a stranger's first message. A video the node cannot
 *    sample is refused (`unsafe_file`): unverified media is never let through. A node that did not
 *    answer → `503`, nothing sent, retryable.
 *
 * The gate fails closed: production without `MODERATION_BACKEND_LIVE` or a usable node answers every
 * screened send with the `503`. Development sends unscreened after one log line, and
 * `pj.dev.moderation` simulates each verdict there (`flagged` is the explicit tier).
 *
 * Nothing here keeps a byte: the file is read once from the sender's library, sent to the node and
 * dropped. Sightengine is never asked (it is sent public-zone material only, EPI §3.4). The sender's
 * library copy is left untouched and private, as a refused publication's is.
 */

// #region Shapes
/** One file a message carries, as the screen reads it (`files.items`). */
export interface MessageFileRow {
	id: string;
	mime: string | null;
	bucket: string | null;
	path: string | null;
	size: number | null;
}

/** Which tiers a send's pictures and videos are screened for. `suggestive` implies `explicit`. */
export interface MessageScreenScope {
	/** Exposed nudity is refused: before a hire (Decision #683), or with a minor present. */
	explicit: boolean;
	/** Covered labels are refused too: a pre-hire first contact, or with a minor present. */
	suggestive: boolean;
	/** Somebody under 18 is part of the conversation, or nobody could say (both tiers, always). */
	minor: boolean;
}

/** A conversation whose attachments are never screened. */
export const UNSCREENED: MessageScreenScope = { explicit: false, suggestive: false, minor: false };

/** Both tiers before a hire: a first contact. */
export const FIRST_CONTACT_SCOPE: MessageScreenScope = {
	explicit: true,
	suggestive: true,
	minor: false,
};

/** Both tiers in every phase: a conversation a minor is part of, or one the minor door could not read. */
export const MINOR_SCOPE: MessageScreenScope = { explicit: true, suggestive: true, minor: true };

/** How the door tells the screen which tiers this conversation's attachments are screened for. */
export interface AttachmentScreenPorts {
	/** The conversation's scope. May throw: the screen then runs as {@link MINOR_SCOPE} (fails closed). */
	scope: () => Promise<MessageScreenScope>;
}

/** The ports of a conversation that is never screened (a project room, an entity room, a fixture). */
export const NOT_SCREENED: AttachmentScreenPorts = { scope: () => Promise.resolve(UNSCREENED) };

/** Everything the screen reads besides the actor and the ids; a test supplies each. */
export interface AttachmentScreenDeps {
	/** `DENO_ENV === "development"`: the only environment that may skip or simulate. */
	development?: boolean;
	/** `MODERATION_BACKEND_LIVE`. */
	gate?: boolean;
	/** The node's settings, `null` when they are not usable. */
	config?: SafetyNodeConfig | null;
	fetch?: SafetyNodeFetch;
	/** Read the carried files' rows. */
	rows?: (ids: readonly string[]) => Promise<MessageFileRow[]>;
	/** Read one file's stored bytes; `null` when storage has none. */
	bytes?: (row: MessageFileRow) => Promise<Uint8Array | null>;
	/** The pipeline's `stills` job. */
	stills?: (job: StillsJob) => Promise<StillsResult>;
	/** `moderation_image_thresholds`, or `null` to fall back to the platform defaults. */
	thresholds?: () => Promise<ModerationImageThresholds | null>;
	/** File one automated finding. */
	file?: (finding: AutomatedFindingInput) => Promise<boolean>;
}

/** The largest video the node's `/screen/video` takes (its gateway refuses more with a `413`). */
export const MESSAGE_SCREEN_VIDEO_MAX_BYTES = 64 * 1024 * 1024;
// #endregion

// #region Refusals
/**
 * The `422` a send carrying explicit media answers: nothing written, never retried. With a minor
 * present the words name no phase, no person and no age.
 */
export function explicitContentRefusal(minor = false): WriteRefusal {
	return {
		status: 422,
		message: minor ? MEDIA_NOT_ALLOWED_HERE : EXPLICIT_CONTENT_BLOCKED,
		errors: { attachmentIds: "explicit_content" },
		details: { blocked: true, reason: "explicit_content" },
	};
}

/** The `422` a send carrying suggestive media answers: nothing written, never retried. */
export function suggestiveContentRefusal(minor = false): WriteRefusal {
	return {
		status: 422,
		message: minor ? MEDIA_NOT_ALLOWED_HERE : SUGGESTIVE_CONTENT_BLOCKED,
		errors: { attachmentIds: "suggestive_content" },
		details: { blocked: true, reason: "suggestive_content" },
	};
}

/** The `422` a screened send carrying media the node cannot sample answers: unverified, so refused. */
export function uncheckableRefusal(): WriteRefusal {
	return {
		status: 422,
		message: MESSAGE_MEDIA_UNCHECKABLE,
		errors: { attachmentIds: "unsafe_file" },
		details: { blocked: true, reason: "unsafe_file" },
	};
}

/** The `503` a screened send answers when the screen could not run: nothing written, retryable. */
export function screenUnavailable(): WriteRefusal {
	return { status: 503, message: MESSAGE_SCREEN_UNAVAILABLE };
}
// #endregion

// #region Scope
/** The lookups a scope is read from; each may throw. */
export interface ScreenScopeLookups {
	/** `comms.fn_send_reaches_minor` for this conversation. */
	reachesMinor: () => Promise<boolean>;
	/** `comms.fn_send_is_pre_engagement` for this conversation; a room's is never asked (#148). */
	preHire: () => Promise<boolean>;
	/** {@link threadIsFirstContact} for this conversation. */
	firstContact: () => Promise<boolean>;
}

/** A lookup's answer, or `fallback` (its screening answer) when it throws. */
async function answerOr(
	lookup: () => Promise<boolean>,
	fallback: boolean,
	what: string,
): Promise<boolean> {
	try {
		return await lookup();
	} catch (error) {
		console.warn(`[messaging:attachment-screen] ${what} lookup failed, screening: ${reasonOf(error)}`);
		return fallback;
	}
}

/**
 * A conversation's {@link MessageScreenScope}. A minor present → both tiers, whatever the phase.
 * Otherwise: none once the pair is connected or has funded an escrow; the explicit tier before a hire;
 * both tiers on a pre-hire first contact. The minor and pre-hire doors are asked together; the
 * first-contact read runs only before a hire. A lookup that throws is taken as its screening answer (a
 * minor; pre-hire; a first contact), so a failure never lets media through unscreened.
 */
export async function screenScopeOf(lookups: ScreenScopeLookups): Promise<MessageScreenScope> {
	const [minor, preHire] = await Promise.all([
		answerOr(lookups.reachesMinor, true, "minor"),
		answerOr(lookups.preHire, true, "pre-hire"),
	]);
	if (minor) return MINOR_SCOPE;
	if (!preHire) return UNSCREENED;
	const firstContact = await answerOr(lookups.firstContact, true, "first-contact");
	return firstContact ? FIRST_CONTACT_SCOPE : { explicit: true, suggestive: false, minor: false };
}

/**
 * `comms.fn_send_reaches_minor` under the caller's JWT: whether somebody under 18 (the caller
 * included) is part of the room or thread `container` names. Throws on a failed call.
 */
export async function sendReachesMinor(
	actor: ReadActor & { accessToken: string },
	kind: "room" | "thread",
	container: string,
): Promise<boolean> {
	const { data, error } = await getUserClient(actor.accessToken).schema("comms").rpc(
		"fn_send_reaches_minor",
		{ p_kind: kind, p_container: container },
	);
	if (error) throw new Error(`comms.fn_send_reaches_minor failed: ${error.code ?? error.message}`);
	return data === true;
}

/** The live scope of a send into DM thread `threadId`, every lookup under the caller's JWT. */
export function threadScreenScope(
	actor: ReadActor & { accessToken: string },
	threadId: string,
): Promise<MessageScreenScope> {
	return screenScopeOf({
		reachesMinor: () => sendReachesMinor(actor, "thread", threadId),
		preHire: () => sendIsPreEngagement(actor, "thread", threadId),
		firstContact: () => threadIsFirstContact(actor, threadId),
	});
}

/**
 * The live scope of a send into project room `roomId`: screened only when a minor is part of it. The
 * creative safe harbor keeps every other room unscreened in every phase (Decision #148; the owner's
 * ruling, 2026-12-03).
 */
export function roomScreenScope(
	actor: ReadActor & { accessToken: string },
	roomId: string,
): Promise<MessageScreenScope> {
	return screenScopeOf({
		reachesMinor: () => sendReachesMinor(actor, "room", roomId),
		preHire: () => Promise.resolve(false),
		firstContact: () => Promise.resolve(false),
	});
}

/**
 * Whether a send into `threadId` is a first contact: the thread is a person-to-person conversation
 * (not a team's or business's room) and nobody but the caller has sent a human message in it yet.
 * Read under the caller's JWT, so RLS confines it to a thread they belong to. Throws on a failed read.
 */
export async function threadIsFirstContact(
	actor: ReadActor & { accessToken: string },
	threadId: string,
): Promise<boolean> {
	const db = commsClient(actor);
	const [thread, answered] = await Promise.all([
		db.from("dm_threads").select("kind").eq("id", threadId).maybeSingle(),
		db.from("dm_messages")
			.select("id")
			.eq("thread_id", threadId)
			.neq("sender_user_id", actor.userId)
			.is("auto_response_id", null)
			.is("deleted_at", null)
			.limit(1),
	]);
	if (thread.error) throw new Error(`comms.dm_threads read failed: ${thread.error.message}`);
	if (answered.error) throw new Error(`comms.dm_messages read failed: ${answered.error.message}`);
	if ((thread.data as { kind?: string } | null)?.kind === "entity_channel") return false;
	return (answered.data ?? []).length === 0;
}
// #endregion

// #region Live edges
async function readRows(ids: readonly string[]): Promise<MessageFileRow[]> {
	const { data, error } = await getServiceClient().schema("files").from("items")
		.select("id, mime_type, bucket_id, storage_path, size_bytes")
		.in("id", [...ids]);
	if (error) throw new Error(`files.items read failed: ${error.code ?? error.message}`);
	return ((data ?? []) as Array<Record<string, unknown>>).map((r) => ({
		id: String(r.id),
		mime: typeof r.mime_type === "string" ? r.mime_type : null,
		bucket: typeof r.bucket_id === "string" ? r.bucket_id : null,
		path: typeof r.storage_path === "string" ? r.storage_path : null,
		size: typeof r.size_bytes === "number" ? r.size_bytes : null,
	}));
}

function readBytes(row: MessageFileRow): Promise<Uint8Array | null> {
	if (!row.bucket || !row.path) return Promise.resolve(null);
	return downloadObject(row.bucket, row.path);
}

async function fileFinding(finding: AutomatedFindingInput): Promise<boolean> {
	const filed = await ReportsBackendService.fileAutomatedFinding(finding);
	if (!filed.ok) {
		console.error(
			`[messaging:attachment-screen] the ${finding.detector} finding on ${finding.subjectId} was not filed`,
		);
	}
	return filed.ok;
}

const LIVE: Required<Pick<AttachmentScreenDeps, "rows" | "bytes" | "stills" | "thresholds" | "file">> =
	{
		rows: readRows,
		bytes: readBytes,
		stills: (job) => MediaPipeline.run(job),
		thresholds: readThresholds,
		file: fileFinding,
	};
// #endregion

// #region The screen
/**
 * The thresholds a message screen sends: the param's NudeNet exposed labels (or the platform
 * defaults' when the param names none), never an OCR entity; on a first contact, the suggestive
 * tier's covered labels as well.
 */
export function messageThresholds(
	param: ModerationImageThresholds | null,
	scope: Pick<MessageScreenScope, "suggestive"> = { suggestive: false },
): ModerationImageThresholds {
	const pick = (source: Readonly<Record<string, number>>) =>
		Object.fromEntries(
			Object.entries(source).filter(([label]) => MESSAGE_SCREEN_LABELS.includes(label)),
		);
	const fromParam = param ? pick(param) : {};
	const explicit = Object.keys(fromParam).length > 0
		? fromParam
		: pick(DEFAULT_MODERATION_IMAGE_THRESHOLDS);
	return scope.suggestive ? { ...explicit, ...MESSAGE_SUGGESTIVE_THRESHOLDS } : explicit;
}

/** The exposed labels among a flagged file's scores: any one is the explicit tier. */
function exposedOf(scores: Record<string, number>): string[] {
	return Object.keys(scores).filter((label) => MESSAGE_SCREEN_LABELS.includes(label));
}

/** The covered labels among a flagged file's scores: the suggestive tier, where it applies. */
function coveredOf(scores: Record<string, number>): string[] {
	return Object.keys(scores).filter((label) => label in MESSAGE_SUGGESTIVE_THRESHOLDS);
}

/** What screening one file came to. */
type FileOutcome =
	| { kind: "clean" }
	| { kind: "flagged"; scores: Record<string, number>; version: string }
	| { kind: "uncheckable" }
	| { kind: "unavailable" };

/** The exposed labels one verdict found, highest score per label. */
function labelsOf(answer: Extract<NodeAnswer, { kind: "verdict" }>): Record<string, number> {
	const out: Record<string, number> = {};
	for (const c of answer.verdict.scores.categories) {
		out[c.label] = Math.max(out[c.label] ?? 0, c.score);
	}
	return out;
}

/** Screen one stored picture or video on the node. */
async function screenFile(
	row: MessageFileRow,
	route: "still" | "video",
	config: SafetyNodeConfig,
	thresholds: ModerationImageThresholds,
	live: typeof LIVE,
	fetcher: SafetyNodeFetch | undefined,
): Promise<FileOutcome> {
	if (route === "video" && (row.size ?? 0) > MESSAGE_SCREEN_VIDEO_MAX_BYTES) {
		return { kind: "uncheckable" };
	}
	const bytes = await live.bytes(row);
	if (!bytes) return { kind: "unavailable" };
	const subject = { nodePurpose: "message" as const, itemId: row.id };
	const mime = (row.mime ?? "").toLowerCase();

	const answers: NodeAnswer[] = [];
	if (route === "still") {
		let decoded: StillsResult;
		try {
			decoded = await live.stills({
				kind: "stills",
				bytes,
				mime,
				edges: [SCREEN_STILL_MAX_EDGE],
				quality: SCREEN_STILL_QUALITY,
			});
		} catch {
			// A picture the pipeline cannot read cannot be shown to be clean.
			return { kind: "uncheckable" };
		}
		const still = decoded.stills[0];
		if (!still) return { kind: "uncheckable" };
		answers.push(
			await screenOnNode(
				config,
				"image",
				new Blob([still.bytes as BlobPart], { type: "image/webp" }),
				subject,
				thresholds,
				fetcher,
			),
		);
		if (decoded.source.animated && mime === "image/gif") {
			answers.push(
				await screenOnNode(
					config,
					"video",
					new Blob([bytes as BlobPart], { type: "image/gif" }),
					subject,
					thresholds,
					fetcher,
				),
			);
		}
	} else {
		answers.push(
			await screenOnNode(
				config,
				"video",
				new Blob([bytes as BlobPart], { type: mime }),
				subject,
				thresholds,
				fetcher,
			),
		);
	}

	const scores: Record<string, number> = {};
	let version = "";
	for (const answer of answers) {
		if (answer.kind === "unavailable") return { kind: "unavailable" };
		if (answer.kind === "refused") return { kind: "uncheckable" };
		for (const [label, score] of Object.entries(labelsOf(answer))) {
			scores[label] = Math.max(scores[label] ?? 0, score);
		}
		version ||= answer.verdict.version.nudenet.slice(0, 64);
	}
	return Object.keys(scores).length > 0 ? { kind: "flagged", scores, version } : { kind: "clean" };
}

/**
 * Screen a send's files for the tiers its conversation is in: `null` lets the send go on to its
 * insert; otherwise the refusal to answer with ({@link explicitContentRefusal},
 * {@link suggestiveContentRefusal}, {@link uncheckableRefusal}, {@link screenUnavailable}). Explicit
 * media outranks suggestive: every file is screened before a suggestive refusal is given, so an
 * explicit file later in the message is still found and filed. `fileIds` are every file the message
 * carries, copies and link shares alike.
 */
export async function screenAttachments(
	actor: ReadActor,
	fileIds: readonly string[],
	ports: AttachmentScreenPorts,
	deps: AttachmentScreenDeps = {},
): Promise<WriteRefusal | null> {
	const ids = [...new Set(fileIds)];
	if (ids.length === 0) return null;
	let scope: MessageScreenScope;
	try {
		scope = await ports.scope();
	} catch (error) {
		console.warn(`[messaging:attachment-screen] scope lookup failed, screening: ${reasonOf(error)}`);
		scope = MINOR_SCOPE;
	}
	if (!scope.explicit && !scope.suggestive) return null;
	scope = { ...scope, explicit: true };
	const reason = scope.minor ? "child_safety" : "sexual_content";

	const env = deps.development === undefined || deps.gate === undefined ? serverEnv() : null;
	const development = deps.development ?? env?.appEnv === "development";
	const gate = deps.gate ?? env?.moderationBackendLive ?? false;
	const live = { ...LIVE, ...deps } as typeof LIVE;

	let rows: MessageFileRow[];
	try {
		rows = await live.rows(ids);
	} catch (error) {
		console.error(`[messaging:attachment-screen] ${reasonOf(error)}`);
		return screenUnavailable();
	}
	const screened = rows.flatMap((row) => {
		const route = messageScreenRouteOf(row.mime);
		return route ? [{ row, route }] : [];
	});
	if (screened.length === 0) return null;

	const override = development ? actor.moderationOverride ?? null : null;
	if (override === "unavailable") return screenUnavailable();
	if (override === "clean") {
		console.info(`[messaging:attachment-screen] pj.dev.moderation=clean answered`);
		return null;
	}
	if (override === "suggestive") {
		// Covered labels only (Decision #686's dev position): held back where the suggestive tier
		// applies, as a real covered-only verdict is; a minor's room files its child_safety finding.
		const id = screened[0].row.id;
		console.info(`[messaging:attachment-screen] pj.dev.moderation=suggestive answered for ${id}`);
		if (!scope.suggestive) return null;
		if (scope.minor) {
			await live.file({
				detector: "nudenet",
				subjectType: "file",
				subjectId: id,
				reportedUserId: actor.userId,
				reason,
				evidence: {
					ids: [id],
					categories: ["FEMALE_BREAST_COVERED"],
					scores: { FEMALE_BREAST_COVERED: 0.71 },
					model: "simulated",
				},
			});
		}
		return suggestiveContentRefusal(scope.minor);
	}
	if (override === "flagged") {
		const id = screened[0].row.id;
		console.info(`[messaging:attachment-screen] pj.dev.moderation=flagged answered for ${id}`);
		await live.file({
			detector: "nudenet",
			subjectType: "file",
			subjectId: id,
			reportedUserId: actor.userId,
			reason,
			evidence: {
				ids: [id],
				categories: ["FEMALE_BREAST_EXPOSED"],
				scores: { FEMALE_BREAST_EXPOSED: 0.99 },
				model: "simulated",
			},
		});
		return explicitContentRefusal(scope.minor);
	}

	const config = deps.config !== undefined ? deps.config : safetyNodeConfig();
	if (!gate || !config) {
		const why = gate
			? "SAFETY_NODE_URL / SAFETY_NODE_TOKEN are not usable"
			: "MODERATION_BACKEND_LIVE is off";
		if (development) {
			console.info(
				`[messaging:attachment-screen] sent ${screened.length} screened file(s) unscreened: ${why}`,
			);
			return null;
		}
		console.error(
			`[messaging:attachment-screen] refused a screened send: ${why} in production, so nothing is sent unscreened`,
		);
		return screenUnavailable();
	}

	const thresholds = messageThresholds(await live.thresholds(), scope);
	let suggestive: { id: string; scores: Record<string, number>; version: string } | null = null;
	for (const { row, route } of screened) {
		const outcome = await screenFile(row, route, config, thresholds, live, deps.fetch);
		if (outcome.kind === "clean") continue;
		if (outcome.kind === "unavailable") return screenUnavailable();
		if (outcome.kind === "uncheckable") {
			console.warn(`[messaging:attachment-screen] refused ${row.id}: the node could not sample it`);
			return uncheckableRefusal();
		}
		if (exposedOf(outcome.scores).length === 0) {
			// Covered labels only: held back where the suggestive tier applies (filed only where a minor
			// would have seen it); anywhere else, or any other label, is not this screen's concern.
			if (scope.suggestive && coveredOf(outcome.scores).length > 0) {
				suggestive ??= { id: row.id, scores: outcome.scores, version: outcome.version };
			}
			continue;
		}
		await live.file({
			detector: "nudenet",
			subjectType: "file",
			subjectId: row.id,
			reportedUserId: actor.userId,
			reason,
			evidence: {
				ids: [row.id],
				categories: Object.keys(outcome.scores),
				scores: outcome.scores,
				model: "nudenet+ocr",
				...(outcome.version ? { version: outcome.version } : {}),
			},
		});
		console.warn(
			`[messaging:attachment-screen] blocked a ${scope.minor ? "minor-audience" : "pre-hire"} send: ${row.id} shows ${
				exposedOf(outcome.scores).join(", ")
			}`,
		);
		return explicitContentRefusal(scope.minor);
	}
	if (suggestive) {
		const labels = Object.keys(suggestive.scores);
		if (scope.minor) {
			await live.file({
				detector: "nudenet",
				subjectType: "file",
				subjectId: suggestive.id,
				reportedUserId: actor.userId,
				reason,
				evidence: {
					ids: [suggestive.id],
					categories: labels,
					scores: suggestive.scores,
					model: "nudenet+ocr",
					...(suggestive.version ? { version: suggestive.version } : {}),
				},
			});
		}
		console.info(
			`[messaging:attachment-screen] held back a ${
				scope.minor ? "minor-audience" : "first-contact"
			} send: ${suggestive.id} shows ${labels.join(", ")}`,
		);
		return suggestiveContentRefusal(scope.minor);
	}
	return null;
}

/** An error's own words, never a byte of a file. */
function reasonOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
// #endregion
