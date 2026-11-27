import { z } from "zod";
import { ConferencingProviderSchema } from "./meeting.ts";
import { timestamp, uuid } from "./rows.ts";

/**
 * Discovery & courtesy calls — the Zod SSOT for the pre-engagement booking layer.
 *
 * Mirrors the consolidated `supabase/migrations/00000022_tables_scheduling.sql` (settings, the
 * booking record, the Digital Handshake attendance log, the audit trail) plus `00001510` (the
 * refusal vocabulary the in-DB gate returns) / `00001860` (its enforcement triggers). The
 * timestamped `2026072410xxxx_scheduling_*.sql` files these were first authored in were folded into
 * those consolidated files (root CLAUDE.md §1) and no longer exist.
 *
 * **The central distinction (PRODUCT_SPEC.md §Discovery & Courtesy Calls).** A discovery call is a
 * TOP-OF-FUNNEL CONVERSION TOOL, not a deliverable: it creates no project, stage, or ticket, never
 * enters the `PRODUCT_MANAGEMENT.md` §3.1 delivery state-machine, and does not count toward
 * Workload Intensity. Two flavours:
 * - `courtesy` — free, the common case. A pure "Calendar Handshake": request → confirm →
 *   auto-generated meeting link. No payment, no escrow, no KYC gate.
 * - `paid` — a chargeable consultation, priced by the provider (PRODUCT_SPEC.md §Why Sessions are
 *   Fixed: session pricing is provider-set, never negotiated).
 *
 * Paid calls stay off until their money path is built (Decision #343, ruling C1).
 * A late cancellation forfeits 100 %, recorded as an outcome (Decision #343, ruling C2 (a)).
 */

// #region Money primitives (reused shape, not a fork)
/** An amount in integer minor units (pence/cents) — the same money model as `finance`. */
export const minorUnits = z.number().int().min(0);
/** An ISO-4217 currency code. */
export const currency = z.string().min(3).max(8);
// #endregion

// #region Vocabulary
/** `scheduling.call_type` — free courtesy call vs chargeable consultation. */
export const CallType = z.enum(["courtesy", "paid"]);
export type CallType = z.infer<typeof CallType>;

/**
 * `scheduling.call_status` — the discovery-call DOMAIN lifecycle (PRODUCT_MANAGEMENT.md §3.5;
 * never a delivery-board column).
 *
 * ```
 * proposed  → confirmed → completed
 * proposed  → declined            (host says no)
 * proposed  → expired             (unanswered for the proposal TTL, or until the slot began)
 * confirmed → cancelled           (either party; `cancelledBy` + `isLateCancel` record which/when)
 * confirmed → no_show             (`noShowParty` records who)
 * ```
 *
 * A reschedule is deliberately NOT a state: it returns the row to `proposed`, increments
 * `rescheduleCount`, and appends an audit line. `declined` / `cancelled` / `completed` / `no_show`
 * / `expired` are terminal — nothing is hard-deleted (root CLAUDE.md §5).
 */
export const CallStatus = z.enum([
	"proposed",
	"confirmed",
	"declined",
	"cancelled",
	"completed",
	"no_show",
	"expired",
]);
export type CallStatus = z.infer<typeof CallStatus>;

/** `scheduling.call_party` — which side of a call an outcome attaches to. */
export const CallParty = z.enum(["host", "requester", "both"]);
export type CallParty = z.infer<typeof CallParty>;

/** `scheduling.call_action` — the audit-trail vocabulary (this is where a reschedule lives). */
export const CallAction = z.enum([
	"requested",
	"confirmed",
	"declined",
	"rescheduled",
	"cancelled",
	"completed",
	"marked_no_show",
	"expired",
	"link_generated",
	"reminder_sent",
]);
export type CallAction = z.infer<typeof CallAction>;

/**
 * The machine-readable refusal codes `scheduling.fn_call_request_refusal` returns, plus
 * `paid_unavailable`, which the request door (`scheduling.request_discovery_call`) raises before
 * the gate: a paid call is booked only through checkout (Decision #343, ruling C1), where its fee is
 * held first. A reason rather than a bare boolean lets the UI explain a refusal without re-deriving
 * the rules client-side.
 */
