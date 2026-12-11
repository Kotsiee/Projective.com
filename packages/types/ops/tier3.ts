/**
 * @projective/types/ops/tier3 — the Zod SSOT for Tier 3's queue (`ops.moderation_queue`), its doors'
 * answers and its three dials (T&S SN6; EPI §6.2; Decision #340, ruling T2 with T2.2 and T2.3; SEC
 * T3-1 to T3-4).
 *
 * A protected-phase message is queued AFTER it is stored (`comms.tg_enqueue_tier3`, 00001300): only its
 * id, kind and why. Since T&S P2c every other protected surface row is queued the same way
 * (`comms.fn_enqueue_tier3_surface`), and `ops.tier3_window` answers it alone, with no window. The drain (`ModerationBackendService.drainQueue`, the `moderation-drain` job) leases
 * rows, reads each stored message and its sender's fragmentation window through `ops.tier3_window`,
 * scores them on the safety node's Presidio, and files one automated finding for a reviewer when the
 * leakage reaches the review threshold. No text is kept anywhere: the queue holds ids, a finding holds
 * ids, categories and scores. Every list here mirrors a CHECK in `00000013_tables_ops.sql`.
 */

import { z } from "zod";
import { type Tier3Entity, Tier3EntitySchema } from "../comms/pii-recognizers.ts";

const id = z.string().uuid();

// #region Vocabulary
/**
 * What Tier 3 reads: the two message tables, and the protected surfaces (T&S P2c): a group's name, a
 * ticket, a submission and its review feedback (two writers, queued apart), a revision request, an
 * engagement's calendar entry and a sent file's name. Each is also a report subject type (`REPORT_SUBJECT_TYPES`), so a
 * finding names the row it scored.
 */
export const MODERATION_QUEUE_KINDS = [
	"dm_message",
	"project_message",
	"conversation",
	"ticket",
	"stage_submission",
	"submission_feedback",
	"revision_request",
	"scheduling_event",
	"file",
] as const;
export const ModerationQueueKind = z.enum(MODERATION_QUEUE_KINDS);
export type ModerationQueueKind = z.infer<typeof ModerationQueueKind>;

/** Why a message is queued: Tier 2 masked nothing in it, or masked part of it (a near-miss, T3-4). */
export const MODERATION_QUEUE_REASONS = ["unmasked", "near_miss"] as const;
export const ModerationQueueReason = z.enum(MODERATION_QUEUE_REASONS);
export type ModerationQueueReason = z.infer<typeof ModerationQueueReason>;

/** The longest error code a failed attempt keeps (`moderation_queue_error_check`). */
export const MODERATION_QUEUE_ERROR_MAX = 64;
// #endregion

// #region Rows
/** One `ops.moderation_queue` row. No role reads the table; the doors below answer for it. */
export const ModerationQueueRowSchema = z.object({
	id,
	message_kind: ModerationQueueKind,
	message_id: id,
	reason: ModerationQueueReason,
	enqueued_at: z.string(),
	attempts: z.number().int().min(0),
	leased_until: z.string().nullable(),
	last_error: z.string().max(MODERATION_QUEUE_ERROR_MAX).nullable(),
});
export type ModerationQueueRow = z.infer<typeof ModerationQueueRowSchema>;

/** One row `ops.lease_moderation_queue` hands a drain. */
export const LeasedQueueRowSchema = ModerationQueueRowSchema.pick({
	id: true,
	message_kind: true,
	message_id: true,
	reason: true,
	attempts: true,
});
export type LeasedQueueRow = z.infer<typeof LeasedQueueRowSchema>;

/**
 * One message of a fragmentation window as `ops.tier3_window` answers it, oldest first: the subject
 * (`is_subject`) and the same sender's messages into the same room or conversation before it. A
 * protected surface row answers alone, as the subject, with the text its reader sees; its author is
 * `null` where the row keeps none (a ticket). Whether a pending finding already cites it is answered
 * too, so one episode is filed once.
 */
