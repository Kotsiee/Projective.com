import { z } from "zod";
import {
	interval,
	NotificationCategory,
	NotificationChannel,
	NotificationTypeKey,
	NotificationUrgency,
	timestamp,
} from "./common.ts";

/**
 * comms catalog — `comms.notification_types`, the routing matrix as data.
 *
 * Mirrors migration `20260724090000_comms_notification_catalog.sql`. One row per event key declares
 * its category, urgency, default channel fan-out, whether a user may mute it, whether it pierces
 * quiet hours, and how long a collapse window lasts. The router
 * (`comms.fn_resolve_channels`) intersects this with the recipient's preferences.
 *
 * ⚠️ The catalog is POLICY, NOT A GATE. `comms.notifications.type` is deliberately not
 * foreign-keyed to it — an unregistered key must never raise inside an escrow or stage RPC.
 */

// #region The shipped vocabulary
/**
 * Every key seeded by the migration, grouped as the catalog seeds them.
 *
 * This is a convenience for exhaustive client handling (copy decks, icon maps, filter chips) — it
 * is NOT a closed set at runtime. `comms.fn_notify` auto-registers unknown keys, so always fall
 * back to a generic renderer. See {@link NotificationTypeKey}.
 */
export const KNOWN_NOTIFICATION_TYPES = [
	// money
	"escrow.funded",
	"escrow.needs_funding",
	"escrow.released",
	"escrow.refunded",
	"fair_exit.settled",
	"ip_transfer.issued",
	"audit_pack.ready",
	"audit_pack.failed",
	"order.line_refunded",
	"escrow.disputed",
	"payout.sent",
	"payout.failed",
	"payout.paid",
	"payout.reversed",
	"payout.method_required",
	"payout.schedule_paused",
	"wallet.topup_succeeded",
	"wallet.topup_failed",
	"wallet.low_balance",
	"wallet.funds_pending",
	"wallet.funds_available",
	"invoice.issued",
	"invoice.overdue",
	"statement.ready",
	"chargeback.opened",
	"chargeback.won",
	"chargeback.lost",
	"spend_approval.requested",
	"spend.approved",
	"spend.rejected",
	"spend_approval.decided",
	"split.distributed",
	"smoother.deposit",
	// work
	"stage.funded",
	"stage.approved",
	"sale_request.received",
	"sale_request.approved",
	"sale_request.declined",
	"sale_request.withdrawn",
	"sale_request.shared_listed",
	"stage.cancelled",
	"stage.opened",
	"stage.invite",
	"stage.deadline_approaching",
	"stage.deadline_missed",
	"ticket.assigned",
	"ticket.pin_declined",
	"ticket.claimed",
	"ticket.revision_requested",
	"ticket.completed",
	"ticket.awaiting_funding",
	"ticket.fair_exit",
	"ticket.claim_expired",
	"ticket.chain_unassigned",
	"ticket.due_date_proposed",
	"ticket.due_date_answered",
	"workload_report.filed",
	"workload_report.answered",
	"workload_report.lapsed",
	"submission.received",
	"submission.accepted",
	"submission.revision_requested",
	"submission.awaiting_review",
	"submission.auto_approved",
	"project.handover",
	"project.completed",
	"project.cancelled",
	"project.member_joined",
	"application.received",
	"application.accepted",
	"application.declined",
	"application.withdrawn",
	"invitation.accepted",
	"invitation.declined",
	"invitation.wrong_recipient",
	"file.shared",
	// messages
	"message.new",
	"message.mention",
	"message.reaction",
	"message.brought_into_project",
	"channel.invited",
	// schedule
	"session.booked",
	"session.rescheduled",
	"session.cancelled",
	"session.reminder_60m",
	"session.reminder_15m",
	"session.reminder_5m",
	"session.reschedule_vote",
	"session.scheduling_requested",
	"session.scheduling_reminder",
	"session.scheduling_lapsed",
	"session.files_revealed",
	"session.cohort_under_filled",
	"availability.booking_request",
	"waitlist.invited",
	"waitlist.invite_expired",
	"waitlist.cohort_cancelled",
	"session.seat_claimed",
	"session.seat_offered",
	"session.seat_link_wrong_recipient",
	// discovery
	"catalogue.listing_published",
	"catalogue.listing_paused",
	"suggestion.next_steps",
	"review.received",
	"review.reminder",
	"profile.followed",
	"search.saved_alert",
	// account
	"account.email_verified",
	"account.email_undeliverable",
	"account.sign_in_changed",
	"account.mfa_reset",
	"account.password_changed",
	"account.new_device_login",
	"account.kyc_submitted",
	"account.kyc_verified",
	"account.kyc_rejected",
	"account.role_changed",
	"account.data_export_ready",
	"account.data_export_failed",
	"team.invite",
	"team.member_joined",
	"team.join_request",
	"team.join_request_accepted",
	"team.join_request_declined",
	"team.member_removed",
	"team.ownership_transferred",
	"business.invite",
	"business.member_joined",
	"business.join_request",
	"business.join_request_accepted",
	"business.join_request_declined",
	"business.member_removed",
	"business.ownership_transferred",
	"enterprise.domain_colleague",
	"business.permission_changed",
	// system
	"system.security_alert",
	"system.maintenance",
	"system.policy_update",
	"dispute.opened",
	"dispute.resolved",
	"dispute.response_requested",
	"dispute.escalated",
	"dispute.review_overdue",
	"dispute.offer_made",
	"report.filed",
	"moderation.action",
	"report.reviewed",
	"publication.refused",
	// marketing (opt-in only — a marketing type can never be mandatory)
	"basket.abandoned",
	"marketing.newsletter",
	"marketing.product_update",
	// Public & community surfaces (Decision #274): one region per surface, mirroring the same-named
	// region of 00005010_seed_notification_catalog.sql key for key.

	// #region [contact] Contact requests (P3)
	"contact.received",
	// #endregion

	// #region [feedback] Feedback board status changes (P7)
	"feedback.status_changed",
	// #endregion

	// #region [scheduling] Discovery-call expiry (S-11)
	"call.expired",
	// #endregion

	// #region [scheduling] Discovery-call doors and reminders (S-10, S-18)
	"call.confirmed",
	"call.declined",
	"call.time_proposed",
	"call.cancelled",
	"call.no_show",
	"call.reminder",
	// #endregion

	// #region [scheduling] A calendar entry's own alerts, one key per channel (Decision #388)
	"event.reminder",
	"event.reminder_email",
	// #endregion

	// #region [scheduling] Invitations and moving an invited entry's time
	"schedule.event_invite",
	"schedule.event_invite_withdrawn",
	"schedule.event_reschedule",
	// #endregion

	// #region [scheduling] Rooms and the evidence hold (Decision #383)
	"room.failed",
	"session.review_requested",
	// #endregion

	// #region [integrations] A connection lost its grant (Decision #343, ruling C4)
	"integration.reconnect_required",
	// #endregion

	// #region [quotes] Quote requests and offers (Decision #458)
	"quote.requested",
	"quote.offer_received",
	"quote.offer_withdrawn",
	"quote.declined",
	"quote.offer_accepted",
	"quote.offer_declined",
	"quote.withdrawn",
	// #endregion

	// #region [ops] Alerts to the operators (OPS5)
	"ops.alert",
	// #endregion

	// #region [files] A rescan quarantined a stored file (PRD-D16, Decision #732)
	"file.quarantined",
	// #endregion
] as const;

