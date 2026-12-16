import { z } from "zod";
import { MessageDeltaSchema, messageDeltaText, MessageReplySchema } from "./message-rich.ts";
import { AssetIdSchema, FileSlugSchema } from "../files/assets.ts";
import { BlurHashSchema, durationLabelOf } from "../files/metadata.ts";

/**
 * projects.messages — the Zod SSOT for a project channel's CONVERSATION read
 * (`/projects/[projectId]/[channelId]/chat`). Where {@link ProjectDetailSchema} projects the channel
 * TREE, this projects the messages inside one channel: the ordered page the feed renders, the sticky
 * pinned set, and the viewer capability flags that gate pin/favourite. It is a read projection over the
 * eventual `messages.messages` / `messages.attachments` / `messages.reactions` tables (unified with the
 * global inbox by `chatId`, PRODUCT_SPEC §Unified Messaging), not a table row — only enum / array /
 * string / number / boolean primitives + shallow nested objects, so the schema stays stable across Zod
 * majors (matching {@link ProjectDetailSchema}). The richer full-row schemas land alongside their own
 * writes later (root CLAUDE.md §1).
 *
 * Timestamps are carried raw (`createdAt`, an ISO string — the ordering + grouping-gap key) AND
 * pre-formatted (`timeLabel`, `dayLabel`) so SSR and the client render identical clocks with no
 * locale/timezone hydration drift (mirrors the feed's `budgetLabel`/`nextSessionLabel`).
 */

// #region Sender
/** The author of a user message — the identity the bubble's avatar + name link to `/@handle`. */
export const MessageSenderSchema = z.object({
	/** Stable participant id. */
	id: z.string().min(1).max(80),
	name: z.string().min(1).max(120),
	/** Avatar URL (Unsplash face crops in fixtures, §C.4) or null → initials fallback. */
	avatar: z.string().max(400).nullable(),
	/** The `@handle` the avatar + name link to (canonical `/[handle]`, Decision #3); null → no link. */
	handle: z.string().max(40).nullable(),
});
export type MessageSender = z.infer<typeof MessageSenderSchema>;
// #endregion

// #region Attachments (media & files)
/** How an attachment renders: an aspect-correct image, a video tile, a PDF card, or a generic file. */
export const MessageAttachmentKind = z.enum(["image", "video", "pdf", "file"]);
export type MessageAttachmentKind = z.infer<typeof MessageAttachmentKind>;

/**
 * How a file rides a message (`comms.attachment_mode`, Decision #401). `copy` hands its readers the
 * file for good; `link` shares the sender's own file in place, readable only while the file is not
 * private, so the owner can take it back. Drawn as a tile and as a link card respectively.
 */
export const MessageAttachmentMode = z.enum(["copy", "link"]);
export type MessageAttachmentMode = z.infer<typeof MessageAttachmentMode>;

/**
 * One attachment on a message. Images/videos carry intrinsic `width`/`height` so a single row lays out
 * in true aspect ratio; mixed or overflowing sets condense into a rounded-square grid (max 4 visible,
 * the 4th a `+N` overlay).
 */
export const MessageAttachmentSchema = z.object({
	id: z.string().min(1).max(80),
	kind: MessageAttachmentKind,
	/** Full/preview asset URL. */
	url: z.string().max(600),
	/** Original filename (shown on file/pdf tiles + as alt text). */
	name: z.string().max(200),
	/** Lower-cased extension (no dot) for the file glyph — e.g. "pdf", "zip". */
	ext: z.string().max(12),
	/** Intrinsic pixel width (images/videos) for aspect-ratio layout; null for files. */
	width: z.number().int().positive().nullable(),
	/** Intrinsic pixel height (images/videos); null for files. */
	height: z.number().int().positive().nullable(),
	/**
	 * The `files.items` id behind the tile — what the media proxy, the preview modal and the inspector
	 * address. `id` stays the link row, so one file attached twice never collides on a key. Absent or
	 * `null` on a fixture tile.
	 */
	assetId: AssetIdSchema.nullable().optional(),
	/** That file's inspector address (`fil-…`); absent exactly when `assetId` is. */
	slug: FileSlugSchema.nullable().optional(),
	/** The stored MIME type as the uploader declared it; `null` when unknown. */
	mimeType: z.string().max(255).nullable().optional(),
	/** The BlurHash read at upload (an image, or a video's poster) — the tile's loading placeholder. */
	blurhash: BlurHashSchema.nullable().optional(),
	/** How the file rides the message; absent on a fixture tile, which is a copy. */
	mode: MessageAttachmentMode.optional(),
	/** The stored size in bytes, for a link card's meta line; `null` when unknown. */
	sizeBytes: z.number().int().nonnegative().nullable().optional(),
});
export type MessageAttachment = z.infer<typeof MessageAttachmentSchema>;
// #endregion

