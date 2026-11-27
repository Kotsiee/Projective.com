import { z } from "zod";
import { MoneyViewSchema } from "../finance/wallet.ts";

/**
 * Event COORDINATION — who is coming, what the occurrence is worth, how a time gets moved, and what
 * has happened to it since it was created.
 *
 * `./scheduling.ts` positions an event on a grid; this file describes the negotiation around it.
 * The two are deliberately separate because the calendar ENGINE (`@projective/ui/calendar`) needs
 * only the former: it is a portable, zod-free, product-agnostic renderer, so RSVP states, votes and
 * money must never become part of its presentational contract. An event carrying these fields flows
 * through the engine untouched (object identity is preserved across `onOpenEvent`) and the app casts
 * back to the Zod type at the boundary, exactly as it already does.
 *
 * **Money.** Every figure is a {@link MoneyViewSchema} — the ONE money shape on the platform
 * (integer minor units + currency + a server-formatted display string + the pre-conversion origin).
 * It is imported from `finance`, never re-declared: a second money representation is how a total
 * comes to disagree with the ledger it was drawn from. Nothing here is a float, and no client
 * multiplies seats by a price — {@link EventPricingSchema.occurrenceEarnings} arrives computed.
 *
 * **The rules are here, not in a component.** The business rules below govern commitments and money,
 * so they are pure exported functions with unit tests beside them ({@link ./coordination_test.ts})
 * rather than conditions inlined into a modal. A surface that needs to know whether a reschedule is
 * still allowed asks {@link canReschedule}; there is no second implementation to drift. The fat
 * `ScheduleBackendService` applies these same functions — it never re-derives a rule — so a refusal
 * a surface predicts and a refusal the server issues cannot disagree.
 *
 * **Privacy is not here.** What a given VIEWER is allowed to receive of all this is a separate
 * concern with a separate file ({@link ./privacy.ts}), applied at the service boundary on the way
 * out. Keeping the two apart is deliberate: these rules answer "may this happen", that one answers
 * "may this person see it", and conflating them is how a payload comes to be filtered by whether a
 * block is masked rather than by who is asking.
 *
 * Like its siblings this is a READ + WRITE projection: the shapes are what a surface renders and
 * what it posts back, not table rows (contrast `./rows.ts`). See the module note in `./mod.ts` for
 * what the live path would need to persist them.
 */

// #region Business rules — named constants
/** One hour in ms. Private: the exported rules speak in hours, callers in instants. */
const HOUR_MS = 3_600_000;

/**
 * How close to an event rescheduling stops being allowed, for an event with NO money behind it (a
 * project sync, a milestone, a courtesy call). Inside this window the other party has almost certainly
 * arranged their day around the slot, so moving it stops being a negotiation and becomes a
 * cancellation.
 *
 * A money-bearing event (a sitting, or a paid call: {@link isMoneyBearing}) locks out at the money
 * window instead, `session_cancel_notice_hours` (Decision #343, ruling C2 (b), Option C), so a move is
 * always decided while every attendee can still cancel against either time for a full refund.
 * {@link lockoutHoursFor} chooses between the two, and every rule below takes its answer.
 */
export const RESCHEDULE_LOCKOUT_HOURS = 12;
/** {@link RESCHEDULE_LOCKOUT_HOURS} in milliseconds. */
export const RESCHEDULE_LOCKOUT_MS = RESCHEDULE_LOCKOUT_HOURS * HOUR_MS;

/**
 * How far ahead of the earliest slot on the ballot a vote resolves, for an event with no money behind
 * it, so the winner is announced with enough notice to be actionable. A money-bearing event resolves
 * `session_cancel_notice_hours` ahead ({@link voteLeadHoursFor}).
 *
 * Deliberately a SEPARATE constant from {@link RESCHEDULE_LOCKOUT_HOURS} even though both are 12
 * today: one governs whether a time may be touched, the other when a decision is taken. Collapsing
 * them into one figure would silently couple two unrelated policies the first time either moves.
 */
export const VOTE_RESOLUTION_LEAD_HOURS = 12;
/** {@link VOTE_RESOLUTION_LEAD_HOURS} in milliseconds. */
export const VOTE_RESOLUTION_LEAD_MS = VOTE_RESOLUTION_LEAD_HOURS * HOUR_MS;

/**
 * The two windows one event's reschedule is judged by: how close to its start nothing moves, and how
 * far ahead of the earliest option a vote is decided. Server-stamped on an event
 * (`CalendarEvent.rescheduleWindows`) from {@link windowsFor}, so the planner, the Event Modal and the
 * SQL deadline (`scheduling.fn_vote_deadline`) all judge one event by the same two figures.
 */
export const RescheduleWindowsSchema = z.object({
	lockoutHours: z.number().int().min(0).max(720),
	voteLeadHours: z.number().int().min(0).max(720),
});
export type RescheduleWindows = z.infer<typeof RescheduleWindowsSchema>;

/** The windows of an event with no money behind it — the default every rule assumes. */
export const DEFAULT_RESCHEDULE_WINDOWS: RescheduleWindows = Object.freeze({
	lockoutHours: RESCHEDULE_LOCKOUT_HOURS,
	voteLeadHours: VOTE_RESOLUTION_LEAD_HOURS,
});

/**
 * What decides whether an event has money behind it: the sitting it mirrors
 * (`scheduling.events.source_session_event_id`), or the paid discovery call it is.
 */
export interface MoneySignal {
	/** The sitting this event mirrors, when it is one. */
	sourceSessionEventId?: string | null;
	/** The discovery call's type, when it is one. */
	callType?: "courtesy" | "paid" | null;
}

/**
 * Has this event money behind it? A session sitting (1-1 or group) always has; a discovery call has
 * only when it is paid. A sync, a milestone or a courtesy call has none. The SQL twin is
 * `scheduling.fn_event_is_money_bearing` (`00001510`), pinned by `coordination.contract.test.ts`.
 */
export function isMoneyBearing(event: MoneySignal): boolean {
	return !!event.sourceSessionEventId || event.callType === "paid";
}

