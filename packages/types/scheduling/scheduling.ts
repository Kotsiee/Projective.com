import { z } from "zod";
import { AssetItemSchema } from "../files/assets.ts";
import { CallMove, CallSide, CallStatus, PublicCallOfferSchema } from "./calls.ts";
import { EventMeetingSchema, MeetingProvider } from "./meeting.ts";
import {
	EventAttendeeSchema,
	EventHistoryEntrySchema,
	EventPricingSchema,
	EventRescheduleSchema,
	RescheduleAction,
	RescheduleWindowsSchema,
	RsvpResponse,
	SchedulingPartySchema,
} from "./coordination.ts";
import { CalendarPrefsSchema, EntryRemindersSchema } from "./reminders.ts";
import { IsoDate } from "./civil.ts";
import { AccentValue, AvailabilityBehavior, RRuleText, uuid } from "./rows.ts";
import { RoutineSchema } from "./routines.ts";
import { AccentChoiceSchema } from "./swatches.ts";

/**
 * scheduling — the Zod SSOT for the Calendar & Schedule domain shared across every surface: the
 * project / channel calendar (task deadlines · review milestones · stage syncs), a `@handle`'s
 * availability (weekly working hours · timezone · blackout dates), and a session-based service's
 * schedule (recurring session slots · attendee counts). One vocabulary, rendered by the ONE
 * `@projective/ui/calendar` engine — the projection field names match that engine's presentational
 * contract exactly, so a page payload flows straight into it.
 *
 * This is a READ projection, not a table row (like `projects/detail`, `projects/messages`): it flattens
 * the parts of the `scheduling.events` / `scheduling.availability_rules` / `scheduling.blackout_dates`
 * tables a calendar view needs. Those tables EXIST — see {@link ./rows.ts} for their row shapes and the
 * consolidated `supabase/migrations/00000022_tables_scheduling.sql` for the DDL — so the live path fills
 * in behind each surface's existing backend gate with zero shape churn.
 *
 * The COORDINATION fields below (`roster` · `meeting` · `pricing` · `reschedule` · `history`) are
 * read from their own tables (`event_attendees`, `event_reschedules`, `reschedule_proposals`,
 * `proposal_votes`, `event_history`) by `live-calendar.ts`, and written only through the service.
 *
 * Only enum/array/string/number/boolean primitives are used, so the schema is stable across Zod majors.
 *
 * Times are epoch **milliseconds (UTC)**; the display timezone is a separate, explicit field so SSR and
 * the hydrated island resolve identical positions.
 */

// #region Event vocabulary
/** The kind of a calendar entry — drives the default accent + glyph in the engine. */
export const CalendarEventKind = z.enum([
	"deadline",
	"milestone",
	"sync",
	"session",
	"booking",
	"availability",
	"busy",
	"holiday",
	"general",
]);
export type CalendarEventKind = z.infer<typeof CalendarEventKind>;

/** The privacy-safe status label an external / availability block is allowed to expose (§Part 1.4). */
export const CalendarEventStatus = z.enum([
	"confirmed",
	"tentative",
	"busy",
	"available",
	"cancelled",
]);
export type CalendarEventStatus = z.infer<typeof CalendarEventStatus>;