// #region Attachment source
/** Which message table an attachment's source message lives in. */
export const AttachmentSourceKind = z.enum(["dm", "project"]);
export type AttachmentSourceKind = z.infer<typeof AttachmentSourceKind>;

/** Who sent the source message, as the preview's source-message row draws them. */
export const AttachmentSourceSenderSchema = z.object({
	id: z.string().min(1).max(80),
	name: z.string().min(1).max(120),
	/** The `@handle` the name links to; `null` → no link. */
	handle: z.string().max(40).nullable(),
	/** The avatar address; `null` → the initials fallback. */
	avatarSrc: z.string().max(400).nullable(),
});
export type AttachmentSourceSender = z.infer<typeof AttachmentSourceSenderSchema>;

/** The longest excerpt an {@link AttachmentSource} carries. */
export const ATTACHMENT_SOURCE_EXCERPT_MAX = 280;

/**
 * One message a file was posted in — the reverse lookup behind the preview's "Go to message".
 *
 * `conversationId` is the thread uuid for a DM and the room (`comms.project_channels`) uuid for a
 * project message — an identity to compare against, never a route segment. `href` is the route: a
 * conversation's `/messages/<id>?m=<messageId>`, or a project room's
 * `/projects/<prj-…>/<stg-…|discussion>/chat?m=<messageId>`.
 */
export const AttachmentSourceSchema = z.object({
	messageId: z.string().min(1).max(80),
	kind: AttachmentSourceKind,
	conversationId: z.string().max(120).nullable(),
	/** The room or group name the message sits in; `null` for a one-to-one DM. */
	channelLabel: z.string().max(160).nullable(),
	sender: AttachmentSourceSenderSchema,
	/** ISO timestamp of the message. */
	createdAt: z.string(),
	dayLabel: z.string().max(24),
	timeLabel: z.string().max(20),
	/** The message body as stored (already PII-masked where the thread is protected), whitespace folded. */
	excerpt: z.string().max(ATTACHMENT_SOURCE_EXCERPT_MAX),
	href: z.string().min(1).max(600),
});
export type AttachmentSource = z.infer<typeof AttachmentSourceSchema>;

/**
 * A message body as a one-paragraph excerpt: whitespace folded, cut on a word boundary near `max`
 * with an ellipsis. The single derivation, so the service and the modal's instant paint agree.
 */
export function attachmentSourceExcerpt(
	body: string | null | undefined,
	max: number = ATTACHMENT_SOURCE_EXCERPT_MAX,
): string {
	const flat = (body ?? "").replace(/\s+/g, " ").trim();
	if (flat.length <= max) return flat;
	const cut = flat.slice(0, Math.max(0, max - 1));
	const space = cut.lastIndexOf(" ");
	const head = space > max * 0.6 ? cut.slice(0, space) : cut;
	return `${head.trimEnd()}…`;
}
// #endregion

// #region Audio memo
/**
 * An explicit voice message (NOT a file attachment that happens to be audio) — rendered with a
 * play/scrub visualizer matching the composer's recording waveform. `peaks` is the pre-computed
 * amplitude envelope (0..1) the visualizer resamples to bar count.
 */
export const MessageAudioSchema = z.object({
	url: z.string().max(600),
	durationMs: z.number().int().min(0),
	/** Pre-formatted `m:ss` duration (no client clock math). */
	durationLabel: z.string().max(12),
	/** Amplitude envelope, newest last, normalised 0..1 (resampled to the rendered bar count). */
	peaks: z.array(z.number().min(0).max(1)).max(512),
});
export type MessageAudio = z.infer<typeof MessageAudioSchema>;

