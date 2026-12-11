import { extractMetadata } from "@web/features/files/core/media/extract.ts";
import { MessagingService } from "@web/features/messaging/core/MessagingService.ts";
import { messageDeltaText, normalizeMessageDelta } from "@projective/types/projects";
import { FINANCIAL_REFUSAL_ERROR, PII_REFUSAL_ERROR } from "@projective/types/comms";
import { type MessageBlockReason, messageBlockReasonOf } from "@projective/types/files";
import { MessagesService } from "../../core/MessagesService.ts";
import { uploadForProject } from "../../core/upload.ts";
import {
	formatDuration,
	MAX_AUDIO_PEAKS,
	resamplePeaks,
	voiceFileNameFor,
} from "../../core/composer-model.ts";
import type {
	AudioDraft,
	ComposerPayload,
	DraftAttachment,
	PastedBlock,
	VoicePayload,
} from "../../types/composer-types.ts";

// #region Types
/**
 * What one send consumed.
 *
 * Captured before the request leaves so a success can clear exactly that and nothing else. The
 * composer stays editable while a large attachment uploads, and blanking the field on the way back
 * would delete a sentence typed after the send — the one kind of data loss a person cannot see
 * happening.
 */
export interface SentDraft {
	/** The raw field text at send time; cleared only if it is still that. */
	text: string;
	/** The message the send replied to; the strip is dismissed only if it still quotes it. */
	replyToId: string | null;
	/** The {@link DraftAttachment} ids consumed — by id, because the tray may have grown since. */
	attachmentIds: string[];
	/** The collapsed paste blocks consumed. */
	pastedIds: string[];
	/** Whether the voice memo went with it. */
	voice: boolean;
}

/** A send that did not land, phrased for the composer's toast rather than for a log. */
export interface SendFailure {
	/** The one-line statement of what happened. */
	title: string;
	/** What to do about it, and what was kept. */
	detail?: string;
	/**
	 * How the refusal reads, colouring both the toast and the composer pill's border. `danger` is a
	 * send the platform refused or that failed — a moderation refusal (contact details) included;
	 * `warning` is a limit the draft met, fixed by changing the draft with nothing unsafe in it: the
	 * attachment cap, or a file that is too large, empty or unsupported (Decision #684).
	 */
	tone: "danger" | "warning";
	/**
	 * What the sender can do once the composer has already cleared (Decision #684). `retry`: the same
	 * send may land (a dropped connection, a server error, the rate limit). `edit`: the words or a file
	 * must change first (a contact detail, an oversized file), so the draft is handed back. `blocked`:
	 * the bytes themselves were refused (explicit media on a first contact, an unsafe file), so the
	 * message is removed, never retried. `refused`: a block stands between the two people (Decision
	 * #749), so no retry or edit can send it; the bubble says why in the server's words. Absent reads
	 * as `retry`.
	 */
	recovery?: SendRecovery;
	/** Why a `blocked` send was blocked. */
	blockReason?: MessageBlockReason;
}

/** See {@link SendFailure.recovery}. */
export type SendRecovery = "retry" | "edit" | "blocked" | "refused";

/** The `details.refusal` values of a send refused by a block between two people (Decision #749). */
const BLOCK_REFUSALS: ReadonlySet<unknown> = new Set(["blocked_by_you", "unavailable"]);

/**
 * The upload refusals that block a send outright: the bytes are unsafe, whatever the message says
 * (a program or a lying file, malware, a script, shortcut or disk image, a held match).
 */
const UNSAFE_UPLOAD_CODES: ReadonlySet<string> = new Set(["rejected", "type", "held"]);

/** The upload refusals the sender fixes by changing the draft (a smaller file, a supported one). */
const DRAFT_UPLOAD_CODES: ReadonlySet<string> = new Set(["too_large", "empty", "unsupported"]);