/** A single positioned calendar entry. Times are epoch ms (UTC). */
export const CalendarEventSchema = z.object({
	id: z.string().min(1).max(120),
	title: z.string().max(200),
	kind: CalendarEventKind,
	status: CalendarEventStatus.optional(),
	/** Epoch ms (UTC) of the start. */
	start: z.number().int(),
	/**
	 * Epoch ms (UTC) of the end. `>= start`.
	 *
	 * **`end === start` is a POINT IN TIME — a deadline — and is deliberate data, not a degenerate
	 * row.** A due date has no duration to encode: it is the instant the work is owed, and giving it a
	 * synthetic half-hour states something nobody agreed to, then draws a box whose height a reader is
	 * entitled to read as a span. The engine's own contract
	 * (`packages/ui/calendar/core/types.ts` `CalendarEvent.end`) has always said so — it admits an
	 * instant to layout and draws it as a pin rather than a box — and this schema said the opposite
	 * (`> start` for timed events), which is why every deadline fixture on the platform was minted with
	 * an invented 30- or 45-minute slot and the pin path had no data to exercise it. The engine wins:
	 * it is the thing that has to draw the mark, and the alternative reading forces the lie upstream.
	 *
	 * The bound is a DOC contract rather than a `.refine`, matching the rest of this file — every
	 * schema here stays primitive-only so it survives a Zod major — and nothing enforced `> start` at
	 * runtime before, so relaxing it removes no check. A reader that treats an instant as a span
	 * therefore has to say what it does about zero: {@link CalendarEvent} carries the fact, and the
	 * SURFACE decides the mark.
	 *
	 * The database agrees: `ck_event_span` on `scheduling.events` is `ends_at >= starts_at`, so a
	 * deadline persists as the instant it is.
	 */
	end: z.number().int(),
	allDay: z.boolean().optional(),
	/** `false` when its host keeps it off connected calendars. Absent, it goes out as usual. */
	externalSync: z.boolean().optional(),
	/** Only the privacy-safe status label renders — the real title is withheld (§Part 1.4). */
	masked: z.boolean().optional(),
	/**
	 * A CSS custom-property NAME (e.g. "--primary", or a swatch, "--swatch-teal") accenting the block,
	 * or a colour its host picked as lower-case `#rrggbb` (Decision #701); defaults per kind.
	 */
	accent: AccentValue.optional(),
	location: z.string().max(160).optional(),
	meta: z.string().max(160).optional(),
	/** Live attendee count — rendered on public group sessions only. */
	attendees: z.number().int().min(0).optional(),
	capacity: z.number().int().min(0).optional(),
	/**
	 * Every calendar this occurrence appears on, as provider slugs (`google` · `outlook` · `apple` ·
	 * `samsung` · `notion` · `ics`, and `projective` for the platform's own copy).
	 *
	 * An ARRAY rather than the single `source` it replaces, because one occurrence genuinely is on
	 * several calendars at once — an interview that came in from Google and was then mirrored into the
	 * engagement is one meeting, not two — and the grid stacks a mark per source to say so. A single
	 * field could only ever name one of them, which meant the other syncs were invisible and a reader
	 * had no way to tell a platform-only entry from one that will also fire a reminder on their phone.
	 */
	sources: z.array(z.string().max(40)).max(8).optional(),
	href: z.string().max(400).optional(),
	/**
	 * The engagement (its `prj-` slug) this entry belongs to, stamped on an AGGREGATE page — an
	 * `entity` calendar draws several projects on one grid, so the surface reads here which project a
	 * write targets and where the entry links. Absent on a single-project page, whose page envelope
	 * already names it.
	 */
	projectId: z.string().max(120).optional(),
	/**
	 * The series rule, set on a series MASTER only (it is itself the first occurrence). RFC 5545 form
	 * without the `RRULE:` prefix; shape-checked here as in the database, `expandIcsSeries`
	 * (`ics-recurrence.ts`, over `rrule.ts`) owns the meaning, `COUNT` included.
	 * Party-only: neither recurrence field is in privacy.ts `PUBLIC_EVENT_FIELDS`.
	 */
	recurrenceRule: RRuleText.optional(),
	/** The master a later occurrence of a series belongs to. Never set alongside {@link recurrenceRule}. */
	recurrenceParentId: z.string().max(120).optional(),
	/**
	 * On a later occurrence, the rule of the series it belongs to, read from its master (Decision #712),
	 * so its editor can show and change how the series repeats however much of it is loaded. Party-only,
	 * like the two fields above.
	 */
	seriesRule: RRuleText.optional(),
	/**
	 * The routine this entry is organised under (`./routines.ts`). Party-only, like the fields above:
	 * a routine says what a person does with their time, so it is not in `PUBLIC_EVENT_FIELDS`.
	 */
	routineId: z.string().max(120).optional(),
	/** Whether it holds its time against bookings. Absent is `disruptive`. Party-only. */
	availabilityBehavior: AvailabilityBehavior.optional(),
	/**
	 * This is the reader's own entry from a connected calendar, named from what only they can read
	 * (Decision #387). Server-set, on their own calendar and nowhere else. It stays read-only here.
	 */
	connected: z.literal(true).optional(),

	// #region Discovery-call projection (additive, all optional)
	/**
	 * A discovery call is projected as a `booking`, deliberately NOT a tenth `CalendarEventKind` —
	 * a new kind would break the shipped engine's exhaustive `Record<CalendarEventKind, …>` label
	 * and accent maps, turning a data change into a design-system change (root CLAUDE.md §3). These
	 * optional fields carry the call-specific detail instead. See `./calls.ts`.
	 */
	callId: z.string().max(120).optional(),
	/** Where the call stands. Its own lifecycle, never an event status. */
	callStatus: CallStatus.optional(),
	/** Which side of the call the viewer is on. */
	callSide: CallSide.optional(),
	/** The moves the viewer may make now ({@link callMovesFor}); the doors still judge each one. */
	callMoves: z.array(CallMove).optional(),
	/** True on a synthetic block a visitor may CLICK to request a call (a free slot in working hours). */
	bookable: z.boolean().optional(),
	/** `courtesy` (free) or `paid` — drives whether the booking flow asks for payment. */
	callType: z.enum(["courtesy", "paid"]).optional(),
	/** The conferencing provider that minted (or will mint) the room. */
	conferenceProvider: z.string().max(40).optional(),
	/** The generated meeting room. Present only to the call's own parties. */
	meetingUrl: z.string().max(600).optional(),
	/**
	 * Price of a paid call, in integer minor units + its ISO-4217 currency — the raw
	 * `scheduling.discovery_calls.fee_amount_minor` / `fee_currency` columns, carried verbatim.
	 *
	 * ⚠️ A payload sets these OR {@link pricing}, never both. `pricing` is the RENDERED projection (a
	 * server-formatted, display-currency {@link MoneyViewSchema}); these are the stored origin. Two
	 * money figures on one object is how a rendered total comes to disagree with the ledger it was
	 * drawn from, so a surface reads `pricing` when it is present and never adds the two.
	 */
	feeAmountMinor: z.number().int().min(0).optional(),
	feeCurrency: z.string().min(3).max(8).optional(),
	// #endregion

	// #region Coordination projection (additive, all optional — see ./coordination.ts)
	/**
	 * Who is coming, and what each of them said. Distinct from the {@link attendees} COUNT above,
	 * which survives on a privacy-masked block where the roster does not: a public schedule may say
	 * "8 going" without naming eight people. A surface that has no roster has not been given one.
	 */
	roster: z.array(EventAttendeeSchema).max(200).optional(),
	/** The event's host/organiser — the party a reschedule is negotiated with. */
	organiser: SchedulingPartySchema.optional(),
	/**
	 * Whether the acting viewer hosts this event. Server-derived, because the host-only affordances
	 * (approving a client's proposed slot, opening a vote) must not be decided from a handle
	 * comparison the client could get wrong on a team-owned engagement.
	 */
	viewerIsHost: z.boolean().optional(),
	/**
	 * The entry is on the calendar of a team or business the acting viewer is an active member of — the
	 * entity's own, private entry (Decision #725), not one of its projects'. Server-derived, like
	 * {@link viewerIsHost}: every member is a party to it (`isEventParty`), while only a `manage_calendar`
	 * holder is seated as its host and may change it. Absent everywhere else.
	 */
	viewerIsMember: z.literal(true).optional(),
	/** Where it happens online, and how to get in. Never present on a masked block. */
	meeting: EventMeetingSchema.optional(),
	/** What the occurrence is worth — paid group sessions, recurring classes, paid calls. */
	pricing: EventPricingSchema.optional(),
	/** The open (or most recent) attempt to move it. */
	reschedule: EventRescheduleSchema.optional(),
	/**
	 * The two windows this event's reschedule is judged by, server-stamped from `windowsFor`: the money
	 * window on a sitting or a paid call, 12 hours on anything else (Decision #343, ruling C2 (b)). The
	 * planner and the Event Modal pass it to every rule in `./coordination.ts`. Absent reads as the
	 * 12-hour default. Party-only (not in privacy.ts `PUBLIC_EVENT_FIELDS`).
	 */
	rescheduleWindows: RescheduleWindowsSchema.optional(),
	/** The append-only audit log: edits, proposals, votes, responses, attachments. */
	history: z.array(EventHistoryEntrySchema).max(100).optional(),
	/**
	 * The agenda pack — briefs, slides, recordings hung on the occurrence.
	 *
	 * Deliberately the files domain's own {@link AssetItemSchema} rather than a scheduling-local file
	 * shape: an event attachment IS an asset, it is drawn by the same `FileCard`/`FileTable` the `/files`
	 * hub and the ticket modal mount, and a second file projection is how two surfaces come to disagree
	 * about the same object (the widening recorded in root CLAUDE.md §8 Decision #67). `AssetItem` keeps
	 * its channel/message provenance NULLABLE, which is exactly right here — an event is not a channel
	 * and nothing was posted in a message.
	 */
	attachments: z.array(AssetItemSchema).max(50).optional(),
	/**
	 * The rich-text agenda / description. The event's own body, distinct from the ≤160-char
	 * {@link meta} strapline the grid block renders — a block on a week grid has room for a phrase, and
	 * a modal has room for the brief.
	 */
	description: z.string().max(8000).optional(),
	/**
	 * The READER's own alerts for this entry (`scheduling.event_reminders`), set on `/calendar` for
	 * someone who holds it. A list overrides their default and `[]` is none; `null` follows the
	 * default; absent, this entry takes none from here, so no control is drawn. Never another
	 * person's, and not in privacy.ts `PUBLIC_EVENT_FIELDS`.
	 */
	reminders: EntryRemindersSchema.nullable().optional(),
	/**
	 * The READER's own answer, when they hold a seat and it is not the host's. A surface reads this
	 * rather than searching {@link roster} for the seat. See `./invitations.ts`. Absent for anyone who
	 * is not a party, like the roster it is drawn from: it is not in `PUBLIC_EVENT_FIELDS`.
	 */
	userAttendeeStatus: RsvpResponse.optional(),
	/**
	 * How much of the READER's held time this entry collides with (`withClashCounts`). Absent is none.
	 * Set on `/calendar` only, where the page is the reader's own: on any other calendar a clash would
	 * be somebody else's. Stamped again on every agenda change, so it never trails a write.
	 */
	clashCount: z.number().int().min(0).optional(),
	/**
	 * This host may invite by email address, because mail can really leave this environment. Absent
	 * otherwise, so nothing offers an email that cannot go out (root CLAUDE.md §3.11).
	 */
	canEmailGuests: z.boolean().optional(),
	// #endregion
});
export type CalendarEvent = z.infer<typeof CalendarEventSchema>;
// #endregion

