import { z } from "zod";
import { NUDENET_EXPOSED_LABELS, SUGGESTIVE_IMAGE_THRESHOLDS } from "./screening.ts";

/**
 * files.message-screening — the pre-hire attachment screen's wire contract (PRODUCT_SPEC §Messaging
 * 1.C, the creative safe harbor's "explicit material sent to someone who has not engaged"; Decision
 * #684).
 *
 * The private zone is report-driven (Decision #148) with one carve-out, in two tiers. A picture or a
 * video attached to a direct message is screened on the safety node BEFORE the message is written:
 *
 * - **explicit** (exposed nudity, {@link MESSAGE_SCREEN_LABELS}): refused for the whole time the
 *   conversation is before a hire, as `comms.fn_send_is_pre_engagement` answers it (Decision #683:
 *   people who are not connected and have never had an escrow funded between them);
 * - **suggestive** (lingerie, swimwear, sheer or tight cover, {@link MESSAGE_SUGGESTIVE_THRESHOLDS}):
 *   refused only on a first contact, a pre-hire conversation nobody else has written in yet.
 *
 * A project room, a team's or business's room, and a conversation between connected people are never
 * screened; a person reports what they object to. The one exception outranks every phase: a
 * conversation somebody under 18 is part of (`comms.fn_send_reaches_minor`, the sender included) is
 * screened for both tiers in every phase and every kind of conversation, because explicit or
 * suggestive media is never shown to a minor (the owner's rule, 2026-12-03).
 *
 * A send the screen refuses answers `422` with `errors.attachmentIds` naming the {@link
 * MessageBlockReason} and `details.blocked = true`, which the composer's outbox turns into the
 * sender-only "Blocked" bubble. Nothing is stored for the conversation; the sender's own library copy
 * stays private and untouched, as a refused publication's does.
 */

// #region Reasons
/**
 * Why a send was blocked rather than failed: explicit media before a hire, suggestive media on a first
 * contact, or a file the upload pipeline refused as unsafe (a program, a script, a disk image, a file
 * whose bytes lie about its name, or malware; Decisions #396, #662, SN2). A blocked send is never
 * retried: the same bytes would be blocked again in the same conversation.
 */
export const MESSAGE_BLOCK_REASONS = ["explicit_content", "suggestive_content", "unsafe_file"] as const;
export const MessageBlockReason = z.enum(MESSAGE_BLOCK_REASONS);
export type MessageBlockReason = z.infer<typeof MessageBlockReason>;

/** Read a refusal's `errors.attachmentIds` / `details.reason` as a block reason; else `null`. */
export function messageBlockReasonOf(raw: unknown): MessageBlockReason | null {
	const parsed = MessageBlockReason.safeParse(raw);
	return parsed.success ? parsed.data : null;
}
// #endregion

// #region What the sender is told
/** The 422 a pre-hire message with an explicit picture or video answers. */
export const EXPLICIT_CONTENT_BLOCKED =
	"Explicit media can't be sent before you've worked together. Nothing was delivered.";

/** The 422 a first-contact message with a suggestive picture or video answers. */
export const SUGGESTIVE_CONTENT_BLOCKED =
	"Suggestive media can't be sent in a first message. Wait for a reply. Nothing was delivered.";

/**
 * The 422 either tier answers in a conversation somebody under 18 is part of. It names nobody and no
 * age: the sender learns only that the media cannot be sent here (Children's Code, PRODUCT_SPEC §Age
 * guardrails).
 */
export const MEDIA_NOT_ALLOWED_HERE =
	"Explicit or suggestive media can't be sent in this conversation. Nothing was delivered.";

/**
 * The 422 a screened picture or video the screen cannot read or sample answers: unverified media is
 * refused, never let through.
 */
export const MESSAGE_MEDIA_UNCHECKABLE =
	"This picture or video can't be checked, so it can't be sent in this conversation. Nothing was delivered.";

/** The 503 a screened message answers when the screen could not run; nothing was sent. */
export const MESSAGE_SCREEN_UNAVAILABLE =
	"We couldn't check your attachments just now, so nothing was sent. Try again in a moment.";
// #endregion

// #region What the node is asked
/**
 * The labels the explicit tier judges: NudeNet's exposed labels, at the `moderation_image_thresholds`
 * param's values. OCR's contact entities are a public-zone rule (a private message's contact details
 * are Tier 1's, on its text), so they are never sent with a message screen, and the screen never
 * waits on Presidio.
 */
export const MESSAGE_SCREEN_LABELS: readonly string[] = NUDENET_EXPOSED_LABELS;

/**
 * The suggestive tier: NudeNet's covered labels and the score at which each refuses a first contact
 * (or any send somebody under 18 would see). The one table the publication gate also marks public
 * pictures with ({@link SUGGESTIVE_IMAGE_THRESHOLDS}, `screening.ts`; Decision #686), so a picture
 * suggestive in a message is suggestive on a profile too.
 */
export const MESSAGE_SUGGESTIVE_THRESHOLDS: Readonly<Record<string, number>> =
	SUGGESTIVE_IMAGE_THRESHOLDS;

/** The MIME types a message screen decodes as a still: the pipeline's processable pictures. */
export const MESSAGE_SCREEN_STILL_MIME: readonly string[] = [
	"image/jpeg",
	"image/png",
	"image/gif",
	"image/webp",
];

/** The containers a message screen sends to `/screen/video` as they are stored. */
export const MESSAGE_SCREEN_VIDEO_MIME: readonly string[] = [
	"video/mp4",
	"video/quicktime",
	"video/webm",
];

/** How a stored file is screened: as a still, as a motion file, or not at all (a PDF, a zip). */
export function messageScreenRouteOf(mime: string | null | undefined): "still" | "video" | null {
	const value = (mime ?? "").toLowerCase().split(";")[0].trim();
	if (MESSAGE_SCREEN_STILL_MIME.includes(value)) return "still";
	if (MESSAGE_SCREEN_VIDEO_MIME.includes(value)) return "video";
	return null;
}
// #endregion
