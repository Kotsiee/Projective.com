import { z } from "zod";
import {
	DeliveryStatus,
	NotificationCategory,
	NotificationChannel,
	NotificationContextType,
	NotificationTypeKey,
	NotificationUrgency,
	QueueStatus,
	timestamp,
	uuid,
} from "./common.ts";

/**
 * comms notifications — the event envelope and everything downstream of it.
 *
 * Mirrors migrations `20260724090000` (the envelope columns on `comms.notifications`) and
 * `20260724092000` (deliveries, the scheduled-send queue, digests, provider callbacks and
 * suppressions).
 *
 * THE ROUTING CONTRACT these shapes encode:
 *   1. A notification ROW IS ALWAYS WRITTEN. It is the ledger.
 *   2. `channels` records what the router decided to deliver over. An EMPTY array means "recorded,
 *      delivered nowhere" — the user muted it.
 *   3. The in-app inbox shows a row only when `in_app` is among its channels — which is exactly
 *      what the `comms.notification_feed` view ({@link NotificationFeedItemSchema}) filters on.
 */

// #region The notification row
/** A row of `comms.notifications`. */
export const NotificationSchema = z.object({
	id: uuid,
	userId: uuid,
	/** Canonical event key (aliases already resolved by `comms.fn_notify`). */
	type: NotificationTypeKey,
	title: z.string(),
	body: z.string(),
	/** Denormalised from the catalog at write time, so a re-classification never rewrites history. */
	category: NotificationCategory,
	urgency: NotificationUrgency,
	/** Source table/row of the event, e.g. `('project_stages', <stage id>)`. */
	entityTable: z.string().nullable(),
	entityId: uuid.nullable(),
	/** The workspace the event belongs to. */
	contextType: NotificationContextType.nullable(),
	contextId: uuid.nullable(),
	/** Who caused it. `null` = the platform itself (cron, webhook, system action). */
	actorUserId: uuid.nullable(),
	/** Resolved deep link, or `null` when no unambiguous link exists (never a broken one). An in-app
	 * path only — `notifications_action_url_relative` (00000016) refuses anything else. */
	actionUrl: z.string().regex(/^\/[^/\\]/).nullable(),
	/** Render/localization data only (amounts, counts, display names). NEVER PII or secrets. */
	payload: z.record(z.string(), z.unknown()),
	/** Collapse key for the catalog's `groupWindow`, e.g. `msg:{channel_id}`. */
	groupKey: z.string().nullable(),
	/** How many source events this row represents after collapsing (1 = not collapsed). */
	groupCount: z.number().int().min(1),
	/** What the router resolved. Empty = recorded but delivered nowhere. */
	channels: z.array(NotificationChannel),
	/** This specific notification was opened. */
	readAt: timestamp.nullable(),
	/** The badge was cleared (the inbox was opened). Distinct from `readAt` — do not conflate. */
	seenAt: timestamp.nullable(),
	/** Dismissed. Nothing is hard-deleted (root CLAUDE.md §5). */
	archivedAt: timestamp.nullable(),
	/** After this instant the row stops surfacing in the live inbox. */
	expiresAt: timestamp.nullable(),
	createdAt: timestamp,
	updatedAt: timestamp,
});
export type Notification = z.infer<typeof NotificationSchema>;

/**
 * A row of the `comms.notification_feed` view — the in-app inbox read model.
 *
 * Already filtered to live, unexpired, `in_app` rows and joined to its catalog policy, so the
 * client renders straight from it.
 */
export const NotificationFeedItemSchema = NotificationSchema.omit({
	archivedAt: true,
	updatedAt: true,
}).extend({
	isUnread: z.boolean(),
	/** From the catalog: the preference centre must render mandatory rows as read-only. */
	mandatory: z.boolean().nullable(),
	digestible: z.boolean().nullable(),
	typeDescription: z.string().nullable(),
});
export type NotificationFeedItem = z.infer<typeof NotificationFeedItemSchema>;
// #endregion