// #region Availability (weekly recurring working hours + blackout dates)
/** One weekly-recurring working-hours window, expressed in the schedule's own timezone. */
export const AvailabilityRuleSchema = z.object({
	/** 0 = Sunday … 6 = Saturday. */
	weekday: z.number().int().min(0).max(6),
	/** Minutes from local midnight the window opens. */
	startMinute: z.number().int().min(0).max(1440),
	/** Minutes from local midnight the window closes (> startMinute). */
	endMinute: z.number().int().min(0).max(1440),
	label: z.string().max(80).optional(),
	/**
	 * What the band MEANS (`scheduling.availability_kind`): always working hours, inside which a
	 * discovery call is booked — availability is one layer (Decision #408). Optional, so every
	 * pre-existing payload stays valid.
	 */
	kind: z.literal("working_hours").optional(),
	/**
	 * The colour of the availability rule the band mirrors (`availability_rules.color_token`, a stored
	 * swatch name such as `--swatch-blue`, or a picked `#rrggbb`, Decision #701). The owner's own
	 * `/calendar` draws the band as a `--tint` wash of it with a solid leading bar; absent, the band
	 * takes `--primary`.
	 */
	accent: AccentChoiceSchema.optional(),
});
export type AvailabilityRule = z.infer<typeof AvailabilityRuleSchema>;