/** Everything {@link buildComposerPayload} reads from the composer at send time. */
export interface ComposerDraftSource {
	/** The engagement route slug. */
	projectId: string;
	/** The channel (or conversation) route segment. */
	channelId: string;
	/** The field's formatted runs, as the editor reports them. */
	ops: unknown[];
	/** The collapsed long-paste blocks, in order. */
	pasted: PastedBlock[];
	/** The attachment tray, in order. */
	attachments: DraftAttachment[];
	/** The id of the message being replied to, or null. */
	replyToId: string | null;
	/** The finished voice memo, or null. */
	memo: AudioDraft | null;
}

/** Where a draft is posted and how its uploads are filed. */
export interface DispatchTarget {
	/** Which door the send uses (see `ChatComposerProps.scope`). */
	scope: "project" | "conversation";
	/** The engagement route slug. */
	projectId: string;
	/** The channel route segment, or the conversation's own id in the `conversation` scope. */
	channelId: string;
	/** Resolves the library an upload asks to be filed in; null when there is none. */
	actingOwnerId: () => Promise<string | null>;
	/**
	 * One device file finished uploading, one way or the other: its position in the send's upload
	 * order (copies, then link shares, then the memo). The optimistic bubble counts them.
	 */
	onUploadSettled?: (index: number, ok: boolean) => void;
}

/**
 * The result of {@link dispatchDraft}: the stored row on success — with, for a conversation, its
 * `cht-` ref when the server answered one — or a phrased failure otherwise.
 */
export type DispatchOutcome =
	| { ok: true; message: unknown; ref: string | null }
	| { ok: false; failure: SendFailure };
// #endregion

// #region Payload
/**
 * Assemble the outgoing draft. The memo becomes a real {@link File} named for the container the UA
 * actually produced, and its envelope is resampled here — once, at the boundary — to the persisted
 * `MessageAudio.peaks` cap, so nothing downstream repeats the maths.
 */
export function buildComposerPayload(source: ComposerDraftSource): ComposerPayload {
	const { memo } = source;
	let voice: VoicePayload | null = null;
	if (memo) {
		const file = new File([memo.blob], voiceFileNameFor(memo.mimeType, new Date()), {
			type: memo.mimeType,
			lastModified: Date.now(),
		});
		voice = {
			file,
			durationMs: memo.durationMs,
			durationLabel: formatDuration(memo.durationMs),
			peaks: resamplePeaks(memo.peaks, Math.min(MAX_AUDIO_PEAKS, Math.max(1, memo.peaks.length))),
		};
	}
	// Collapsed pastes were only ever collapsed for display — they rejoin the body on the way out,
	// as unformatted runs after the field's own (formatted) runs.
	const runs: unknown[] = source.ops;
	for (const p of source.pasted) {
		if (runs.length > 0) runs.push({ insert: "\n\n" });
		runs.push({ insert: p.text });
	}
	// The plain body is derived from the SAME runs the Delta is, and trimmed the way the Delta
	// normaliser trims, so the two agree character for character (the send schemas refuse a pair
	// that does not). A Delta the normaliser cannot store — an over-long run — is dropped, and the
	// message goes plain rather than not at all.
	const body = runs
		.map((op) =>
			typeof (op as { insert?: unknown }).insert === "string"
				? (op as { insert: string }).insert
				: ""
		)
		.join("")
		.replace(/\r\n?/g, "\n")
		.trim();
	const normalized = normalizeMessageDelta(runs);
	const delta = normalized && messageDeltaText(normalized) === body ? normalized : null;
	return {
		projectId: source.projectId,
		channelId: source.channelId,
		text: body,
		delta,
		replyToId: source.replyToId,
		// Device files carry bytes; library picks carry an id; each is a copy or a link share. They are
		// separated HERE rather than by the send path, so nothing downstream has to know how a card got
		// onto the tray.
		files: source.attachments.flatMap((a) => (a.file && a.mode !== "link" ? [a.file] : [])),
		linkedFiles: source.attachments.flatMap((a) => (a.file && a.mode === "link" ? [a.file] : [])),
		libraryAssetIds: source.attachments.flatMap((a) =>
			a.assetId && a.mode !== "link" ? [a.assetId] : []
		),
		linkedAssetIds: source.attachments.flatMap((a) =>
			a.assetId && a.mode === "link" ? [a.assetId] : []
		),
		voice,
	};
}
// #endregion