/**
 * The reschedule lockout for this event, in hours: the money window `noticeHours`
 * (`session_cancel_notice_hours`) for a money-bearing one, {@link RESCHEDULE_LOCKOUT_HOURS} otherwise.
 * SQL twin: `scheduling.fn_reschedule_lockout_hours`.
 */
export function lockoutHoursFor(event: MoneySignal, noticeHours: number): number {
	return isMoneyBearing(event) ? noticeHours : RESCHEDULE_LOCKOUT_HOURS;
}

/**
 * How far ahead of the earliest option a vote on this event is decided, in hours: `noticeHours` for
 * a money-bearing event, {@link VOTE_RESOLUTION_LEAD_HOURS} otherwise. SQL twin:
 * `scheduling.fn_vote_lead_hours`.
 */
export function voteLeadHoursFor(event: MoneySignal, noticeHours: number): number {
	return isMoneyBearing(event) ? noticeHours : VOTE_RESOLUTION_LEAD_HOURS;
}

/** Both windows for this event ({@link lockoutHoursFor}, {@link voteLeadHoursFor}). */
export function windowsFor(event: MoneySignal, noticeHours: number): RescheduleWindows {
	return {
		lockoutHours: lockoutHoursFor(event, noticeHours),
		voteLeadHours: voteLeadHoursFor(event, noticeHours),
	};
}

/**
 * The minimum number of slots that must be on the ballot before a vote may open. One option is not
 * a vote — it is an announcement, and putting it to a cohort implies a choice they do not have.
 */
export const MIN_VOTE_PROPOSALS = 2;

/**
 * The most slots one round may hold, approved or not.
 *
 * The same figure is enforced in THREE places, and they must move together:
 * {@link EventRescheduleSchema}'s `proposals` array, the planner's `ballot_full` refusal, and the
 * `scheduling.fn_cap_reschedule_proposals` trigger (`00001510`), which counts under a row lock so two
 * concurrent offers cannot both take the last place. A contract test reads the migration and pins the
 * SQL literal to this constant. A cap that existed in only one of them is how a thirteenth slot came to
 * be stored and then silently dropped by the read, where re-offering it answered "already proposed"
 * for a time nobody could see.
 */
export const RESCHEDULE_PROPOSALS_MAX = 12;

/**
 * The most slots one attendee may have waiting on the host's approval in one round (Decision #343,
 * ruling C6 D8). Without it one attendee could fill {@link RESCHEDULE_PROPOSALS_MAX} alone and leave
 * the host no room to offer a time. The host's own slots are outside it: they arrive approved.
 *
 * Enforced twice: the planner's `proposer_quota` refusal ({@link proposerHasRoom}) and
 * `scheduling.fn_cap_reschedule_proposals` (`00001510`), which counts under the round's lock.
 * `coordination.contract.test.ts` pins the SQL literal to this constant.
 */
export const RESCHEDULE_ATTENDEE_PROPOSALS_MAX = 3;

/**
 * The longest a replacement slot may run. A replacement already keeps the event's own length
 * ({@link slotRefusal}); this is the database's backstop to that rule (`ck_proposal_span` in
 * `00000022`, pinned by `coordination.contract.test.ts`), so an event longer than this cannot be
 * moved by proposing a time at all.
 */
export const RESCHEDULE_SLOT_MAX_HOURS = 24;
/** {@link RESCHEDULE_SLOT_MAX_HOURS} in milliseconds. */
export const RESCHEDULE_SLOT_MAX_MS = RESCHEDULE_SLOT_MAX_HOURS * HOUR_MS;
// #endregion

// #region Party identity
/**
 * A person attached to an event — the actor on a history line, the author of a proposal, a voter.
 *
 * Field-for-field identical to the projects domain's `ProjectPartySchema` so one renderer reads
 * both, but declared locally rather than imported: a public `/[handle]/availability` page is
 * guest-reachable and has no business dragging in the engagement type graph to draw a face.
 */
export const SchedulingPartySchema = z.object({
	name: z.string().min(1).max(120),
	/** Avatar URL (Unsplash face crops in fixtures, per DESIGN_SYSTEM.md §C.4). */
	avatar: z.string().max(400).nullable(),
	handle: z.string().max(40).nullable(),
});
export type SchedulingParty = z.infer<typeof SchedulingPartySchema>;
// #endregion

// #region Attendees + RSVP
/**
 * An invitee's answer.
 *
 * `pending` is a real state, not the absence of one: "has not answered yet" and "said no" are
 * different facts to a host deciding whether a session is viable, so the roster always carries a
 * response and never leaves it undefined.
 */
export const RsvpResponse = z.enum(["accepted", "rejected", "tentative", "pending"]);
export type RsvpResponse = z.infer<typeof RsvpResponse>;

/** Human labels for the four responses. */
export const RSVP_LABEL: Record<RsvpResponse, string> = {
	accepted: "Going",
	rejected: "Not going",
	tentative: "Maybe",
	pending: "No answer yet",
};

/** The three answers a seat can give. One list, so every surface words them alike. */
export const RSVP_ACTIONS: readonly {
	value: RsvpResponse;
	label: string;
	severity: "success" | "warning" | "danger";
}[] = [
	{ value: "accepted", label: "Accept", severity: "success" },
	{ value: "tentative", label: "Tentative", severity: "warning" },
	{ value: "rejected", label: "Decline", severity: "danger" },
];

/** Why someone is on the roster — drives whether their absence blocks the meeting. */
export const AttendeeRole = z.enum(["host", "participant", "optional"]);
export type AttendeeRole = z.infer<typeof AttendeeRole>;