/** A holiday / blackout / time-off span the schedule is unavailable. */
export const BlackoutDateSchema = z.object({
	start: z.number().int(),
	end: z.number().int(),
	label: z.string().max(120),
});
export type BlackoutDate = z.infer<typeof BlackoutDateSchema>;

/** The full availability overlay a schedule surface renders behind its events. */
export const CalendarAvailabilitySchema = z.object({
	/** IANA timezone id the rules are expressed in (e.g. "Europe/London"). */
	timezone: z.string().max(60).optional(),
	rules: z.array(AvailabilityRuleSchema),
	blackouts: z.array(BlackoutDateSchema),
});
export type CalendarAvailability = z.infer<typeof CalendarAvailabilitySchema>;
// #endregion

// #region Page envelopes + params
/**
 * Which surface produced a page (drives the default view + which panels render).
 *
 * `personal` is the viewer's OWN agenda at `/calendar` — every engagement they are on, their working
 * hours, and whatever their connected external calendars contribute — as opposed to the three
 * surfaces that are a view onto somebody or something else.
 *
 * `entity` is a team's or business's console Calendar (`/teams/:h/calendar`, `/businesses/:h/calendar`,
 * Decision #308): the union of the calendars of the entity's projects, each read as the viewer. It is a
 * READ scope only — an event on it is answered or rescheduled through its own project's scope (the
 * event's {@link CalendarEventSchema} `projectId`), so a write is re-resolved exactly as on the project
 * calendar and an `entity` write target is refused as an unknown one.
 */
