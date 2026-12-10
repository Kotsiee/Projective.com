/**
 * @projective/types/scheduling — the Calendar & Schedule domain barrel. One vocabulary shared by the
 * project/channel calendar, the `@handle` availability page, and session-based service schedules,
 * rendered by the `@projective/ui/calendar` engine.
 *
 * Six layers, deliberately separate:
 * - {@link ./scheduling.ts} — the READ PROJECTIONS a calendar surface renders (epoch-ms positions,
 *   flattened for the engine's presentational contract) plus the write payloads it posts back.
 * - {@link ./coordination.ts} — an event's participants, RSVPs, money, reschedule negotiation,
 *   voting and audit log, and the pure business rules governing all of it.
 * - {@link ./privacy.ts} — what a given VIEWER may receive of that, applied at the service boundary
 *   on every read. Separate from the rules above on purpose: those answer "may this happen", this
 *   answers "may this person see it".
 * - {@link ./meeting.ts} — the CONFERENCING axis (which tool mints the room), kept physically apart
 *   from the calendar-sync chip vocabulary per root CLAUDE.md §8 Decision #56.
 *   {@link ./meeting-links.ts} is the allow-list a pasted room link must pass (Decision #700).
 * - {@link ./reminders.ts} — the reader's two classes of entry (Event · Reminder, derived from a
 *   row's shape), the alerts they set on them, and their calendar preferences.
 * - {@link ./routines.ts} — a person's named groups of recurring entries and the words for whether
 *   an entry holds its time against bookings.
 * - {@link ./invitations.ts} — being asked to an entry, and what an entry would collide with.
 * - {@link ./rows.ts} — the `scheduling` schema ROW shapes (ISO timestamps, uuid keys), mirroring
 *   the consolidated `supabase/migrations/00000022_tables_scheduling.sql`.
 * - {@link ./calls.ts} — discovery & courtesy calls: settings, the booking record, the Digital
 *   Handshake attendance log, and the lifecycle, mirroring the same consolidated DDL plus
 *   `00001510` (functions) / `00001860` (triggers) / `00002015` (policies).
 * - {@link ./booking.ts} — the BOOKABLE SLOT GRID behind a session listing's Book modal and the
 *   discovery-call handshake: the read side of `availability_rules` + `fn_slot_is_free`, flattened
 *   for a picker rather than for a calendar grid, with every instant absolute and both zone names
 *   carried so the client formats in the viewer's zone without re-interpreting a wall clock.
 * - {@link ./ics.ts} — the iCalendar (RFC 5545) and vCalendar 1.0 READER, the exact inverse of the
 *   writers in `@projective/types/finance` `order.ts` and {@link ./export-formats.ts}. Pure: no
 *   clock, no IO, so the fat service and the browser call one implementation and a `.ics` import
 *   cannot be parsed two different ways. {@link ./ics-recurrence.ts} expands a repeating entry and
 *   {@link ./vcal.ts} holds the 1.0 differences. {@link ./export-formats.ts} writes a set of entries
 *   as one `.ics` document, as jCal (RFC 7265) from the same component tree, or as CSV.
 * - {@link ./series-edit.ts} — what an edit to a repeating entry does to its rows: the whole series
 *   moved and re-laid, or one occurrence detached, with the gaps it keeps (Decision #712).
 * - {@link ./civil.ts}, {@link ./rrule.ts}, {@link ./recurrence.ts}, {@link ./evaluate.ts} — the
 *   availability RECURRENCE ENGINE (Decision #217 (d)): timezone-free civil dates, an RFC 5545 RRULE
 *   subset, the authored rule/preset shapes and the one pure evaluator that compiles a preset into
 *   absolute spans. {@link ./describe.ts} words a rule, {@link ./templates.ts} holds the starting
 *   presets and {@link ./presets.ts} the save / bind / occurrence payloads. Availability is one
 *   layer, working hours, inside which a call is booked (Decision #408). {@link ./slot-preview.ts}
 *   asks the slot engine what an unsaved template would offer a booker (Decision #702).
 * - {@link ./swatches.ts} — the twelve swatches a rule or an entry is drawn in, stored as token names.
 *
 * `coordination.ts` and `meeting.ts` are read+write PROJECTIONS over real tables, in
 * `00000022_tables_scheduling.sql`: `event_attendees`, `event_reschedules`, `reschedule_proposals`,
 * `proposal_votes`, `event_history` and the room columns on `events`.
 */
export * from "./scheduling.ts";
export * from "./reminders.ts";
export * from "./routines.ts";
export * from "./guests.ts";
export * from "./invitations.ts";
export * from "./coordination.ts";
export * from "./privacy.ts";
export * from "./meeting.ts";
export * from "./meeting-links.ts";
export * from "./rows.ts";
export * from "./calls.ts";
export * from "./rooms.ts";
export * from "./lobby.ts";
export * from "./booking.ts";
export * from "./ics.ts";
export * from "./ics-recurrence.ts";
export * from "./series-edit.ts";
export * from "./vcal.ts";
export * from "./export-formats.ts";
export * from "./owner-availability.ts";
export * from "./civil.ts";
export * from "./rrule.ts";
export * from "./recurrence.ts";
export * from "./evaluate.ts";
export * from "./describe.ts";
export * from "./templates.ts";
export * from "./presets.ts";
export * from "./slot-preview.ts";
export * from "./swatches.ts";