export const CallRefusalReason = z.enum([
	"calls_not_offered",
	"courtesy_not_offered",
	"paid_not_offered",
	"paid_unavailable",
	"duration_mismatch",
	"duration_exceeds_platform_max",
	"inside_minimum_notice",
	"beyond_booking_horizon",
	"outside_call_window",
	"slot_unavailable",
	"weekly_courtesy_cap_reached",
	"requester_in_cooldown",
]);
export type CallRefusalReason = z.infer<typeof CallRefusalReason>;
// #endregion

// #region Moves on a call
/** The moves a party can make on a call: the five doors of `00001510` §7b (Decision #343, ruling C3). */
export const CallMove = z.enum(["confirm", "decline", "propose", "cancel", "no_show"]);
export type CallMove = z.infer<typeof CallMove>;

/** A person's side of a call. `both` is an outcome ({@link CallParty}), never a person. */
export const CallSide = z.enum(["host", "requester"]);
export type CallSide = z.infer<typeof CallSide>;

const moveReason = z.string().trim().max(280).optional();
const moveInstant = z.number().int().min(0).max(8_640_000_000_000_000);

/** `POST /api/scheduling/calls`: one move on one call. */
export const CallActionInputSchema = z.discriminatedUnion("action", [
	z.object({ action: z.literal("confirm"), callId: uuid }),
	z.object({ action: z.literal("decline"), callId: uuid, reason: moveReason }),
	z.object({ action: z.literal("propose"), callId: uuid, start: moveInstant, end: moveInstant }),
	z.object({ action: z.literal("cancel"), callId: uuid, reason: moveReason }),
	z.object({ action: z.literal("no_show"), callId: uuid, party: CallSide }),
]);
export type CallActionInput = z.infer<typeof CallActionInputSchema>;

/** What {@link callMovesFor} reads. Every window is handed in, because the database owns them. */
export interface CallMoveFacts {
	status: CallStatus;
	side: CallSide;
	/** Who made the proposal now on the table. */
	proposedBy: CallSide;
	start: number;
	end: number;
	now: number;
	/** The reschedule lockout, in milliseconds. */
	lockoutMs: number;
	/** How long after the start a no-show may be reported, in milliseconds. */
	presenceMs: number;
	/**
	 * A paid call settles as a 1-1 sitting (Decision #343, ruling C1): its no-show is the sitting's claim
	 * on the payment, which only the requester makes (`mark_call_no_show` opens
	 * `projects.claim_session_no_show`, and refuses the host `paid_no_show_is_a_claim`).
	 */
	callType?: "courtesy" | "paid";
}

/**
 * What a party may do to a call right now: the doors' rules read before the press, so a surface offers
 * only a move that can land (root CLAUDE.md §3.11). The doors stay the authority and re-judge every
 * move, and this answers the same thing they do. The counterparty of the last proposal accepts it
 * (Decision #383).
 */
export function callMovesFor(f: CallMoveFacts): CallMove[] {
	const moves: CallMove[] = [];
	const movable = f.start > f.now + f.lockoutMs;
	if (f.status === "proposed") {
		if (f.side !== f.proposedBy && f.now < f.start) moves.push("confirm");
		if (movable) moves.push("propose");
		if (f.side === "host") moves.push("decline");
		else if (f.now < f.end) moves.push("cancel");
	}
	if (f.status === "confirmed") {
		if (movable) moves.push("propose");
		if (f.now < f.end) moves.push("cancel");
		// A paid call's no-show is its sitting's claim on the payment: only the requester reports the host
		// missing (`mark_call_no_show` opens `projects.claim_session_no_show`); a host whose attendee never
		// came is paid by the session sweep.
		const mayMark = f.callType !== "paid" || f.side === "requester";
		if (mayMark && f.now >= f.start + f.presenceMs) moves.push("no_show");
	}
	return moves;
}
// #endregion