/**
 * The voice memo as a send carries it (CAS M18, PROJECTS CH4): which of the send's own uploads IS the
 * memo (`attachmentId`, one of `attachmentIds`), and the length and envelope the composer measured.
 * `comms.send_message` stores the two facts on that file's link row; the playable address and the
 * `m:ss` label are derived on every read ({@link memoAudioOf}), so the client never sends either.
 */
export const SendAudioSchema = z.object({
	attachmentId: z.string().regex(
		/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
		"The voice memo must name its upload.",
	),
	durationMs: MessageAudioSchema.shape.durationMs,
	peaks: MessageAudioSchema.shape.peaks,
});
export type SendAudio = z.infer<typeof SendAudioSchema>;

/**
 * The player a stored memo renders: its file's address plus the facts its link row holds. The one
 * projection, shared by the send's echo, the feed's reload and the fixture store, so the bubble that
 * appears on send is the bubble every later read draws.
 */
export function memoAudioOf(
	url: string,
	facts: { durationMs: number; peaks: number[] },
): MessageAudio {
	return {
		url,
		durationMs: facts.durationMs,
		durationLabel: durationLabelOf(facts.durationMs),
		peaks: facts.peaks,
	};
}

/** The send rule for a memo: its file is one of the copies the same send attaches. */
export function sendAudioAgrees(v: { audio: SendAudio | null; attachmentIds: string[] }): boolean {
	return v.audio === null || v.attachmentIds.includes(v.audio.attachmentId);
}
// #endregion

// #region System activity
/**
 * The event a system-activity message reports inline — a subtle, INTERACTIVE notification (clicking it
 * routes to `targetHref`). Mirrors the lifecycle events a channel surfaces (submissions, tickets,
 * membership, escrow releases). The set is additive; unknown future kinds fall back to a neutral glyph.
 */
export const SystemActivityType = z.enum([
	"submission_made",
	"ticket_created",
	"ticket_closed",
	"revision_requested",
	"stage_completed",
	"member_joined",
	"member_left",
	"payment_released",
]);
export type SystemActivityType = z.infer<typeof SystemActivityType>;

/** A system-activity payload — its human line + the in-app target the whole notification routes to. */
export const SystemActivitySchema = z.object({
	type: SystemActivityType,
	/** The rendered line, e.g. "Mara made a submission on Concepts". */
	text: z.string().min(1).max(240),
	/** The route the notification links to (e.g. a submission), or null when there is no target. */
	targetHref: z.string().max(300).nullable(),
});
export type SystemActivity = z.infer<typeof SystemActivitySchema>;
// #endregion

// #region Reactions
/** One emoji reaction bucket on a message. */
export const MessageReactionSchema = z.object({
	emoji: z.string().min(1).max(16),
	count: z.number().int().min(1),
	/** Whether the acting viewer is in this bucket (drives the active pill state). */
	mine: z.boolean(),
});
export type MessageReaction = z.infer<typeof MessageReactionSchema>;
// #endregion

// #region Message
/** `user` = an authored bubble (sender + text/media/audio); `system` = an inline activity notice. */
export const ChatMessageType = z.enum(["user", "system"]);
export type ChatMessageType = z.infer<typeof ChatMessageType>;