/** One row of an event's participant list. */
export const EventAttendeeSchema = SchedulingPartySchema.extend({
	/** Stable per-event id — the key a vote and a per-attendee write address. */
	id: z.string().min(1).max(120),
	role: AttendeeRole,
	response: RsvpResponse,
	/** Epoch ms (UTC) of the answer; `null` while `pending`. */
	respondedAt: z.number().int().nullable(),
	/**
	 * True on the acting viewer's own row. Server-resolved: the client has no reliable way to
	 * recognise itself in a roster (a handle can be absent, and a display name is not an identity).
	 */
	isViewer: z.boolean().default(false),
	/** A short note the attendee left with their answer ("joining late"). */
	note: z.string().max(280).nullable(),
	/**
	 * A seat with no account behind it: a guest (`./guests.ts`), or somebody whose account has since
	 * gone. Neither can reach a round, so neither holds a vote.
	 */
	isGuest: z.boolean().optional(),
	/** A guest's address. Only somebody who manages the entry is ever sent this. */
	email: z.string().max(320).optional(),
	/** The latest email to this guest could not be delivered. Sent like {@link email}. */
	undelivered: z.boolean().optional(),
});
export type EventAttendee = z.infer<typeof EventAttendeeSchema>;
// #endregion

// #region Money
/**
 * How an occurrence is priced. `free` is explicit rather than a null price, because a courtesy call
 * being deliberately free and a session whose price has not been set are different facts.
 */
export const EventPricingModel = z.enum(["free", "per_seat", "per_session"]);
export type EventPricingModel = z.infer<typeof EventPricingModel>;

/**
 * What an event is worth — for a paid group session, a recurring class, or a paid discovery call.
 *
 * Every total is SERVER-COMPUTED. The client renders `display` strings and never multiplies a seat
 * price by an attendee count: a rounded per-seat figure times a count does not reliably equal the
 * amount that will actually be released, and a host reading a fabricated number would be reading a
 * promise nobody made.
 */
export const EventPricingSchema = z.object({
	model: EventPricingModel,
	/** What one seat (`per_seat`) or the whole booking (`per_session`) costs. `null` when free. */
	unitPrice: MoneyViewSchema.nullable(),
	/** Seats actually paid for — the multiplicand behind {@link occurrenceEarnings}. */
	paidSeats: z.number().int().min(0),
	/** What the host earns from THIS occurrence, net of nothing — gross, as the ledger will see it. */
	occurrenceEarnings: MoneyViewSchema.nullable(),
	/**
	 * What the host earns across {@link remainingOccurrences} of a recurring session. `null` for a
	 * one-off, so a single booking never advertises a series total it does not have.
	 */
	seriesEarnings: MoneyViewSchema.nullable(),
	/** Occurrences {@link seriesEarnings} covers, this one included. `1` for a one-off. */
	remainingOccurrences: z.number().int().min(1),
	/** Whether the viewer has already paid for their seat (gates the pay affordance). */
	viewerHasPaid: z.boolean().default(false),
});
export type EventPricing = z.infer<typeof EventPricingSchema>;
// #endregion

// #region Rescheduling + voting
/** Which side of the table a proposed slot came from. */
export const ProposerRole = z.enum(["host", "attendee"]);
export type ProposerRole = z.infer<typeof ProposerRole>;

/** One attendee backing one proposed slot. */
export const ProposalVoteSchema = SchedulingPartySchema.extend({
	/** The {@link EventAttendeeSchema.id} that cast it — one vote per attendee, per negotiation. */
	attendeeId: z.string().min(1).max(120),
	/** Epoch ms (UTC) the vote was cast. */
	at: z.number().int(),
});
export type ProposalVote = z.infer<typeof ProposalVoteSchema>;

/** An alternative slot somebody has put forward. */
export const RescheduleProposalSchema = z.object({
	id: z.string().min(1).max(80),
	/** Epoch ms (UTC) of the proposed start / end. */
	start: z.number().int(),
	end: z.number().int(),
	proposedBy: SchedulingPartySchema,
	proposedByRole: ProposerRole,
	proposedAt: z.number().int(),
	/**
	 * Whether the host has let this slot onto the ballot.
	 *
	 * A host's own slot arrives approved — offering a time and then approving it would be theatre.
	 * A client's needs the freelancer's approval first, because the freelancer's calendar is the
	 * scarce side of the arrangement and a client should not be able to put a time in front of a
	 * cohort that the person delivering the work cannot make. See {@link isProposalOnBallot}.
	 */
	approved: z.boolean(),
	note: z.string().max(280).nullable(),
	votes: z.array(ProposalVoteSchema).max(200).default([]),
	/**
	 * True on a slot the acting viewer offered. Server-resolved, like
	 * {@link EventAttendeeSchema.isViewer}: a proposer's name is not an identity, and the planner
	 * counts a proposer's own waiting slots by it ({@link proposerHasRoom}).
	 */
	proposedByViewer: z.boolean().optional(),
});
export type RescheduleProposal = z.infer<typeof RescheduleProposalSchema>;

/**
 * How this negotiation is settled: a 1-on-1 waits for the other party to confirm, a group session
 * puts the options to its cohort. The mode is a property of the EVENT (how many people have to
 * agree), not a choice the opener makes.
 */
export const RescheduleMode = z.enum(["counterparty", "vote"]);
export type RescheduleMode = z.infer<typeof RescheduleMode>;

/**
 * Which mode an event settles in, from its head count (the host included).
 *
 * Two people is a conversation and is settled by the other one saying yes; three or more is a vote.
 * Exported so the fixtures, the fat service and any surface derive it from ONE rule — the mode
 * decides which controls render and which refusals are possible, so two implementations of it would
 * eventually offer a "vote" of one.
 */
export function rescheduleModeFor(attendeeCount: number): RescheduleMode {
	return attendeeCount > 2 ? "vote" : "counterparty";
}

/**
 * Where the negotiation has got to.
 *
 * `collecting` is the host assembling slots before anything goes out — a vote cannot open until the
 * ballot holds {@link MIN_VOTE_PROPOSALS}, so there is a real interval during which proposals exist
 * and nobody has been asked anything. A per-proposal `approved: false` covers "waiting on the host",
 * which is why that is not a status here: two client proposals can be outstanding while a vote runs.
 *
 * **`resolved` and `lapsed` are two different endings and neither is the other's null case.**
 * `resolved` means a time was chosen and {@link EventRescheduleSchema.resolvedProposalId} names it;
 * `lapsed` means the cohort was asked, the question closed, and no slot reached a majority, so the
 * original time stands. Folding the second into `resolved` with a null winner was rejected: a reader
 * of `resolved` must be able to assume something was decided, and an overloaded null is how a
 * surface comes to render "moved to —".
 *
 * All three endings are terminal FOR THAT ROUND. Proposing again starts a fresh round (see
 * {@link EventRescheduleSchema.round}), which is why `withdrawn` is an ending rather than a trap.
 */