// #region scheduling.call_settings
/**
 * A row of `scheduling.call_settings` — the provider's booking configuration, one per schedule.
 * This is what a freelancer edits under Settings; the in-DB gate reads it.
 */
export const CallSettingsSchema = z.object({
	scheduleId: uuid,
	/** Master switch. False → the "Book a call" affordance never renders and every request fails. */
	acceptsCalls: z.boolean(),
	courtesyEnabled: z.boolean(),
	courtesyDurationMinutes: z.number().int().min(5).max(240),
	/** Free calls the owner will host per calendar week. 0 = unlimited. */
	courtesyMaxPerWeek: z.number().int().min(0),
	/** Days a requester must wait before booking another free call. 0 = no cooldown. */
	courtesyCooldownDays: z.number().int().min(0),
	paidEnabled: z.boolean(),
	paidDurationMinutes: z.number().int().min(5).max(480),
	feeAmountMinor: minorUnits.nullable(),
	feeCurrency: currency.nullable(),
	/** The burnout guard: dead time reserved either side of every call. */
	bufferBeforeMinutes: z.number().int().min(0).max(240),
	bufferAfterMinutes: z.number().int().min(0).max(240),
	/** How close to a slot a request may still be made. */
	minNoticeMinutes: z.number().int().min(0),
	/** How far ahead the booking grid opens. */
	maxAdvanceDays: z.number().int().min(1).max(365),
	/** True → a request inside the working hours is auto-confirmed instead of awaiting the host. */
	autoConfirm: z.boolean(),
	/** The anti-tyre-kicker field: force the requester to state a purpose. */
	agendaRequired: z.boolean(),
	/** Which connected provider mints the room; null falls back to the user's active connection. */
	preferredProviderSlug: z.string().max(40).nullable(),
	createdAt: timestamp,
	updatedAt: timestamp,
});
export type CallSettings = z.infer<typeof CallSettingsSchema>;

/** The owner-editable slice of {@link CallSettingsSchema}. */
export const UpdateCallSettingsSchema = CallSettingsSchema.omit({
	scheduleId: true,
	createdAt: true,
	updatedAt: true,
}).partial();
export type UpdateCallSettings = z.infer<typeof UpdateCallSettingsSchema>;

/**
 * A row of `scheduling.call_platforms` — one conferencing platform the host OFFERS for a call, in
 * their preferred order. An allow-list the public offer INTERSECTS with the host's active
 * `conferencing` connections: a listed platform with no connection offers nothing, and an empty
 * list means "every connected provider". The seller-side settings surface edits the whole list at
 * once ({@link UpdateCallPlatformsSchema}); a booker only ever sees the resolved
 * {@link PublicCallOfferSchema.platforms}.
 */
export const CallPlatformSchema = z.object({
	scheduleId: uuid,
	providerSlug: ConferencingProviderSchema,
	position: z.number().int().min(0),
});
export type CallPlatform = z.infer<typeof CallPlatformSchema>;

/** Replace the host's offered-platform list wholesale, in order. */
export const UpdateCallPlatformsSchema = z.object({
	platforms: z.array(ConferencingProviderSchema).max(8),
});
export type UpdateCallPlatforms = z.infer<typeof UpdateCallPlatformsSchema>;

/**
 * The publicly visible slice — what a signed-out visitor may learn before booking: whether calls
 * are offered, how long they run, and what a paid one costs. Never the caps, cooldowns, or buffers.
 */
export const PublicCallOfferSchema = z.object({
	acceptsCalls: z.boolean(),
	courtesyEnabled: z.boolean(),
	courtesyDurationMinutes: z.number().int(),
	paidEnabled: z.boolean(),
	paidDurationMinutes: z.number().int(),
	feeAmountMinor: minorUnits.nullable(),
	feeCurrency: currency.nullable(),
	agendaRequired: z.boolean(),
	/**
	 * The conferencing platforms the host can mint a room on — the providers among their connected
	 * `integrations.user_connections` carrying the `conferencing` capability, in the host's preferred
	 * order (`preferredProviderSlug` first). A booking modal offers exactly this set and nothing
	 * else: a platform the host has not connected is a room nobody can create. Empty means the host
	 * arranges the room themselves after confirming (`MeetingProvider` `custom`).
	 */
	platforms: z.array(ConferencingProviderSchema).max(8).default([]),
});
export type PublicCallOffer = z.infer<typeof PublicCallOfferSchema>;
// #endregion