/** The seeded event keys as a union type. Runtime values are NOT limited to these. */
export type KnownNotificationType = (typeof KNOWN_NOTIFICATION_TYPES)[number];

/**
 * Legacy underscored keys still emitted by the escrow/stage RPCs (migrations 0305 / 0311), mapped
 * to their canonical dotted key. Resolved in the database by `comms.fn_resolve_type_key`; mirrored
 * here so a client reading historic rows renders them correctly.
 *
 * ⚠️ FLAGGED (root CLAUDE.md §8): rewriting those RPCs to emit canonical keys is a behavioural
 * change to money-movement functions and needs human sign-off.
 */
export const NOTIFICATION_TYPE_ALIASES: Readonly<Record<string, KnownNotificationType>> = {
	stage_funded: "stage.funded",
	stage_approved: "stage.approved",
	stage_cancelled: "stage.cancelled",
	project_handover: "project.handover",
	project_cancelled: "project.cancelled",
};

/** Resolves a canonical or legacy key to its canonical form. Total — unknown keys pass through. */
export function resolveNotificationType(key: string): string {
	return NOTIFICATION_TYPE_ALIASES[key] ?? key;
}
// #endregion

// #region Catalog row
/** A row of `comms.notification_types` — the routing policy for one event key. */
export const NotificationTypeSchema = z.object({
	/** Canonical dotted `domain.event` key. */
	key: NotificationTypeKey,
	/** Historic/alternate keys that resolve to this row. */
	aliases: z.array(z.string()),
	category: NotificationCategory,
	urgency: NotificationUrgency,
	/** The fan-out attempted BEFORE preferences are applied. Preferences may only narrow it. */
	defaultChannels: z.array(NotificationChannel).min(1),
	/** The user cannot mute this event (security, legal, money-movement, moderation). */
	mandatory: z.boolean(),
	/** Push/SMS still fire inside the recipient's quiet hours. */
	overridesQuietHours: z.boolean(),
	/** May be rolled into a daily/weekly digest instead of sent individually. */
	digestible: z.boolean(),
	/** Also writes a `security.audit_logs` row. */
	audit: z.boolean(),
	/** Collapse window — a second same-group event inside it refreshes rather than adds. */
	groupWindow: interval.nullable(),
	/**
	 * Deep-link template; `{id}` / `{entity_id}` / `{context_id}` are substituted server-side. `null`
	 * when the emitter always passes its own link, as for every `message.*` type: a notice links its
	 * conversation's address (`/messages/cht-…`, a console channel, a project room's chat), which no
	 * template can spell (`comms.tg_notify_message`, COMMS MS4).
	 */
	actionUrlTemplate: z.string().nullable(),
	/** Suggested lead time for reminder-style events, consumed by the schedulers. */
	defaultLeadTime: interval.nullable(),
	description: z.string(),
	/** `false` retires an event without deleting the row (root CLAUDE.md §5). */
	enabled: z.boolean(),
	createdAt: timestamp,
	updatedAt: timestamp,
});
export type NotificationType = z.infer<typeof NotificationTypeSchema>;
// #endregion