// #region Badge & list shapes
/** The return of `comms.get_notification_summary()` — the shell badge in one round trip. */
export const NotificationSummarySchema = z.object({
	unread: z.number().int().min(0),
	/** Rows never surfaced in the badge yet — drives the dot, per DESIGN_SYSTEM §D.1. */
	unseen: z.number().int().min(0),
	total: z.number().int().min(0),
	/**
	 * Sparse: a category with nothing unread is ABSENT, not zero — `comms.get_notification_summary`
	 * builds it with a `GROUP BY`. `partialRecord`, not `record`: an enum-keyed `z.record` is
	 * exhaustive in Zod 4 and would reject every real payload.
	 */
	byCategory: z.partialRecord(NotificationCategory, z.number().int().min(0)),
});
export type NotificationSummary = z.infer<typeof NotificationSummarySchema>;

/** The longest inbox search the list endpoint accepts. */
export const NOTIFICATION_QUERY_MAX = 100;

/** Query params for the inbox list endpoint. */
export const NotificationListParamsSchema = z.object({
	category: NotificationCategory.optional(),
	/** Restrict to one workspace (the active context). */
	contextType: NotificationContextType.optional(),
	contextId: uuid.optional(),
	unreadOnly: z.boolean().optional(),
	/** The Archived view: dismissed rows instead of live ones (`unreadOnly` is ignored). */
	archived: z.boolean().optional(),
	/** Free text matched case-insensitively against each row's title and body. */
	q: z.string().trim().min(1).max(NOTIFICATION_QUERY_MAX).optional(),
	/** Keyset pagination — rows strictly older than this instant. */
	before: timestamp.optional(),
	limit: z.number().int().min(1).max(100).optional(),
});
export type NotificationListParams = z.infer<typeof NotificationListParamsSchema>;

/** Who caused a notification, as the inbox row draws them (from `org.get_party_cards`). */
export const NotificationActorSchema = z.object({
	name: z.string(),
	/** `null` = the default picture. */
	avatar: z.string().nullable(),
});
export type NotificationActor = z.infer<typeof NotificationActorSchema>;

/** A feed row as the inbox API answers it: the read model plus its actor, `null` for the platform. */
export const NotificationInboxItemSchema = NotificationFeedItemSchema.extend({
	actor: NotificationActorSchema.nullable(),
});
export type NotificationInboxItem = z.infer<typeof NotificationInboxItemSchema>;

/** One page of the inbox. */
export const NotificationPageSchema = z.object({
	items: z.array(NotificationInboxItemSchema),
	summary: NotificationSummarySchema,
	nextCursor: timestamp.nullable(),
});
export type NotificationPage = z.infer<typeof NotificationPageSchema>;

/** Body of the mark-read / archive endpoints (`comms.mark_notifications_read` et al). */
export const NotificationIdsSchema = z.object({
	ids: z.array(uuid).min(1).max(500),
});
export type NotificationIds = z.infer<typeof NotificationIdsSchema>;

/** Body of `comms.mark_all_notifications_read` — omit the category to clear everything. */
export const MarkAllReadSchema = z.object({
	category: NotificationCategory.optional(),
});
export type MarkAllRead = z.infer<typeof MarkAllReadSchema>;
// #endregion

// #region Delivery
/**
 * A row of `comms.notification_deliveries` — one per (notification, channel, device).
 *
 * A notification is ONE event but MANY sends. This row is what answers "did the push arrive?" and
 * what stops the unread-escalation job double-sending on every cron tick.
 */
export const NotificationDeliverySchema = z.object({
	id: uuid,
	notificationId: uuid,
	userId: uuid,
	channel: NotificationChannel,
	status: DeliveryStatus,
	/** Only meaningful for `push` — one row per registered device. */
	deviceTokenId: uuid.nullable(),
	/** Gateway identity: `web_push` | `fcm` | `apns` | `resend` | `twilio` | `escalation`. */
	provider: z.string().nullable(),
	/** The gateway's own message id, used to correlate an inbound {@link DeliveryEvent}. */
	providerRef: z.string().nullable(),
	attempts: z.number().int().min(0),
	/**
	 * Why the router declined: `muted` | `quiet_hours` | `digest_deferred` |
	 * `suppressed_destination` | `no_target` | `channel_disabled`. Free text so a new reason needs
	 * no migration.
	 */
	suppressedReason: z.string().nullable(),
	error: z.string().nullable(),
	queuedAt: timestamp.nullable(),
	sentAt: timestamp.nullable(),
	deliveredAt: timestamp.nullable(),
	failedAt: timestamp.nullable(),
	createdAt: timestamp,
	updatedAt: timestamp,
});
export type NotificationDelivery = z.infer<typeof NotificationDeliverySchema>;
// #endregion