// #region scheduling.discovery_calls
/** A row of `scheduling.discovery_calls` — the booking record. */
export const DiscoveryCallSchema = z.object({
	id: uuid,
	hostScheduleId: uuid,
	hostUserId: uuid,
	requesterUserId: uuid,
	callType: CallType,
	status: CallStatus,
	/** The slot as first asked for — kept after a reschedule so the trail stays legible. */
	proposedStart: timestamp,
	proposedEnd: timestamp,
	/** The agreed slot; null until `confirmed`. */
	confirmedStart: timestamp.nullable(),
	confirmedEnd: timestamp.nullable(),
	/** The IANA zone the REQUESTER was viewing in; the host's zone lives on the schedule. */
	requesterTimezone: z.string().max(60).nullable(),
	agenda: z.string().max(2000).nullable(),
	/**
	 * The listing the call was booked ABOUT, or `null` for a call booked from the seller's profile
	 * (`DiscoveryCallRequest.subjectId`). Context for the host, never a gate.
	 */
	serviceBlueprintId: uuid.nullable(),
	/** The conferencing provider that minted the room, and the room itself. */
	providerSlug: z.string().max(40).nullable(),
	connectionId: uuid.nullable(),
	meetingUrl: z.string().max(600).nullable(),
	meetingExternalId: z.string().max(200).nullable(),
	/** The calendar mirror, so the call renders on both parties' grids. */
	eventId: uuid.nullable(),
	feeAmountMinor: minorUnits.nullable(),
	feeCurrency: currency.nullable(),
	/** Opaque provider payment reference (Stripe PaymentIntent). No PII. */
	paymentRef: z.string().max(200).nullable(),
	/** The hold behind a paid call: its sitting's one escrow (`projects.fn_book_consultation`). */
	escrowId: uuid.nullable(),
	/**
	 * The sitting a paid call settles on, on the host's hidden Consultations engagement (Decision #343,
	 * ruling C1). `null` on a courtesy call; required on a paid one unless it was declined or expired
	 * (`ck_call_paid_has_sitting`).
	 */
	sessionEventId: uuid.nullable(),
	/** Recorded outcomes, not a hard-coded policy. */
	refundAmountMinor: minorUnits.nullable(),
	penaltyAmountMinor: minorUnits.nullable(),
	proposedAt: timestamp,
	respondedAt: timestamp.nullable(),
	confirmedAt: timestamp.nullable(),
	cancelledAt: timestamp.nullable(),
	cancelledBy: CallParty.nullable(),
	cancellationReason: z.string().max(500).nullable(),
	/** True when the cancel landed inside the platform cancellation window. Derived in-DB. */
	isLateCancel: z.boolean(),
	completedAt: timestamp.nullable(),
	noShowParty: CallParty.nullable(),
	rescheduleCount: z.number().int().min(0),
	createdAt: timestamp,
	updatedAt: timestamp,
});
export type DiscoveryCall = z.infer<typeof DiscoveryCallSchema>;

/** Request a call. Every other constraint is enforced by the in-DB booking gate. */
export const RequestCallSchema = z.object({
	hostScheduleId: uuid,
	callType: CallType.default("courtesy"),
	proposedStart: timestamp,
	proposedEnd: timestamp,
	requesterTimezone: z.string().max(60).optional(),
	agenda: z.string().max(2000).optional(),
});
export type RequestCall = z.infer<typeof RequestCallSchema>;