/** One message in a channel — a user bubble or an inline system-activity notice. */
export const ChatMessageSchema = z.object({
	id: z.string().min(1).max(80),
	type: ChatMessageType,
	/** ISO timestamp — the sort key AND the raw value the grouping-gap math reads (locale-independent). */
	createdAt: z.string(),
	/** Pre-formatted clock revealed on hover, e.g. "2:30 PM". */
	timeLabel: z.string().max(20),
	/** Pre-formatted day label for date dividers, e.g. "Today" / "Mon, Jul 14". */
	dayLabel: z.string().max(24),
	/** The author (user messages); null on system notices. */
	sender: MessageSenderSchema.nullable(),
	/** Whether the acting viewer authored this — drives right-alignment + hidden metadata. */
	isOwn: z.boolean(),
	/**
	 * Text body — may be empty for a media-only / audio-only message. Bounded by the send cap (8000),
	 * so a message is read back whole; a bubble collapses anything long (`message-length.ts`).
	 */
	text: z.string().max(8000),
	/**
	 * The body's inline formatting (Bold · Italic · Underline · Strikethrough) as a Quill Delta whose
	 * text is exactly {@link text}; null renders `text` plain. See `./message-rich.ts`.
	 */
	delta: MessageDeltaSchema.nullable(),
	/** The message this one replies to, as its quote renders; null when it is not a reply. */
	replyTo: MessageReplySchema.nullable(),
	attachments: z.array(MessageAttachmentSchema),
	/** An explicit voice memo, or null. */
	audio: MessageAudioSchema.nullable(),
	/** The system-activity payload when `type === "system"`, else null. */
	system: SystemActivitySchema.nullable(),
	reactions: z.array(MessageReactionSchema),
	/** Whether this message is pinned to the channel's sticky banner. */
	pinned: z.boolean(),
	/** Whether the viewer favourited (starred) this message — drives the wonky-star border mark. */
	favorited: z.boolean(),
	/**
	 * The quote move this message records (`comms.dm_messages.quote_event_id`, Decision #522): the
	 * thread renders it as a quote card over the plain `text`. Absent on every other message.
	 */
	quoteEventId: z.string().uuid().nullable().optional(),
	/**
	 * When the author last edited the words (`edited_at`, PROJECTS CH1): the bubble reads "edited".
	 * Null, or absent, on a message never edited.
	 */
	editedAt: z.string().nullable().optional(),
	/**
	 * The author deleted it for everyone (`deleted_at`, PROJECTS CH1): a "Message deleted" tombstone
	 * that keeps its place, its author and its time, and carries no words, files, memo or reactions.
	 */
	deleted: z.boolean().optional(),
});
export type ChatMessage = z.infer<typeof ChatMessageSchema>;
// #endregion

// #region Message edits
/** Why a room's messages may not change now (`comms.fn_message_room_freeze`, PROJECTS CH1). */
export const MessageEditFreeze = z.enum(["archived", "dispute"]);
export type MessageEditFreeze = z.infer<typeof MessageEditFreeze>;

/**
 * The edit rules a room's reader is told (`comms.message_edit_rules`): the window after sending in
 * which the author may edit (the `message_edit_window_minutes` dial), and why the room is frozen, if
 * it is. The doors re-check both; this only decides what the bubble offers.
 */
export const MessageEditRulesSchema = z.object({
	windowMinutes: z.number().int().min(0),
	frozen: MessageEditFreeze.nullable(),
});
export type MessageEditRules = z.infer<typeof MessageEditRulesSchema>;
// #endregion

// #region Viewer capabilities
/**
 * The acting viewer's capabilities in THIS channel. `canPin` is re-derived server-side (never trusted
 * from the client, root CLAUDE.md §6): anyone may pin in a private DM; in a project/team channel only a
 * viewer granted permission by the project owner may.
 */
export const ChannelPermissionsSchema = z.object({
	canPin: z.boolean(),
	/**
	 * What the room allows its messages' authors (PROJECTS CH1), from `comms.message_edit_rules`:
	 * absent where a surface has not read it, which offers no edit or delete.
	 */
	edits: MessageEditRulesSchema.optional(),
});
export type ChannelPermissions = z.infer<typeof ChannelPermissionsSchema>;
// #endregion

// #region Page + params
/**
 * A page of channel messages, oldest→newest. Bottom-anchored history: the first request returns the
 * LATEST page (`before` unset); scrolling up requests older pages via `nextCursor`.
 */
export const MessagePageSchema = z.object({
	channelId: z.string().min(1).max(120),
	/** This page's messages, ordered oldest → newest. */
	messages: z.array(ChatMessageSchema),
	/** Whether older history exists before `messages[0]` (drives load-on-scroll-up). */
	hasMore: z.boolean(),
	/** The cursor to pass back as `before` for the next-older page; null when at the beginning. */
	nextCursor: z.string().max(80).nullable(),
	/** Up to 3 pinned messages for the sticky banner, most-recent first. */
	pinned: z.array(ChatMessageSchema).max(3),
	permissions: ChannelPermissionsSchema,
	/** Total messages in the channel — `0` triggers the empty state. */
	total: z.number().int().min(0),
});
export type MessagePage = z.infer<typeof MessagePageSchema>;