// #region Dispatch
/**
 * The body `comms.fn_dispatch_notification` posts to `POST /api/comms/dispatch`: the notification's
 * id alone (snake_case, as SQL writes it). The dispatcher reads everything else itself.
 */
export const DispatchRequestSchema = z.object({ notification_id: uuid }).strict();
export type DispatchRequest = z.infer<typeof DispatchRequestSchema>;

/**
 * Where one claimed delivery goes, resolved by `comms.fn_claim_deliveries` and present only on a
 * `queued` row: the primary verified address, the confirmed phone, or the live device. It never
 * leaves the dispatch service and is never logged.
 */
export const DeliveryDestinationSchema = z.union([
	z.object({ address: z.string().min(1) }),
	z.object({ phone: z.string().min(1) }),
	z.object({
		device_id: uuid,
		provider: z.string(),
		token: z.string(),
		endpoint: z.string().nullable(),
		p256dh: z.string().nullable(),
		auth: z.string().nullable(),
	}),
]);
export type DeliveryDestination = z.infer<typeof DeliveryDestinationSchema>;

/** One row `comms.fn_claim_deliveries` returns, as the database writes it. */
export const ClaimedDeliveryRowSchema = z.object({
	delivery_id: uuid,
	notification_id: uuid,
	user_id: uuid,
	channel: NotificationChannel,
	/** `queued` to send now; `skipped` (no target) and `suppressed` are already final. */
	status: DeliveryStatus,
	attempts: z.number().int().min(0),
	suppressed_reason: z.string().nullable(),
	destination: DeliveryDestinationSchema.nullable(),
	title: z.string(),
	/** A same-origin path (comms.notifications' relative-link CHECK), or null. */
	action_url: z.string().nullable(),
	type: z.string(),
	category: NotificationCategory,
	/** The notification's urgency: Web Push's `Urgency` header (COMMS NT4). */
	urgency: NotificationUrgency,
	/** The notification's collapse key, or null: Web Push's `Topic` (else the notification id). */
	group_key: z.string().nullable(),
});
export type ClaimedDeliveryRow = z.infer<typeof ClaimedDeliveryRowSchema>;

/** A claimed delivery, mapped for the dispatch service. */
export interface ClaimedDelivery {
	deliveryId: string;
	notificationId: string;
	userId: string;
	channel: NotificationChannel;
	status: DeliveryStatus;
	attempts: number;
	suppressedReason: string | null;
	destination: DeliveryDestination | null;
	title: string;
	actionUrl: string | null;
	type: string;
	category: NotificationCategory;
	urgency: NotificationUrgency;
	groupKey: string | null;
}

/** The outcomes `comms.fn_record_delivery_result` accepts. */
export const DeliveryResultStatus = z.enum(["sent", "delivered", "failed"]);
export type DeliveryResultStatus = z.infer<typeof DeliveryResultStatus>;

/** What one dispatch pass did, by outcome. Counts only; no id, address or title. */
export const DispatchTallySchema = z.object({
	claimed: z.number().int().min(0),
	sent: z.number().int().min(0),
	failed: z.number().int().min(0),
	skipped: z.number().int().min(0),
	suppressed: z.number().int().min(0),
});
export type DispatchTally = z.infer<typeof DispatchTallySchema>;

/**
 * What `comms.fn_record_delivery_event` did with one verified provider event (COMMS NT3):
 * `replayed` = its (provider, provider_event_id) was already claimed, so nothing changed.
 */
export const DeliveryEventOutcome = z.enum([
	"delivered",
	"hard_bounce",
	"complaint",
	"failed",
	"recorded",
	"replayed",
]);
export type DeliveryEventOutcome = z.infer<typeof DeliveryEventOutcome>;

/** What `comms.fn_unsubscribe_marketing` did for one signed one-click link. */
export const MarketingUnsubscribeOutcome = z.enum(["unsubscribed", "already", "no_address"]);
export type MarketingUnsubscribeOutcome = z.infer<typeof MarketingUnsubscribeOutcome>;

/** The account's one-click marketing unsubscribe (RFC 8058), beside the newsletter's own. */
export const COMMS_UNSUBSCRIBE_PATH = "/api/comms/unsubscribe";
// #endregion