// #region Upload + dispatch
/**
 * Turn every device file into a `files.items` id, in the caller's order.
 *
 * A partial upload REFUSES the send. The files module is right that three of four attachments
 * arriving is still a drop worth keeping — but a chat message is not a drop: it is a statement
 * about the things attached to it, and one that quietly arrives missing an attachment is worse
 * than one that does not arrive at all. Nothing is cleared, so the person can drop the file that
 * failed and press Send again; the ones that did land are already in their library and dedupe on
 * their fingerprint rather than costing a second slice of quota.
 */
export async function uploadDraftFiles(
	files: File[],
	actingOwnerId: () => Promise<string | null>,
	onSettled?: (index: number, ok: boolean) => void,
): Promise<{ ids: string[] } | SendFailure> {
	if (files.length === 0) return { ids: [] };
	const ownerId = await actingOwnerId();
	if (!ownerId) {
		return {
			title: "Your attachments could not be uploaded.",
			detail: "We could not tell whose library to file them in — sign in again and retry.",
			tone: "danger",
		};
	}
	const outcome = await uploadForProject(files, {
		ownerType: "user",
		ownerId,
		// Runs alongside the transfer, so a poster frame never delays the bytes; a reader that
		// cannot answer degrades to `generic` rather than failing the upload.
		metadataFor: extractMetadata,
		onSettled: onSettled ? (index, result) => onSettled(index, result.ok) : undefined,
	});
	if (outcome.failures.length > 0) {
		const names = outcome.failures.map((f) => f.name).join(", ");
		// A file the pipeline refused as unsafe blocks the whole send: the same bytes would be refused
		// again, so there is nothing to retry (Decision #684).
		const unsafe = outcome.failures.find((f) => f.code && UNSAFE_UPLOAD_CODES.has(f.code));
		if (unsafe) {
			return {
				title: unsafe.message,
				detail: `${unsafe.name} wasn't sent, and nothing else in the message was delivered.`,
				tone: "danger",
				recovery: "blocked",
				blockReason: "unsafe_file",
			};
		}
		const fixable = outcome.failures.every((f) => f.code && DRAFT_UPLOAD_CODES.has(f.code));
		return {
			title: outcome.failures.length === files.length
				? "Nothing could be uploaded, so the message was not sent."
				: "Some attachments did not upload, so the message was not sent.",
			detail: fixable
				? `${names} — ${outcome.failures[0].message}`
				: `${names} — remove them or try again. Your message is still here.`,
			tone: fixable ? "warning" : "danger",
			recovery: fixable ? "edit" : "retry",
		};
	}
	// Every file landed, and `assetIds` is written positionally, so index i is file i.
	return { ids: outcome.assetIds };
}

/**
 * Upload a draft's files and post it through the door its scope names.
 *
 * Returns the SERVER's stored row on success so the caller can announce it to whatever feed shares
 * the page, or the failure phrased for the notice. Nothing here touches composer state.
 */