export const CalendarScope = z.enum([
	"project",
	"channel",
	"availability",
	"schedule",
	"personal",
	"entity",
]);
export type CalendarScope = z.infer<typeof CalendarScope>;

/**
 * The instant a page was resolved against, in epoch ms — stamped by the SERVER on every page it builds.
 *
 * It is the week a calendar opens on and the clock its "Upcoming in 3 hours" / "Passed" labels and the
 * reschedule lockout are measured by. It travels on the payload rather than being read from the
 * client's clock because three things have to agree on one "now": the SSR paint, the hydrated island,
 * and every state the server derived (an open ballot, a slot inside the notice window). A client
 * clock disagrees with the first by however long the page took to arrive, and a page derived against
 * a pinned reference clock by months.
 */
export const PageInstantSchema = z.number().int().nonnegative();

/**
 * The span a calendar page's events were read over, epoch ms, `[from, to)` — sized by the server and
 * centred on the day the reader asked for (`around`), else on its `now`.
 *
 * Outside it the calendar has not been READ, which is not the same as free: the grid says "Not
 * loaded" there and the island reads the next span. Absent on a page that is not windowed (a
 * fixture), which then holds everything it has.
 */
export const CalendarWindowSchema = z.object({
	from: PageInstantSchema,
	to: PageInstantSchema,
}).refine((w) => w.to > w.from, "A window ends after it starts.");
export type CalendarWindow = z.infer<typeof CalendarWindowSchema>;

/** The civil day a calendar read is centred on (`?around=`), in the reader's own calendar. */
export const CalendarAroundSchema = z.object({
	around: IsoDate.optional(),
});
export type CalendarAround = z.infer<typeof CalendarAroundSchema>;

/**
 * The project / channel calendar page (`/projects/[id]/calendar`, `/projects/[id]/[channel]/calendar`):
 * task deadlines, review milestones, and scheduled stage syncs derived from the engagement.
 *
 * Also the `entity` page — a team's or business's console Calendar, the union of its projects' pages
 * (Decision #308). There `projectId` names the ENTITY the union was read for (its handle), `channelId`
 * is `null`, every event carries its own `projectId`, and `canCreate` is `false`: an entry is created
 * on its project's calendar, never on an aggregate with no single project to own it.
 */
export const CalendarPageSchema = z.object({
	scope: CalendarScope,
	/** The engagement's slug — or, on an `entity` page, the entity's handle. */
	projectId: z.string().min(1).max(120),
	channelId: z.string().max(120).nullable(),
	title: z.string().max(160),
	/** IANA display timezone. */
	timezone: z.string().max(60),
	/** Whether the viewer is the client — gates create-milestone / schedule-sync affordances. */
	viewerIsClient: z.boolean(),
	/** Whether the viewer may create entries by clicking / dragging the grid. */
	canCreate: z.boolean(),
	events: z.array(CalendarEventSchema),
	/** The span {@link events} were read over. See {@link CalendarWindowSchema}. */
	window: CalendarWindowSchema.optional(),
	/** The instant this page was resolved against. See {@link PageInstantSchema}. */
	now: PageInstantSchema,
});
export type CalendarPage = z.infer<typeof CalendarPageSchema>;

/**
 * The availability / session-schedule page (`/[handle]/availability`, `/view/[entity]/schedule`):
 * weekly working hours + timezone + blackout dates + recurring session slots, plus whether the viewer
 * may book.
 */
export const SchedulePageSchema = z.object({
	scope: CalendarScope,
	title: z.string().max(160),
	subtitle: z.string().max(200).nullable(),
	timezone: z.string().max(60),
	/** The schedule owner's `@handle` (for booking attribution), or null. */
	ownerHandle: z.string().max(64).nullable(),
	/** Whether the viewer may open the booking flow from a slot. */
	viewerCanBook: z.boolean(),
	availability: CalendarAvailabilitySchema,
	events: z.array(CalendarEventSchema),
	/**
	 * What this owner offers by way of discovery calls — the public slice of
	 * `scheduling.call_settings` (never the caps, cooldowns, or buffers). Absent when the owner
	 * takes no calls, which is also the default for every pre-existing payload.
	 */
	callOffer: PublicCallOfferSchema.optional(),
	/**
	 * The reader's own calendar preferences, on the `personal` page only: on the page rather than read
	 * by each region, so the lane, the panel and the grid agree from the first byte.
	 */
	prefs: CalendarPrefsSchema.optional(),
	/** The reader's live routines, on the `personal` page only, and for the same reason. */
	routines: z.array(RoutineSchema).optional(),
	/** The span {@link events} and the blackouts were read over. See {@link CalendarWindowSchema}. */
	window: CalendarWindowSchema.optional(),
	/** The instant this page was resolved against. See {@link PageInstantSchema}. */
	now: PageInstantSchema,
});
export type SchedulePage = z.infer<typeof SchedulePageSchema>;