// #region Scheduled sends
/**
 * A row of `comms.notification_queue` — a PROMISE of a notification, not a notification.
 *
 * Backs every time-based flow: session T-60/T-15/T-5 reminders, the abandoned-basket nudge,
 * ghosting/auto-approve timers, and quiet-hours deferral.
 */
export const NotificationQueueEntrySchema = z.object({
	id: uuid,
	userId: uuid,
	type: NotificationTypeKey,
	scheduledFor: timestamp,
	status: QueueStatus,
	/**
	 * Idempotency + cancellation handle, e.g. `session:{id}:reminder_15m`. Re-running a scheduler
	 * with the same key updates in place; the event that invalidates the reminder cancels by key.
	 */
	dedupeKey: z.string().nullable(),
	title: z.string(),
	body: z.string(),
	entityTable: z.string().nullable(),
	entityId: uuid.nullable(),
	contextType: NotificationContextType.nullable(),
	contextId: uuid.nullable(),
	actorUserId: uuid.nullable(),
	payload: z.record(z.string(), z.unknown()),
	groupKey: z.string().nullable(),
	/** Set once materialised — links the promise to the notification it became. */
	notificationId: uuid.nullable(),
	attempts: z.number().int().min(0),
	lastError: z.string().nullable(),
	/** `scheduled` | `quiet_hours` | `digest` | `retry`. */
	reason: z.string(),
	createdAt: timestamp,
	updatedAt: timestamp,
});
export type NotificationQueueEntry = z.infer<typeof NotificationQueueEntrySchema>;

/** Input for `comms.fn_enqueue`. */
export const EnqueueNotificationSchema = z.object({
	userId: uuid,
	type: NotificationTypeKey,
	title: z.string().min(1).max(200),
	body: z.string().max(2000),
	scheduledFor: timestamp,
	dedupeKey: z.string().max(200).optional(),
	entityTable: z.string().max(120).optional(),
	entityId: uuid.optional(),
	contextType: NotificationContextType.optional(),
	contextId: uuid.optional(),
	payload: z.record(z.string(), z.unknown()).optional(),
	groupKey: z.string().max(200).optional(),
});
export type EnqueueNotification = z.infer<typeof EnqueueNotificationSchema>;
// #endregion

// #region Digests
/** A row of `comms.notification_digests` — the rolled-up periodic delivery. */
export const NotificationDigestSchema = z.object({
	id: uuid,
	userId: uuid,
	/** Always `daily` or `weekly` in practice; `off` users never get a digest row. */
	period: z.enum(["daily", "weekly"]),
	windowStart: timestamp,
	windowEnd: timestamp,
	/** `skipped` records an empty window, so the cron job is provably idempotent. */
	status: z.enum(["pending", "sent", "skipped", "failed"]),
	notificationIds: z.array(uuid),
	itemCount: z.number().int().min(0),
	/** Per-category counts + headline items for the email template. */
	summary: z.record(z.string(), z.unknown()),
	sentAt: timestamp.nullable(),
	/** Sends tried (PROJECTS NO2); the fifth failure closes the digest `failed`. */
	attempts: z.number().int().min(0),
	/** The lease, or a failed try's backoff: not claimable before it. */
	claimedUntil: timestamp.nullable(),
	/** Resend's message id once sent. */
	providerRef: z.string().nullable(),
	/** The last send's error code; never an address or a body. */
	lastError: z.string().nullable(),
	/** Why a `skipped` digest closed unsent: `expired` | `no_target` | `suppressed_destination` | `snoozed` | `no_items`. */
	skippedReason: z.string().nullable(),
	createdAt: timestamp,
	updatedAt: timestamp,
});
export type NotificationDigest = z.infer<typeof NotificationDigestSchema>;

/** One line of a digest email: a title, a same-origin path or null, and its category. Never a body. */
export const DigestItemSchema = z.object({
	title: z.string(),
	action_url: z.string().nullable(),
	category: NotificationCategory,
});
export type DigestItem = z.infer<typeof DigestItemSchema>;

/**
 * A row of `comms.fn_claim_digests` (PROJECTS NO2), as Postgres sends it. A leased digest is `pending`
 * with its address, counts and items; a `skipped` or `failed` one carries its `reason` and nothing to
 * send.
 */