export async function dispatchDraft(
	draft: ComposerPayload,
	target: DispatchTarget,
): Promise<DispatchOutcome> {
	const { scope, projectId, channelId } = target;
	// Copies, then link shares, then the memo LAST so its id is the last one back — the answer is
	// positional, which is cheaper than a second round trip to learn which id is which.
	const memo = draft.voice;
	const uploaded = await uploadDraftFiles(
		[...draft.files, ...draft.linkedFiles, ...(memo ? [memo.file] : [])],
		target.actingOwnerId,
		target.onUploadSettled,
	);
	if (!("ids" in uploaded)) return { ok: false, failure: uploaded };
	const copies = draft.files.length;
	const links = draft.linkedFiles.length;
	const memoId = memo ? uploaded.ids[copies + links] ?? null : null;
	const attachmentIds = [
		...uploaded.ids.slice(0, copies),
		...draft.libraryAssetIds,
		...(memoId ? [memoId] : []),
	];
	const linkedFileIds = [...uploaded.ids.slice(copies, copies + links), ...draft.linkedAssetIds];
	// The memo names its own upload, so the server stores the length and envelope on that file's link
	// row (CAS M18). The playable address and the `m:ss` label are the server's: a URL minted here
	// would be an object URL that dies with this page.
	const audio = memo && memoId
		? { attachmentId: memoId, durationMs: memo.durationMs, peaks: memo.peaks }
		: null;
	// One payload, two routes to the one server door. The conversation route is addressed by the
	// conversation's own id (the `channelId` slot — a conversation mount passes it in both), the
	// project route by the pair.
	if (scope === "conversation") {
		const res = await MessagingService.send({
			conversationId: channelId,
			text: draft.text,
			delta: draft.delta,
			replyToId: draft.replyToId,
			attachmentIds,
			linkedFileIds,
			audio,
		});
		if (res.ok) return { ok: true, message: res.data?.message ?? null, ref: res.data?.ref ?? null };
		return { ok: false, failure: sendFailureOf(res.message, res.errors, res.details) };
	}
	const res = await MessagesService.send({
		projectId,
		channelId,
		text: draft.text,
		delta: draft.delta,
		replyToId: draft.replyToId,
		attachmentIds,
		linkedFileIds,
		audio,
	});
	if (res.ok) return { ok: true, message: res.data?.message ?? null, ref: null };
	return { ok: false, failure: sendFailureOf(res.message, res.errors, res.details) };
}

/**
 * A refused send, phrased for the composer's toast. A contact-detail refusal (Tier 1, Decision #147)
 * names what cannot be shared in the server's own words and asks for an edit: sending the same words
 * again would be refused again. A moderation refusal is `danger`, like any refused send.
 */
export function sendFailureOf(
	message: string | undefined,
	errors?: Record<string, string>,
	details?: Record<string, string | number | boolean | null>,
): SendFailure {
	// The pre-hire attachment screen (Decision #684): the bytes were refused here, so the send is
	// blocked, never retried, and nothing reached the recipient.
	const blockReason = details?.blocked === true
		? messageBlockReasonOf(details.reason) ?? messageBlockReasonOf(errors?.attachmentIds)
		: messageBlockReasonOf(errors?.attachmentIds);
	if (blockReason) {
		return {
			title: message ?? "This message was blocked.",
			detail: "Nothing was delivered.",
			tone: "danger",
			recovery: "blocked",
			blockReason,
		};
	}
	// A block between the two people (Decision #749): the server's sentence names the blocked person
	// to the blocker and stays neutral the other way, so it is shown as it came.
	if (BLOCK_REFUSALS.has(details?.refusal)) {
		return {
			title: message ?? "You can't message this person.",
			detail: "Nothing was sent.",
			tone: "danger",
			recovery: "refused",
		};
	}
	if (errors?.text === PII_REFUSAL_ERROR) {
		return {
			title: message ?? "Contact details can't be shared until the project is complete.",
			detail: "Nothing was sent — remove them from your message and send it again.",
			recovery: "edit",
			tone: "danger",
		};
	}
	// Bank and payment details are refused in every phase (payments run through escrow): only an edit
	// can send this message, never a retry.
	if (errors?.text === FINANCIAL_REFUSAL_ERROR) {
		return {
			title: message ?? "Bank and payment details can't be shared in chat.",
			detail: "Nothing was sent — remove them from your message and send it again.",
			recovery: "edit",
			tone: "danger",
		};
	}
	return {
		title: message ?? "That message could not be sent.",
		detail: "Nothing was delivered — retry it from the message.",
		recovery: "retry",
		tone: "danger",
	};
}

/**
 * The attachment cap refusing part of a pick or a drop: the files that fit were staged, `dropped`
 * were not. Nothing about the draft is lost, so it is a `warning`.
 */
export function attachmentCapFailure(max: number, dropped: number): SendFailure {
	return {
		title: `A message can carry up to ${max} attachments.`,
		detail: dropped === 1
			? "1 file wasn't added — send these first, then attach the rest."
			: `${dropped} files weren't added — send these first, then attach the rest.`,
		tone: "warning",
	};
}
// #endregion