export const RescheduleStatus = z.enum([
	"none",
	"collecting",
	"awaiting_counterparty",
	"voting",
	"resolved",
	"lapsed",
	"withdrawn",
]);
export type RescheduleStatus = z.infer<typeof RescheduleStatus>;

/** The statuses from which nothing further can be asked of the current round. */
const CLOSED_STATUSES: readonly RescheduleStatus[] = ["resolved", "lapsed", "withdrawn"];

/**
 * Has this round ended? A closed round accepts no votes, approvals or confirmations — only a fresh
 * {@link RescheduleAction} `propose`, which opens the next one.
 */
export function isRescheduleClosed(status: RescheduleStatus): boolean {
	return CLOSED_STATUSES.includes(status);
}

/**
 * Does this round have room for one more slot ({@link RESCHEDULE_PROPOSALS_MAX})?
 *
 * A closed round always does, because a slot offered on it opens the NEXT round with an empty ballot.
 * Pass the SETTLED negotiation ({@link settleVote}): a vote whose deadline has passed is closed even
 * while its stored status still reads `voting`, and judging room on the stale status refuses, as
 * `ballot_full`, a slot the server would accept as the next round. The planner and the Event Modal
 * both call this, so the cap has one implementation on each side of the wire.
 */
export function roundHasRoom(reschedule: EventReschedule): boolean {
	return isRescheduleClosed(reschedule.status) ||
		reschedule.proposals.length < RESCHEDULE_PROPOSALS_MAX;
}

/** How many of the viewer's own slots on this round are still waiting for the host's approval. */
export function pendingProposalsOf(proposals: readonly RescheduleProposal[]): number {
	let n = 0;
	for (const p of proposals) {
		if (p.proposedByViewer && p.proposedByRole === "attendee" && !p.approved) n++;
	}
	return n;
}

/**
 * May the viewer offer one more slot on this round ({@link RESCHEDULE_ATTENDEE_PROPOSALS_MAX})?
 *
 * The host always may: their slots arrive approved, and {@link roundHasRoom} already bounds them. A
 * closed round always has room, because the slot opens the next round. Pass the SETTLED negotiation,
 * for the reason {@link roundHasRoom} gives. The planner and the Event Modal both call this.
 */
export function proposerHasRoom(reschedule: EventReschedule, viewerIsHost: boolean): boolean {
	if (viewerIsHost || isRescheduleClosed(reschedule.status)) return true;
	return pendingProposalsOf(reschedule.proposals) < RESCHEDULE_ATTENDEE_PROPOSALS_MAX;
}

/** The open (or most recent) attempt to move an event. */
export const EventRescheduleSchema = z.object({
	mode: RescheduleMode,
	status: RescheduleStatus,
	openedBy: SchedulingPartySchema.nullable(),
	/** Epoch ms (UTC) the negotiation opened; `null` when {@link RescheduleStatus} is `none`. */
	openedAt: z.number().int().nullable(),
	proposals: z.array(RescheduleProposalSchema).max(RESCHEDULE_PROPOSALS_MAX).default([]),
	/**
	 * Epoch ms (UTC) the vote closes — {@link VOTE_RESOLUTION_LEAD_HOURS} before the EARLIEST slot on
	 * the ballot, or the event's own lockout if that comes first ({@link voteResolvesAt}).
	 * Server-stamped so SSR and the hydrated island agree on a deadline rather than each deriving it
	 * from a clock they separately own; on a LIVE vote the read re-derives it from the ballot it read,
	 * so a stamp two concurrent writes raced over can never be what a reader is shown. `null` off a
	 * vote.
	 *
	 * Retained through `resolved` and `lapsed` — it is the instant the decision was taken, which a
	 * history line and a "closed 3 hours ago" label both read. Cleared on `withdrawn`, because a
	 * question that was pulled no longer has a deadline to have arrived.
	 */
	resolvesAt: z.number().int().nullable(),
	/** The proposal that won; `null` unless `resolved`. */
	resolvedProposalId: z.string().max(80).nullable(),
	/**
	 * Which attempt this is, from zero. A session may legitimately be moved more than once, and a
	 * withdrawn or lapsed round is not a reason to lose the ability to ask again — so `propose` after
	 * a closed round starts round `n + 1` with an empty ballot rather than appending to a question
	 * nobody can answer any more. It also keeps proposal ids unique across rounds.
	 */
	round: z.number().int().min(0).default(0),
});
export type EventReschedule = z.infer<typeof EventRescheduleSchema>;

/** The moves a party can make on a negotiation — the write vocabulary the thin route accepts. */
export const RescheduleAction = z.enum([
	"propose",
	"approve",
	"open",
	"vote",
	"confirm",
	"withdraw",
]);
export type RescheduleAction = z.infer<typeof RescheduleAction>;

/**
 * Machine-readable refusal codes, mirroring the {@link CallRefusalReason} precedent: a reason rather
 * than a bare boolean lets a surface explain a refusal without re-deriving the rules client-side,
 * and keeps the explanation identical wherever the refusal is rendered.
 */
export const RescheduleRefusalReason = z.enum([
	"inside_lockout",
	"proposal_inside_lockout",
	"event_passed",
	"not_enough_proposals",
	"proposal_not_approved",
	"unknown_proposal",
	"vote_closed",
	"no_majority",
	"not_permitted",
	"duplicate_vote",
	"ballot_full",
	"not_offered",
	"slot_inside_lockout",
	"proposer_quota",
	"duration_changed",
	"slot_too_long",
	"time_fixed",
]);
export type RescheduleRefusalReason = z.infer<typeof RescheduleRefusalReason>;