export const ClaimedDigestRowSchema = z.object({
	digest_id: uuid,
	user_id: uuid,
	period: z.enum(["daily", "weekly"]),
	window_start: timestamp,
	window_end: timestamp,
	status: z.enum(["pending", "skipped", "failed"]),
	reason: z.string().nullable(),
	attempts: z.number().int().min(0),
	address: z.string().nullable(),
	total: z.number().int().min(0).nullable(),
	counts: z.record(z.string(), z.number().int().min(0)).nullable(),
	items: z.array(DigestItemSchema).nullable(),
	/** Whether a Marketing item is listed, so the mail owes its one-click unsubscribe. */
	marketing: z.boolean().nullable(),
});
export type ClaimedDigestRow = z.infer<typeof ClaimedDigestRowSchema>;
// #endregion

// #region Provider callbacks & suppressions
/**
 * A row of `comms.delivery_events` — an inbound gateway callback.
 *
 * `UNIQUE (provider, providerEventId)` in the database IS the platform's webhook idempotency
 * guarantee (SYSTEM_ARCHITECTURE §Webhook Standards): a replayed event can never double-apply.
 */
export const DeliveryEventSchema = z.object({
	id: uuid,
	provider: z.string(),
	/** The provider's own event identifier — the idempotency key. */
	providerEventId: z.string(),
	/** `null` for an orphan callback, which is kept anyway (a bounce still suppresses). */
	deliveryId: uuid.nullable(),
	/**
	 * `sent` | `delivered` | `opened` | `clicked` | `bounced` | `complained` | `unsubscribed` |
	 * `unregistered` | `failed`. Free text so a provider-specific event needs no migration.
	 */
	eventType: z.string(),
	occurredAt: timestamp,
	/** The raw provider body; emptied after 30 days by `comms.fn_compact_delivery_events`. */
	raw: z.record(z.string(), z.unknown()),
	processedAt: timestamp.nullable(),
	createdAt: timestamp,
});
export type DeliveryEvent = z.infer<typeof DeliveryEventSchema>;

/** A row of `comms.channel_suppressions` — a destination we must never contact again. */
export const ChannelSuppressionSchema = z.object({
	id: uuid,
	/** Only `email` | `sms` | `push` are suppressible. */
	channel: z.enum(["email", "sms", "push"]),
	destination: z.string(),
	/** The account that owned the destination at suppression time, when known. */
	userId: uuid.nullable(),
	/** `hard_bounce` | `complaint` | `unsubscribe` | `manual` | `invalid`. */
	reason: z.string(),
	/**
	 * `true` suppresses ONLY the `marketing` category — an unsubscribe can never silence a
	 * security or money-movement email.
	 */
	marketingOnly: z.boolean(),
	sourceEventId: uuid.nullable(),
	/** Lifting a suppression sets this; the row is never deleted. */
	liftedAt: timestamp.nullable(),
	liftedReason: z.string().nullable(),
	createdAt: timestamp,
});
export type ChannelSuppression = z.infer<typeof ChannelSuppressionSchema>;

/** Which queue an invitation email left from (`comms.invite_mail_opt_outs.mail_kind`). */
export const InviteMailKind = z.enum(["project_invitation", "seat_share"]);
export type InviteMailKind = z.infer<typeof InviteMailKind>;

/** What the reader pressed (`comms.invite_mail_opt_outs.reason`). */
export const InviteMailOptOutReason = z.enum(["stop", "wrong_recipient"]);
export type InviteMailOptOutReason = z.infer<typeof InviteMailOptOutReason>;

/**
 * A row of `comms.invite_mail_opt_outs` (PJ-17, Decision #753): an address that pressed an invitation
 * email's stop link or reported it reached the wrong person. Narrower than a suppression: it stops
 * invitation email (project invitations, seat links) to the address and nothing else. The address is
 * kept only as a hash, and the row names the mail whose link was pressed, so a second press of the
 * same link writes nothing. Service role only; a report is counted from here.
 */
export const InviteMailOptOutSchema = z.object({
	id: uuid,
	/** sha256 hex of the trimmed, lower-cased address (`comms.fn_invite_mail_hash`). */
	emailHash: z.string().regex(/^[0-9a-f]{64}$/),
	reason: InviteMailOptOutReason,
	mailKind: InviteMailKind,
	/** The queue row whose signed link was pressed (`projects.invitation_mail.id` for a project). */
	mailId: uuid,
	createdAt: timestamp,
});
export type InviteMailOptOut = z.infer<typeof InviteMailOptOutSchema>;
// #endregion