/** Move a call along its lifecycle. Legality is enforced by the in-DB transition trigger. */
export const TransitionCallSchema = z.object({
	callId: uuid,
	status: CallStatus,
	/** Required when rescheduling (status back to `proposed`) with a new slot. */
	proposedStart: timestamp.optional(),
	proposedEnd: timestamp.optional(),
	/** Required when confirming. */
	confirmedStart: timestamp.optional(),
	confirmedEnd: timestamp.optional(),
	cancelledBy: CallParty.optional(),
	cancellationReason: z.string().max(500).optional(),
	noShowParty: CallParty.optional(),
});
export type TransitionCall = z.infer<typeof TransitionCallSchema>;
// #endregion

// #region Attendance & audit
/**
 * A row of `scheduling.call_attendance` — the "Digital Handshake" presence log, fed by
 * server-to-server conferencing webhooks. The evidence that a call actually happened, playing the
 * same role `projects.session_attendance` plays for a delivered Session Service.
 */
export const CallAttendanceSchema = z.object({
	id: uuid,
	callId: uuid,
	/** Null when the provider reported a participant the platform cannot map to an account. */
	userId: uuid.nullable(),
	joinedAt: timestamp,
	leftAt: timestamp.nullable(),
	sourceProviderSlug: z.string().max(40).nullable(),
	externalParticipantId: z.string().max(200).nullable(),
	createdAt: timestamp,
});
export type CallAttendance = z.infer<typeof CallAttendanceSchema>;

/** A row of `scheduling.call_audit` — one line per transition, reschedule, or link generation. */
export const CallAuditEntrySchema = z.object({
	id: uuid,
	callId: uuid,
	action: CallAction,
	actorUserId: uuid.nullable(),
	fromStatus: CallStatus.nullable(),
	toStatus: CallStatus.nullable(),
	slotStart: timestamp.nullable(),
	slotEnd: timestamp.nullable(),
	detail: z.string().max(500).nullable(),
	createdAt: timestamp,
});
export type CallAuditEntry = z.infer<typeof CallAuditEntrySchema>;
// #endregion

// #region Helpers
/** Terminal statuses — a call in one of these can never transition again. */
export const TERMINAL_CALL_STATUSES: readonly CallStatus[] = [
	"declined",
	"cancelled",
	"completed",
	"no_show",
	"expired",
];

/** Is this call finished, one way or another? Pure, total. */
export function isCallTerminal(status: CallStatus): boolean {
	return TERMINAL_CALL_STATUSES.includes(status);
}

/**
 * The legal-transition matrix, mirroring `scheduling.fn_enforce_call_transition` exactly. Keep the
 * two in step: the trigger is the authority, this is the client-side pre-check.
 */
export const CALL_TRANSITIONS: Record<CallStatus, readonly CallStatus[]> = {
	proposed: ["proposed", "confirmed", "declined", "cancelled", "expired"],
	confirmed: ["proposed", "cancelled", "completed", "no_show"],
	declined: [],
	cancelled: [],
	completed: [],
	no_show: [],
	expired: [],
};

/** May a call move from `from` to `to`? Pure, total. */
export function canTransitionCall(from: CallStatus, to: CallStatus): boolean {
	return CALL_TRANSITIONS[from].includes(to);
}

/** Human copy for each refusal code, for the booking UI. */
export const CALL_REFUSAL_COPY: Record<CallRefusalReason, string> = {
	calls_not_offered: "This person isn't taking calls right now.",
	courtesy_not_offered: "Free intro calls aren't offered here.",
	paid_not_offered: "Paid consultations aren't offered here.",
	paid_unavailable: "A paid consultation is booked and paid for at checkout.",
	duration_mismatch: "Pick one of the offered call lengths.",
	duration_exceeds_platform_max: "That call is longer than we allow.",
	inside_minimum_notice: "That's too soon — pick a later slot.",
	beyond_booking_horizon: "That's further ahead than bookings are open.",
	outside_call_window: "That time is outside their working hours.",
	slot_unavailable: "That slot has just been taken.",
	weekly_courtesy_cap_reached: "They're fully booked for free calls this week.",
	requester_in_cooldown: "You've had a free call recently — try again later.",
};
// #endregion