/** Query params for a channel message page (the load-latest + load-older cursor). */
export const MessagePageParamsSchema = z.object({
	projectId: z.string().min(1).max(120),
	channelId: z.string().min(1).max(120),
	/** Fetch messages strictly BEFORE this message id (the scroll-up cursor); unset = latest page. */
	before: z.string().max(80).nullable().optional(),
	/** Page size (default resolved server-side). */
	limit: z.number().int().min(1).max(100).optional(),
});
export type MessagePageParams = z.infer<typeof MessagePageParamsSchema>;
// #endregion

// #region Send payload
/**
 * The agreement rule for a send: a Delta, when present, must spell exactly the plain `text`.
 *
 * Refused rather than repaired. The composer derives both from one editor, so a mismatch is a client
 * defect or a forged body — and silently preferring either half would store a message whose search
 * text and rendered text say different things. Shared with the conversation send schema.
 */
export function sendDeltaAgrees(
	v: { text: string; delta: z.infer<typeof MessageDeltaSchema> | null },
) {
	return v.delta === null || messageDeltaText(v.delta) === v.text;
}

/** The most files one message carries, copies and link shares together. */
export const MESSAGE_FILES_MAX = 20;

/** A send's `files.items` id list, copies or link shares. */
export const MessageFileIdsSchema = z.array(z.string().min(1).max(120)).max(MESSAGE_FILES_MAX);

/**
 * The file rule for a send (Decision #401): copies and link shares together stay within
 * {@link MESSAGE_FILES_MAX}, and no file is both. Shared with the conversation send schema.
 */
export function sendFilesAgree(v: { attachmentIds: string[]; linkedFileIds: string[] }): boolean {
	if (v.attachmentIds.length + v.linkedFileIds.length > MESSAGE_FILES_MAX) return false;
	const copies = new Set(v.attachmentIds);
	return v.linkedFileIds.every((id) => !copies.has(id));
}

/**
 * The composer payload as it reaches the server.
 *
 * Device bytes are ALREADY uploaded through the files handshake before this is sent, so the wire shape
 * carries asset ids and never files: a 500 MB attachment streamed through a route handler occupies a
 * request worker for minutes and buys nothing, which is the reason `/api/files/upload-init` exists.
 * A library-picked attachment and a just-uploaded one are therefore the same thing here, which is what
 * keeps the picker and the drop zone on one code path.
 *
 * There is deliberately no client-side correlation id on this payload, unlike {@link CommitTicketSchema}.
 * The board renders an optimistic card and therefore needs to match the answer back to it; the composer
 * renders nothing until the row exists, and the feed appends the SERVER's message keyed on the id the
 * database assigned. So a correlation id here would be a field nothing reads — which is what it was
 * before this comment replaced it.
 */
export const SendProjectMessageSchema = z.object({
	projectId: z.string().min(1).max(120),
	channelId: z.string().min(1).max(120),
	text: z.string().max(8000),
	/**
	 * The body's formatting, normalised by `normalizeMessageDelta`; null for an unformatted send.
	 * Never a second source of words — see {@link sendDeltaAgrees}.
	 */
	delta: MessageDeltaSchema.nullable().default(null),
	/** The message this one replies to, in the same channel; null when it is not a reply. */
	replyToId: z.string().min(1).max(80).nullable().default(null),
	/** Every attachment sent as a copy, device-uploaded and library-picked alike, as `files.items` ids. */
	attachmentIds: MessageFileIdsSchema.default([]),
	/** The sender's own files shared as a link (Decision #401), as `files.items` ids. */
	linkedFileIds: MessageFileIdsSchema.default([]),
	/** The voice memo: which of {@link attachmentIds} it is, its length and its envelope. */
	audio: SendAudioSchema.nullable().default(null),
}).refine(
	(v) =>
		v.text.trim().length > 0 || v.attachmentIds.length > 0 || v.linkedFileIds.length > 0 ||
		v.audio !== null,
	{ message: "Write a message, attach a file, or record a memo." },
).refine(sendDeltaAgrees, {
	message: "The formatted body does not match the message text.",
	path: ["delta"],
}).refine(sendFilesAgree, {
	message: "A message carries up to 20 files, each sent once.",
	path: ["linkedFileIds"],
}).refine(sendAudioAgrees, {
	message: "The voice memo must be one of this message's own uploads.",
	path: ["audio"],
});
export type SendProjectMessage = z.infer<typeof SendProjectMessageSchema>;
// #endregion