/** Params for the project / channel calendar read. */
export const CalendarParamsSchema = CalendarAroundSchema.extend({
	projectId: z.string().min(1).max(120),
	channelId: z.string().min(1).max(120).nullable().optional(),
});
export type CalendarParams = z.infer<typeof CalendarParamsSchema>;

/** Params for the acting account's own agenda (`/calendar`): only the day to read around. */
export const PersonalCalendarParamsSchema = CalendarAroundSchema;
export type PersonalCalendarParams = z.infer<typeof PersonalCalendarParamsSchema>;

/** Params for a `@handle`'s availability read. */
export const AvailabilityParamsSchema = CalendarAroundSchema.extend({
	handle: z.string().min(1).max(64),
});
export type AvailabilityParams = z.infer<typeof AvailabilityParamsSchema>;

/** Params for a session-based entity's schedule read. */
export const ScheduleParamsSchema = z.object({
	entityId: z.string().min(1).max(120),
});
export type ScheduleParams = z.infer<typeof ScheduleParamsSchema>;
// #endregion

// #region Write payloads (RSVP + the reschedule negotiation)
/**
 * Which surface, and which event on it, a write targets.
 *
 * A mutation carries its scope and the server re-resolves the event through the very same reader
 * the page was drawn from, as the signed-in caller. That is deliberate: the alternative — trusting a
 * bare id — would let a caller address an event the reader would never have shown them, and every
 * rule below is evaluated against the event's own start time. Only a persisted `scheduling.events`
 * row (a uuid) can be answered or rescheduled; a derived entry — a stage due date (`due-…`), a
 * ticket deadline (`ticket-…`), a call (`call-…`) — has no roster to answer on.
 */
export const SchedulingTargetSchema = z.object({
	scope: CalendarScope,
	/** Required for `project` / `channel`. */
	projectId: z.string().max(120).optional(),
	channelId: z.string().max(120).nullable().optional(),
	/** Required for `availability`. */
	handle: z.string().max(64).optional(),
	/** Required for `schedule`. */
	entityId: z.string().max(120).optional(),
	eventId: z.string().min(1).max(120),
});
export type SchedulingTarget = z.infer<typeof SchedulingTargetSchema>;

/**
 * The latest instant a proposed slot may name: the last millisecond of 9999-12-31 UTC. Past it a
 * four-digit year no longer holds, `Date#toISOString` switches to the expanded `+yyyyyy` form, and a
 * slot that far out is never a real meeting.
 */
export const SLOT_EPOCH_MAX_MS = 253_402_300_799_999;

/** Set the viewer's own RSVP. A viewer may only ever answer for themselves. */
export const RsvpInputSchema = SchedulingTargetSchema.extend({
	response: RsvpResponse,
	note: z.string().max(280).optional(),
});
export type RsvpInput = z.infer<typeof RsvpInputSchema>;

/**
 * One move on a reschedule negotiation. Which fields are required follows from `action`:
 * `propose` needs `start`/`end`; `approve` / `vote` / `confirm` need `proposalId`; `open` and
 * `withdraw` need neither. Left as optionals rather than a discriminated union so the shape stays on
 * the primitive-only footing the sibling scheduling schemas hold to — the fat service returns a
 * `RescheduleRefusalReason` for a payload that does not carry what its action needs.
 */