/** Human copy for each refusal code. */
export const RESCHEDULE_REFUSAL_COPY: Record<RescheduleRefusalReason, string> = {
	inside_lockout: `Too late to move this — it starts in under ${RESCHEDULE_LOCKOUT_HOURS} hours.`,
	proposal_inside_lockout:
		`Offer a time at least ${RESCHEDULE_LOCKOUT_HOURS} hours away — anything sooner could not be taken up.`,
	event_passed: "That session has already finished.",
	not_enough_proposals: "Offer at least two alternative times before opening a vote.",
	proposal_not_approved: "That time is waiting on the host's approval.",
	unknown_proposal: "That time is no longer on the table.",
	vote_closed: "Voting has closed for this session.",
	no_majority: "No time has a majority yet.",
	not_permitted: "You can't make that change.",
	duplicate_vote: "You've already voted.",
	ballot_full:
		`This round already has ${RESCHEDULE_PROPOSALS_MAX} times on the table — no more can be offered until it closes.`,
	not_offered: "The host hasn't put this time to you yet.",
	slot_inside_lockout:
		`That time is now less than ${RESCHEDULE_LOCKOUT_HOURS} hours away, so it can no longer be agreed.`,
	proposer_quota:
		`You already have ${RESCHEDULE_ATTENDEE_PROPOSALS_MAX} times waiting on the host. Once one is answered, you can offer another.`,
	duration_changed:
		"A new time keeps the meeting's length. It moves the meeting, it doesn't make it longer or shorter.",
	slot_too_long:
		`This runs longer than ${RESCHEDULE_SLOT_MAX_HOURS} hours, so it can't be moved by offering a new time.`,
	time_fixed: "A group session keeps the time it was given. It can't be put to a vote yet.",
};

/**
 * The copy for a refusal on an event judged by `windows`. The three lockout refusals name the
 * event's own lockout (24 hours on a sitting, 12 on a sync); every other refusal reads as
 * {@link RESCHEDULE_REFUSAL_COPY} does.
 */
export function rescheduleRefusalCopy(
	reason: RescheduleRefusalReason,
	windows: RescheduleWindows = DEFAULT_RESCHEDULE_WINDOWS,
): string {
	const h = windows.lockoutHours;
	switch (reason) {
		case "inside_lockout":
			return `Too late to move this — it starts in under ${h} hours.`;
		case "proposal_inside_lockout":
			return `Offer a time at least ${h} hours away — anything sooner could not be taken up.`;
		case "slot_inside_lockout":
			return `That time is now less than ${h} hours away, so it can no longer be agreed.`;
		default:
			return RESCHEDULE_REFUSAL_COPY[reason];
	}
}
// #endregion

// #region History
/** What a {@link EventHistoryEntry} records — drives its glyph and tone. */
export const EventHistoryKind = z.enum([
	"created",
	"edited",
	"rescheduled",
	"proposal",
	"vote",
	"rsvp",
	"attachment",
	"meeting_link",
	"cancelled",
]);
export type EventHistoryKind = z.infer<typeof EventHistoryKind>;

/**
 * One entry in an event's chronological audit log.
 *
 * Shaped to match the projects domain's `TicketHistoryEntrySchema` field for field, so the two logs
 * read alike and a single row renderer serves both. `at` is an ISO string rather than the epoch ms
 * this domain uses elsewhere for the same reason it is on a ticket: a history line is LISTED, never
 * positioned on a grid, so it does not need the calendar engine's numeric contract.
 *
 * Append-only. Nothing is edited or removed — a correction is a new line (root CLAUDE.md §5).
 */
export const EventHistoryEntrySchema = z.object({
	id: z.string().min(1).max(80),
	kind: EventHistoryKind,
	/** Who acted; `null` for a system transition (a vote resolving on its deadline). */
	actor: SchedulingPartySchema.nullable(),
	/** The headline — "Proposed Thu 14:00", "Marked Going". */
	summary: z.string().min(1).max(200),
	/** Optional supporting line (the diff, the reason). */
	detail: z.string().max(400).nullable(),
	at: z.string(),
	dateLabel: z.string().max(28),
	/**
	 * Whether the acting viewer has not yet seen this event. A per-viewer fact, so it is resolved
	 * server-side rather than inferred from a timestamp the client would compare against a clock it
	 * does not own.
	 */
	unread: z.boolean().default(false),
	/**
	 * What this line points at when following it means going somewhere — a proposal id, an attendee
	 * id. `null` for a line with no destination. (The ticket log's positional `targetPath` addresses
	 * a submission TREE; an event has no tree, so a flat id is the honest equivalent.)
	 */
	targetId: z.string().max(120).nullable(),
});
export type EventHistoryEntry = z.infer<typeof EventHistoryEntrySchema>;
// #endregion

// #region Business rules — pure predicates
/**
 * The instant rescheduling closes for an event starting at `eventStartMs`. Exposed so a surface can
 * render a countdown against the same figure the refusal is computed from.
 */
export function rescheduleLockoutAt(
	eventStartMs: number,
	windows: RescheduleWindows = DEFAULT_RESCHEDULE_WINDOWS,
): number {
	return eventStartMs - windows.lockoutHours * HOUR_MS;
}

/**
 * May this event still be moved? False once it starts in less than its lockout (`windows`, by default
 * {@link RESCHEDULE_LOCKOUT_HOURS}; a money-bearing event's is the money window, {@link windowsFor}) —
 * and therefore also false for an event that has already started or finished, which falls out of the
 * same comparison rather than needing a second rule.
 *
 * The boundary is inclusive: at exactly the lockout the notice period is still satisfied.
 */
export function canReschedule(
	nowMs: number,
	eventStartMs: number,
	windows: RescheduleWindows = DEFAULT_RESCHEDULE_WINDOWS,
): boolean {
	return eventStartMs - nowMs >= windows.lockoutHours * HOUR_MS;
}

/**
 * Why this slot may not replace an event running `eventStartMs`–`eventEndMs`, or `null` when it may.
 *
 * A replacement keeps the event's length (Decision #343, ruling C6 D8): a move is a move, never an
 * extension, and a session's length is the listing's anyway. No slot runs longer than
 * {@link RESCHEDULE_SLOT_MAX_HOURS}, so an event longer than that has no slot that may replace it.
 * `scheduling.fn_cap_reschedule_proposals` and `ck_proposal_span` hold the same two rules.
 */