export const Tier3WindowRowSchema = z.object({
	message_id: id,
	sender_user_id: id.nullable(),
	body: z.string(),
	pii_masked: z.boolean(),
	created_at: z.string(),
	is_subject: z.boolean(),
	/** A pending Presidio finding names this message as its subject. */
	leak_pending: z.boolean(),
	/** A pending fragmentation finding cites this message among its ids. */
	fragment_pending: z.boolean(),
});
export type Tier3WindowRow = z.infer<typeof Tier3WindowRowSchema>;
// #endregion

// #region Dials (security.platform_params, 00005001)
/** The review threshold: leakage at or over it is filed for a reviewer. */
export const MODERATION_TIER3_THRESHOLD_PARAM = "moderation_tier3_review_threshold";
export const DEFAULT_TIER3_REVIEW_THRESHOLD = 0.65;
export const Tier3ReviewThresholdSchema = z.number().min(0).max(1);

/** Each entity's weight: leakage is the highest score times its weight; an entity left out counts 0. */
export const MODERATION_TIER3_WEIGHTS_PARAM = "moderation_tier3_category_weights";
export const DEFAULT_TIER3_CATEGORY_WEIGHTS: Readonly<Record<Tier3Entity, number>> = {
	EMAIL_ADDRESS: 1,
	PHONE_NUMBER: 1,
	URL: 0.5,
	CREDIT_CARD: 1,
	IBAN_CODE: 1,
	CRYPTO: 1,
	PJ_OBFUSCATED_EMAIL: 1,
	PJ_SPELLED_NUMBER: 1,
	PJ_PHONE_DIGITS: 1,
	PJ_PAYMENT_HANDLE: 1,
	PJ_SOCIAL_HANDLE: 1,
	PJ_CRYPTO_WALLET: 1,
};
/** An unknown entity or a weight outside 0–1 makes the whole map malformed (the defaults apply). */
export const Tier3CategoryWeightsSchema = z.partialRecord(
	Tier3EntitySchema,
	z.number().min(0).max(1),
);
export type Tier3CategoryWeights = Partial<Record<Tier3Entity, number>>;

/** The fragmentation window (T2.2): a sender's messages in the last minutes, at most max_messages. */
export const MODERATION_FRAGMENT_WINDOW_PARAM = "moderation_fragment_window";
export const FragmentWindowSchema = z.object({
	minutes: z.number().int().min(1).max(60),
	max_messages: z.number().int().min(2).max(50),
}).strict();
export type FragmentWindow = z.infer<typeof FragmentWindowSchema>;
export const DEFAULT_FRAGMENT_WINDOW: FragmentWindow = { minutes: 5, max_messages: 8 };

/** The three dials together, as the drain reads them. */
export interface Tier3Dials {
	threshold: number;
	weights: Tier3CategoryWeights;
	window: FragmentWindow;
}
// #endregion

// #region The drain's report
/** Why a drain scored nothing at all. */
export const TIER3_SKIP_REASONS = ["gate_off", "node_unconfigured", "recognizers_invalid"] as const;
export type Tier3SkipReason = (typeof TIER3_SKIP_REASONS)[number];

/** What one `POST /api/ops/cron/moderation` run did: counts only. */
export const Tier3DrainSummarySchema = z.object({
	/** Rows leased. */
	leased: z.number().int().min(0),
	/** Rows scored and finished. */
	scored: z.number().int().min(0),
	/** Findings filed: single-message leakage. */
	leakage: z.number().int().min(0),
	/** Findings filed: fragmentation windows. */
	fragmentation: z.number().int().min(0),
	/** Rows backed off after a failed attempt (the node down, a typed 503). */
	retried: z.number().int().min(0),
	/** Rows finished without scoring: the message was gone (deleted or erased). */
	dropped: z.number().int().min(0),
	skipped: z.enum(TIER3_SKIP_REASONS).optional(),
});
export type Tier3DrainSummary = z.infer<typeof Tier3DrainSummarySchema>;
// #endregion