export const RescheduleInputSchema = SchedulingTargetSchema.extend({
	action: RescheduleAction,
	/**
	 * Epoch ms (UTC) of a proposed alternative slot, bounded to the instants a date can hold
	 * ({@link SLOT_EPOCH_MAX_MS}). Unbounded, a slot in year 300,000 passed every rule — it is
	 * comfortably outside the lockout — and then threw inside the writer, after the round it was
	 * opening had already been inserted.
	 */
	start: z.number().int().min(0).max(SLOT_EPOCH_MAX_MS).optional(),
	end: z.number().int().min(0).max(SLOT_EPOCH_MAX_MS).optional(),
	proposalId: z.string().max(80).optional(),
	note: z.string().max(280).optional(),
});
export type RescheduleInput = z.infer<typeof RescheduleInputSchema>;
// #endregion

// #region Write payloads (a host's own entries, Decision #328 (a))
/** The most entries one create carries — a daily series laid across a Month view's six weeks. */
export const ENTRY_BATCH_MAX = 42;

/**
 * The fields a host writes on one of their own `/calendar` entries, on the composer's epoch-ms
 * footing. Only what the row stores: the room has its own door (`scheduling.get_event_rooms`).
 * `end >= start` is the service's check, as everywhere in this file, so the schema stays
 * primitive-only; so is sanitising the agenda, which is HTML another person will read.
 */
export const EntryFieldsSchema = z.object({
	title: z.string().trim().max(200),
	kind: CalendarEventKind,
	start: z.number().int().min(0).max(SLOT_EPOCH_MAX_MS),
	end: z.number().int().min(0).max(SLOT_EPOCH_MAX_MS),
	allDay: z.boolean().optional(),
	location: z.string().max(160).optional(),
	/** The agenda — the editor's rich-text HTML; absent or empty clears it. */
	description: z.string().max(8000).optional(),
	/** `false` keeps the entry off connected calendars (Decision #383, R3); absent leaves it as it is. */
	externalSync: z.boolean().optional(),
	/** Whether it holds its time. Absent, a new entry does and an edit leaves it as it is. */
	availabilityBehavior: AvailabilityBehavior.optional(),
	/** The routine it belongs to; `null` takes it out, and absent leaves it as it is. */
	routineId: uuid.nullable().optional(),
	/**
	 * The swatch the host draws it in (`./swatches.ts`, Decision #408), or a colour of their own as
	 * `#rrggbb` (lower-cased; Decision #701), stored as `events.accent`; `null` returns it to its
	 * kind's colour, and absent leaves it as it is.
	 */
	accent: AccentChoiceSchema.nullable().optional(),
	/**
	 * The rule of the series a batch lays down, on its FIRST entry, which becomes the master and the
	 * rest its occurrences. An edit reads it only under {@link UpdateEntryInputSchema}'s `scope`
	 * (Decision #712).
	 */
	recurrenceRule: RRuleText.optional(),
});
export type EntryFields = z.infer<typeof EntryFieldsSchema>;

/**
 * An entry's room as its host set it (Decision #383 (f)): a provider to mint on, or a link they
 * pasted, never the room's own `/meet` address. `null` is no room; left out, the room stays as it is.
 */
export const EntryRoomSchema = z.object({
	provider: MeetingProvider,
	link: z.string().regex(/^https:\/\/\S+$/).max(600).nullable(),
	passcode: z.string().trim().max(120).nullable(),
});
export type EntryRoom = z.infer<typeof EntryRoomSchema>;

/** The kinds of entity whose calendar holds entries of its own (Decision #725). */
export const EntryOwnerKind = z.enum(["team", "business"]);
export type EntryOwnerKind = z.infer<typeof EntryOwnerKind>;

/**
 * A team or business whose OWN calendar a create writes to (Decision #725), by its `@handle`, never its
 * id. The server resolves it as the caller and RLS admits the write only for a `manage_calendar` holder
 * (`scheduling.fn_owner_manages`).
 */
export const EntryOwnerSchema = z.object({
	kind: EntryOwnerKind,
	handle: z.string().trim().min(1).max(40),
});
export type EntryOwner = z.infer<typeof EntryOwnerSchema>;

/**
 * Create entries on the caller's own calendar — a daily series is written together or not at all — or,
 * with {@link EntryOwnerSchema `owner`}, on a team's or business's own calendar.
 */
export const CreateEntriesInputSchema = z.object({
	entries: z.array(EntryFieldsSchema).min(1).max(ENTRY_BATCH_MAX),
	/** The team or business whose calendar the batch goes on; absent, the caller's own. */
	owner: EntryOwnerSchema.optional(),
	/** One room setting: a batch is one entry, or one series. */
	room: EntryRoomSchema.nullable().optional(),
	/** The creator's own alerts for the batch. Left out, they follow their default. */
	reminders: EntryRemindersSchema.nullable().optional(),
});
export type CreateEntriesInput = z.infer<typeof CreateEntriesInputSchema>;