export function slotRefusal(
	eventStartMs: number,
	eventEndMs: number,
	start: number,
	end: number,
): RescheduleRefusalReason | null {
	if (end - start !== eventEndMs - eventStartMs) return "duration_changed";
	if (end - start > RESCHEDULE_SLOT_MAX_MS) return "slot_too_long";
	return null;
}

/**
 * Is this slot on the ballot — i.e. may it be voted for or confirmed?
 *
 * A host's slot always is. An attendee's (in practice, a client's) needs the host's approval first,
 * so an unapproved client proposal is visible to the host as a request but is not an option anybody
 * else can pick.
 */
export function isProposalOnBallot(proposal: RescheduleProposal): boolean {
	return proposal.proposedByRole === "host" || proposal.approved;
}

/** The subset of `proposals` that can actually be chosen — see {@link isProposalOnBallot}. */
export function ballotProposals(
	proposals: readonly RescheduleProposal[],
): RescheduleProposal[] {
	return proposals.filter(isProposalOnBallot);
}

/**
 * May a vote be opened on these proposals? Requires {@link MIN_VOTE_PROPOSALS} slots ON THE BALLOT,
 * which is how "the freelancer must supply at least two alternatives" is enforced: a host's slots
 * qualify on arrival, so an unapproved client proposal cannot be used to make up the number.
 */
export function canOpenVote(proposals: readonly RescheduleProposal[]): boolean {
	return ballotProposals(proposals).length >= MIN_VOTE_PROPOSALS;
}

/**
 * When the vote closes: the EARLIER of two instants.
 *
 * - The vote lead (`windows.voteLeadHours`: {@link VOTE_RESOLUTION_LEAD_HOURS}, or the money window on
 *   a money-bearing event, {@link windowsFor}) before the earliest slot on the ballot — once the first
 *   option's notice period is gone that option can no longer be chosen, and a ballot that can still
 *   elect an unusable time is not a ballot.
 * - The event's OWN lockout ({@link rescheduleLockoutAt}). Every slot on a ballot may lie after the
 *   meeting it would replace — moving Tuesday's crit to next week is the ordinary case — and without
 *   this cap the vote stayed open past the point where nothing may move the event at all: nobody
 *   could vote any more (the lockout refuses every action), yet the round sat `voting` until a
 *   deadline days after the meeting had happened, and the first read after that settled it and moved
 *   a session that had already taken place. Closing at the lockout means a vote is decided while the
 *   event is still movable, so the move it makes — however late a reader records it — was a move the
 *   rules allowed at the instant it was decided.
 *
 * Every ballot slot therefore starts at least the lead after the deadline, which is why a vote that
 * carries never elects a slot inside its own notice period. On a money-bearing event both windows are
 * the money window, so the decision lands at least that long before the old start AND the new one:
 * every attendee can still cancel against either time for a full refund (ruling C2 (b)).
 *
 * `null` when nothing is on the ballot. The result may already be in the past, which is a real and
 * renderable state (see {@link voteIsOpen}), not an error. The same formula is maintained in SQL by
 * `scheduling.fn_vote_deadline` (`00001510`); `coordination.contract.test.ts` pins its literals.
 */
export function voteResolvesAt(
	proposals: readonly RescheduleProposal[],
	eventStartMs: number,
	windows: RescheduleWindows = DEFAULT_RESCHEDULE_WINDOWS,
): number | null {
	const ballot = ballotProposals(proposals);
	if (ballot.length === 0) return null;
	let earliest = ballot[0].start;
	for (const p of ballot) if (p.start < earliest) earliest = p.start;
	return Math.min(
		earliest - windows.voteLeadHours * HOUR_MS,
		rescheduleLockoutAt(eventStartMs, windows),
	);
}

/**
 * Is voting still open at `nowMs`? Exclusive at the deadline: the vote resolves AT that instant, so
 * a ballot cast on the stroke of it arrives after the decision.
 */
export function voteIsOpen(
	nowMs: number,
	proposals: readonly RescheduleProposal[],
	eventStartMs: number,
	windows: RescheduleWindows = DEFAULT_RESCHEDULE_WINDOWS,
): boolean {
	const at = voteResolvesAt(proposals, eventStartMs, windows);
	return at !== null && nowMs < at;
}

/**
 * Why this seat may not accept this slot on a 1-on-1 (`counterparty`) negotiation — or `null` when
 * it may.
 *
 * **The party who did NOT offer the time is the one who accepts it.** A host's slot is accepted by
 * the attendee, and only once the host has put it to them (`awaiting_counterparty`) — before that the
 * host is still composing, and a slot accepted mid-composition was never offered. An attendee's slot
 * is accepted by the host, in either open state: the host is the scarce calendar, so their acceptance
 * IS the approval a vote would have needed, and asking them to "approve" and then "open" a question
 * whose only possible answer is their own would be a dead end (there was no control for it at all).
 *
 * Last, the slot itself must still be takeable ({@link canReschedule}): it cleared the lockout when
 * it was offered, but an offer left unanswered for a day can be accepted into a time four hours away,
 * or already past, and the event would be moved there.
 *
 * Closed rounds are refused before this is asked; the planner and the Event Modal both call it, so the
 * rule has one implementation on each side of the wire.
 */
export function counterpartyAcceptRefusal(
	nowMs: number,
	status: RescheduleStatus,
	proposal: RescheduleProposal,
	viewerIsHost: boolean,
	windows: RescheduleWindows = DEFAULT_RESCHEDULE_WINDOWS,
): RescheduleRefusalReason | null {
	const offeredByHost = proposal.proposedByRole === "host";
	if (offeredByHost === viewerIsHost) return "not_permitted";
	if (offeredByHost && status !== "awaiting_counterparty") return "not_offered";
	if (!canReschedule(nowMs, proposal.start, windows)) return "slot_inside_lockout";
	return null;
}

/**
 * Why the host may not put this attendee's slot on the ballot — or `null` when they may.
 *
 * A slot that has drifted inside its notice period cannot be chosen, and approving it onto a LIVE
 * ballot would do worse than nothing: it becomes the earliest option, drags the vote's deadline into
 * the past, and closes a vote that everybody was still answering.
 */
export function approvalRefusal(
	nowMs: number,
	proposal: RescheduleProposal,
	windows: RescheduleWindows = DEFAULT_RESCHEDULE_WINDOWS,
): RescheduleRefusalReason | null {
	return canReschedule(nowMs, proposal.start, windows) ? null : "slot_inside_lockout";
}

/**
 * May a 1-on-1 be put to the attendee? It needs at least one slot the HOST offered that is still
 * takeable — an attendee cannot accept their own slot ({@link counterpartyAcceptRefusal}), so a
 * question whose only options are theirs, or whose options have all gone stale, has no answer anybody
 * could give.
 */
export function canOpenCounterparty(
	nowMs: number,
	proposals: readonly RescheduleProposal[],
	windows: RescheduleWindows = DEFAULT_RESCHEDULE_WINDOWS,
): boolean {
	return proposals.some((p) =>
		p.proposedByRole === "host" && canReschedule(nowMs, p.start, windows)
	);
}
// #endregion

// #region Derived views (counting, never deciding)
/** Votes per ballot proposal, highest first; ties broken by the earlier slot, then by id. */
export function voteTally(
	proposals: readonly RescheduleProposal[],
): { proposalId: string; votes: number }[] {
	return ballotProposals(proposals)
		.slice()
		.sort((a, b) =>
			b.votes.length - a.votes.length || a.start - b.start || a.id.localeCompare(b.id)
		)
		.map((p) => ({ proposalId: p.id, votes: p.votes.length }));
}

/**
 * The proposal currently winning, or `null` when the ballot is empty. Deterministic on a tie (the
 * earlier slot wins) so the same ballot always resolves the same way, on the server and in a
 * preview alike.
 */
export function leadingProposal(
	proposals: readonly RescheduleProposal[],
): RescheduleProposal | null {
	const top = voteTally(proposals)[0];
	if (!top) return null;
	return proposals.find((p) => p.id === top.proposalId) ?? null;
}

/** The proposal this attendee backed, or `null` when they have not voted. */
export function voteOf(
	proposals: readonly RescheduleProposal[],
	attendeeId: string,
): RescheduleProposal | null {
	return proposals.find((p) => p.votes.some((v) => v.attendeeId === attendeeId)) ?? null;
}

/** Head-count per response. Every key is always present, so a zero renders as a zero. */
export function rsvpTally(roster: readonly EventAttendee[]): Record<RsvpResponse, number> {
	const out: Record<RsvpResponse, number> = {
		accepted: 0,
		rejected: 0,
		tentative: 0,
		pending: 0,
	};
	for (const a of roster) out[a.response]++;
	return out;
}

/** The acting viewer's own roster row, or `null` when they are not an attendee. */
export function viewerAttendee(roster: readonly EventAttendee[]): EventAttendee | null {
	return roster.find((a) => a.isViewer) ?? null;
}
// #endregion

// #region Majority & settlement (Rule 6 — PRODUCT_SPEC §The Proactive Calendar)
/**
 * Who is entitled to vote: every seat except the host's.
 *
 * The host authored the options, so letting them vote too would be casting a ballot in their own
 * election — and, more importantly, it would inflate the denominator a majority is measured against.
 * `optional` attendees DO count: they were invited, and a time they cannot make is a time that
 * excludes them. A guest does not: they have no way to reach a ballot, so counting them would turn an
 * abstention nobody can avoid into a vote against moving (`scheduling.fn_event_has_voters`).
 *
 * This is the one denominator (Decision #343, ruling C6 D5): the session workspace's `voters` count
 * (`projects.get_session_workspace`) and the vote sweep (`scheduling.fn_settle_votes`) count the same
 * seats, pinned by `coordination.contract.test.ts`.
 */
export function eligibleVoterCount(roster: readonly EventAttendee[]): number {
	let n = 0;
	for (const a of roster) if (isEligibleVoter(a)) n++;
	return n;
}

/**
 * May this seat vote? Every seat but the host's, optional seats included, and none without an account
 * behind it (a guest, or somebody whose account has gone). {@link eligibleVoterCount} counts these
 * seats and {@link votesOfVoters} keeps only their ballots.
 */
export function isEligibleVoter(attendee: EventAttendee): boolean {
	return attendee.role !== "host" && !attendee.isGuest;
}

/**
 * The ballot with only the votes that count: those cast from a seat on `roster` that may vote
 * ({@link isEligibleVoter}).
 *
 * A majority is measured against {@link eligibleVoterCount}, so a ballot from anybody outside that
 * electorate must not count towards one either: a seat the host has since withdrawn (it leaves the
 * roster while its vote row stays), a seat whose account has gone, a guest's, or the host's own.
 * Counted, any of them could carry a slot with no more than half of the people entitled to decide,
 * and push {@link votesCast} up to the electorate's size and close the vote early. The read applies
 * this before it settles anything, so the vote it shows is the vote it settles, and
 * `scheduling.fn_settle_votes` counts the same ballots in SQL.
 */
export function votesOfVoters(
	proposals: readonly RescheduleProposal[],
	roster: readonly EventAttendee[],
): RescheduleProposal[] {
	const voters = new Set<string>();
	for (const a of roster) if (isEligibleVoter(a)) voters.add(a.id);
	return proposals.map((p) =>
		p.votes.every((v) => voters.has(v.attendeeId))
			? p
			: { ...p, votes: p.votes.filter((v) => voters.has(v.attendeeId)) }
	);
}

/** The head count a round's mode goes by: the seats that can act on one, the host's included. */
export function electorateSize(roster: readonly EventAttendee[]): number {
	return roster.filter((a) => !a.isGuest).length;
}

/**
 * How many votes one slot needs to carry: strictly more than half of {@link eligibleVoterCount}.
 *
 * PRODUCT_SPEC.md §The Proactive Calendar: "In multi-attendee sessions (Group Sessions), a change in
 * time requires a **majority** consensus to be finalized." The denominator is everyone entitled to
 * vote, NOT everyone who happened to answer — measuring against votes cast would let two people move
 * a session of twelve simply by being the only two paying attention, which is the opposite of what
 * consensus means. Abstaining is therefore a vote against moving, and deliberately so: the default
 * outcome of an unanswered question is that nothing changes.
 */