/**
 * How far an edit reaches (Decision #712). `series`: the whole series the entry is in, every occurrence
 * alike, its rule included: a rule on a standalone entry is its first cadence, and `null` stops the
 * series with the edited occurrence kept alone. `occurrence`: the entry leaves its series to stand
 * alone with the edit, and the series keeps a gap on its date. On a standalone entry with no rule,
 * either is a plain edit.
 */
export const EntryEditScope = z.enum(["series", "occurrence"]);
export type EntryEditScope = z.infer<typeof EntryEditScope>;

/** Edit one of the caller's own entries, past or not. */
export const UpdateEntryInputSchema = EntryFieldsSchema.extend({
	eventId: z.string().min(1).max(120),
	room: EntryRoomSchema.nullable().optional(),
	/**
	 * Under {@link scope}: the rule from now on. Absent keeps the series' own (moved with any shift of
	 * day), and `null` stops it. Without a scope an edit reaches one row and reads no rule.
	 */
	recurrenceRule: RRuleText.nullable().optional(),
	/** How far the edit reaches. Absent, it reaches this one row and leaves its series as it is. */
	scope: EntryEditScope.optional(),
	/**
	 * Under {@link scope}: the caller's own alerts for every row the edit reaches. `null` follows their
	 * default; absent, the edited entry's own are copied to the rest, so the series stays alike.
	 */
	reminders: EntryRemindersSchema.nullable().optional(),
});
export type UpdateEntryInput = z.infer<typeof UpdateEntryInputSchema>;

/** Take one of the caller's own entries off the calendar. Soft: the row is archived, never deleted. */
export const RemoveEntryInputSchema = z.object({ eventId: z.string().min(1).max(120) });
export type RemoveEntryInput = z.infer<typeof RemoveEntryInputSchema>;

/**
 * Set the caller's OWN alerts for one entry they hold. Any seat, not only the host's: an alert is the
 * person's, so this is the one write here an attendee may make. `null` returns them to their default.
 */
export const SetEntryRemindersInputSchema = z.object({
	eventId: z.string().min(1).max(120),
	reminders: EntryRemindersSchema.nullable(),
});
export type SetEntryRemindersInput = z.infer<typeof SetEntryRemindersInputSchema>;
// #endregion

// #region Shared helpers
/**
 * The external CALENDAR-SYNC vocabulary — the `capabilities @> {calendar}` rows of
 * `integrations.providers`, and the values {@link CalendarEvent.sources} carries.
 *
 * This is a VOCABULARY, not a gate. The provider catalogue is data (`integrations.providers`), so a
 * connector nobody has heard of arrives as an ordinary row and its slug travels on `sources`
 * unchanged; this list names the ones the product draws a brand mark for. Two synthetic members sit
 * alongside the real vendors because an occurrence's provenance is a closed question only if every
 * answer is expressible: `projective` is the platform's own copy, and `ics` is a one-off file import
 * that has no live connection behind it at all.
 *
 * ⚠️ Calendar sync and CONFERENCING are two separate axes and must not be collapsed into one set —
 * the room-minting axis lives in `./meeting.ts` and has a file of its own for exactly that reason.
 * Google appears on both because it is genuinely capable of both, not because the axes are the same.
 */
export const INTEGRATION_SOURCES = [
	"projective",
	"google",
	"outlook",
	"apple",
	"samsung",
	"notion",
	"calendly",
	"ics",
] as const;
export type IntegrationSource = (typeof INTEGRATION_SOURCES)[number];

/** Human labels for the integration sources. */
export const INTEGRATION_LABEL: Record<IntegrationSource, string> = {
	projective: "Projective",
	google: "Google",
	outlook: "Outlook",
	apple: "Apple",
	samsung: "Samsung",
	notion: "Notion",
	calendly: "Calendly",
	ics: "Imported file",
};

/** Whether a slug is one the product carries a brand mark for. */
export function isIntegrationSource(slug: string): slug is IntegrationSource {
	return (INTEGRATION_SOURCES as readonly string[]).includes(slug);
}

/** The label for any source slug — the catalogue's own for a known one, the slug itself otherwise. */
export function integrationLabel(slug: string): string {
	return isIntegrationSource(slug) ? INTEGRATION_LABEL[slug] : slug;
}
// #endregion