export function voteQuorum(eligibleVoters: number): number {
	return Math.floor(Math.max(0, eligibleVoters) / 2) + 1;
}

/**
 * The slot that has actually carried, or `null` when none has.
 *
 * Reads the leader from {@link leadingProposal} and then tests it against the quorum, so there is one
 * ordering rule and one threshold rather than two. No tie-break can decide this: two slots cannot
 * both hold more than half of the same electorate, so {@link leadingProposal}'s earlier-slot-wins
 * tie-break only ever orders the DISPLAY, never the outcome.
 */
export function majorityProposal(
	proposals: readonly RescheduleProposal[],
	eligibleVoters: number,
): RescheduleProposal | null {
	const lead = leadingProposal(proposals);
	if (!lead) return null;
	return lead.votes.length >= voteQuorum(eligibleVoters) ? lead : null;
}

/** Total ballots cast across the whole ballot — one per attendee, so this is a head count. */
export function votesCast(proposals: readonly RescheduleProposal[]): number {
	let n = 0;
	for (const p of ballotProposals(proposals)) n += p.votes.length;
	return n;
}

/**
 * Has the question finished being asked? Either the deadline has arrived, or everybody entitled to
 * answer already has — a vote is immutable once cast ({@link RescheduleRefusalReason} `duplicate_vote`),
 * so once the last eligible voter has spoken the result cannot change and making a cohort wait out a
 * deadline whose outcome is already fixed is theatre.
 */
export function voteIsSettleable(
	nowMs: number,
	proposals: readonly RescheduleProposal[],
	eligibleVoters: number,
	eventStartMs: number,
	windows: RescheduleWindows = DEFAULT_RESCHEDULE_WINDOWS,
): boolean {
	if (!voteIsOpen(nowMs, proposals, eventStartMs, windows)) return true;
	return eligibleVoters > 0 && votesCast(proposals) >= eligibleVoters;
}

/**
 * Settle a negotiation that has finished being asked, returning the state it has come to rest in.
 *
 * **Total and idempotent** — a round that is not a live vote, or one that is a live vote still worth
 * asking, comes back untouched, and settling an already-settled round is a no-op. That is what lets
 * the read path apply it on every read and the write path apply it before every action without
 * either needing to know whether the other already had: the transition is a function of (clock,
 * ballot, electorate) rather than an event somebody must remember to fire. A deadline nobody reads
 * is recorded on a timer as well: the `scheduling-settle-votes` job runs `scheduling.fn_settle_votes`,
 * this rule's SQL twin, every 15 minutes, and whichever closes a round first, the other finds it
 * closed. `proposals` carry only the ballots that count ({@link votesOfVoters}).
 *
 * A vote that closes with a {@link majorityProposal} is `resolved` and names its winner; one that
 * closes without is `lapsed` and the original time stands.
 *
 * `eventStartMs` is the event's CURRENT start — the time being moved — because the deadline is capped
 * at that event's own lockout ({@link voteResolvesAt}). `windows` are the event's own
 * (`CalendarEvent.rescheduleWindows`): a money-bearing round settles at its money-window deadline.
 */
export function settleVote(
	nowMs: number,
	reschedule: EventReschedule,
	eligibleVoters: number,
	eventStartMs: number,
	windows: RescheduleWindows = DEFAULT_RESCHEDULE_WINDOWS,
): EventReschedule {
	if (reschedule.mode !== "vote" || reschedule.status !== "voting") return reschedule;
	if (!voteIsSettleable(nowMs, reschedule.proposals, eligibleVoters, eventStartMs, windows)) {
		return reschedule;
	}

	const winner = majorityProposal(reschedule.proposals, eligibleVoters);
	return winner
		? { ...reschedule, status: "resolved", resolvedProposalId: winner.id }
		: { ...reschedule, status: "lapsed", resolvedProposalId: null };
}
// #endregion

// #region Live status
/** Where an event sits relative to now. */
export const EventLiveState = z.enum(["upcoming", "running", "passed"]);
export type EventLiveState = z.infer<typeof EventLiveState>;

/** The resolved live status of one event. */
export interface EventLiveStatus {
	state: EventLiveState;
	/** Milliseconds until the start; `0` once it has started. */
	msUntilStart: number;
	/**
	 * Exact fractional hours until the start; `0` once it has started. Left unrounded on purpose —
	 * "in 11.9 hours" reads as 11 or 12 depending on the surface, and that is a presentation choice
	 * the render site makes, not one this function should bake in.
	 */
	hoursUntilStart: number;
	/** Milliseconds until the end; `0` once it has passed. */
	msUntilEnd: number;
}

/**
 * Is this event still to come, happening now, or over?
 *
 * Both boundaries are decided in favour of the later state: at exactly the start it is running (the
 * meeting is due, and telling someone it is "in 0 hours" is worse than telling them it has begun),
 * and at exactly the end it has passed.
 */
export function eventLiveStatus(
	nowMs: number,
	startMs: number,
	endMs: number,
): EventLiveStatus {
	const untilStart = Math.max(0, startMs - nowMs);
	const untilEnd = Math.max(0, endMs - nowMs);
	const state: EventLiveState = nowMs < startMs ? "upcoming" : nowMs < endMs ? "running" : "passed";
	return {
		state,
		msUntilStart: untilStart,
		hoursUntilStart: untilStart / HOUR_MS,
		msUntilEnd: untilEnd,
	};
}

/**
 * Whether an entry starts before `nowMs`.
 *
 * A new entry may be created in the past — a meeting logged after it happened — so no create path
 * refuses one; the composer warns instead (Decision #403). Editing and deleting are not gated by time.
 *
 * An all-day entry is judged by its END, because it starts at the zone's midnight: an all-day entry
 * for today is current all day long, and one that has already ended is in the past.
 */
export function startsInPast(
	nowMs: number,
	range: { start: number; end: number; allDay?: boolean },
): boolean {
	return range.allDay ? range.end <= nowMs : range.start < nowMs;
}
// #endregion
