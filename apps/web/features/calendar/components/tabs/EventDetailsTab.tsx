import type { ComponentChildren, JSX } from "preact";
import { type Signal, useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { RichTextEditor } from "@projective/ui/editor";
import { SwatchPicker, ToggleSwitch } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { Tooltip } from "@projective/ui/feedback";
import { calendarTime } from "@projective/ui/calendar";
import type { CalendarEvent, EntryReminder } from "@projective/types/scheduling";
import { DEFAULT_ENTRY_REMINDERS, entryClassOf, swatchOf } from "@projective/types/scheduling";
import { normalizeLink } from "@projective/types/links";
import { sanitizeRichText } from "@projective/types/richtext";
import { calendarPage } from "../../core/calendar-state.ts";
import { repeatSentence, seriesMasterOf } from "../../core/event-recurrence.ts";
import { durationLabel, type EventMode } from "../../core/event-view.ts";
import { meetingOf, ROOMLESS } from "../../core/meeting-link.ts";
import { type EntryOrganisation, organisedPatch } from "../../core/routine-view.ts";
import { MeetingRoomField, type StreamVerdict } from "../MeetingRoomField.tsx";
import { EventOrganiseFields } from "../EventOrganiseFields.tsx";
import { EventRecurrenceField } from "../EventRecurrenceField.tsx";
import { EventRemindersField } from "../EventRemindersField.tsx";

/**
 * EventDetailsTab — the agenda, where it happens, and how to get in.
 *
 * Three regions in reading order, because that is the order the questions arrive in: what is this
 * meeting about, where is the room, and what do I need to get through the door.
 *
 * **Editing is a two-column workspace, the same one a new entry is composed in.** The left column is
 * what the entry IS — when it runs, what it is for and the colour it is drawn in, which on an entry that
 * exists is written as it is picked (Decision #441); the right column is how people reach it — the
 * room, whether it can be booked over and what routine it is in, whether it repeats, and who hears
 * about it. The facts about the occurrence itself move to the
 * modal's footer, so nothing on this side restates a value the reader is editing a column away. An
 * existing entry's repeat reads as a sentence: a series is laid down when it is created, and a rule
 * edited here would reach no write path.
 *
 * **Only a meeting has a room, and a meeting is opt-in** (Decision #700). A Reminder or a Deadline is a
 * moment, not a gathering, so neither shows the room at all (Decision #378). An Event starts with none;
 * its host adds one in {@link MeetingRoomField}: a room made on Meet, Zoom or Teams, shown read-only with
 * Copy and Regenerate, or a link of their own that passes the allow-list.
 *
 * **A seat that cannot change something sees the ANSWER, never a disabled control.** The host writes
 * the agenda in a real editor; everybody else reads prose. The join details are the same fact drawn
 * two ways — an editable field for the person who arranges the room, a copyable line for the people
 * walking into it — and a greyed-out provider dropdown would offer an attendee a choice and then take
 * it back.
 */
export interface EventDetailsTabProps {
	event: CalendarEvent;
	mode: EventMode;
	/** IANA display zone — every instant on this surface is rendered in the schedule's own zone. */
	tz: string;
	hour12: boolean;
	/** Whether the acting viewer arranges this event (the host). */
	canEdit: boolean;
	/** Whether the entry is a moment (a Reminder or a deadline), by its kind; absent, read from its span. */
	moment?: boolean;
	/** While editing: the When row (the modal's meta bar), drawn at the head of the left column. */
	when?: ComponentChildren;
	onPatch: (patch: Partial<CalendarEvent>) => void;
	/**
	 * Save the reader's own alerts for an entry that exists, straight away: like an RSVP they are not
	 * part of the staged working copy. Absent, a surface offers none.
	 */
	onReminders?: (reminders: EntryReminder[] | null) => void;
	/** Write a colour straight away rather than stage it: an entry that exists (Decision #441). */
	onRecolour?: (accent: string | null) => void;
	/** Write its routine and behaviour straight away rather than stage them, as {@link onRecolour}. */
	onOrganise?: (change: EntryOrganisation) => void;
	/** Replace the generated meeting link now (Decision #700). Absent on a new entry. */
	onRegenerate?: () => Promise<void>;
	/** A write from the modal is in flight. */
	regenerating?: boolean;
	/** A pasted stream's live check, which the modal's footer waits on. */
	stream?: Signal<StreamVerdict | null>;
}

export type { StreamVerdict };

export function EventDetailsTab(props: EventDetailsTabProps): JSX.Element {
	const { event, tz, hour12, canEdit } = props;
	const meeting = meetingOf(event);
	const page = calendarPage.value?.events ?? [];
	const repeat = repeatSentence(event, page, tz);
	// A series' later occurrences leave an agenda they share with their master to it.
	const agendaText = event.description ?? seriesMasterOf(event, page)?.description;
	// Only an http(s) address becomes a link — a `javascript:` "room" would run in this origin.
	const joinHref = meeting?.joinUrl ? normalizeLink(meeting.joinUrl) : null;
	const creating = props.mode === "create";
	// A moment has no room; nor, for a reader, does an entry its host gave none.
	const roomless = ROOMLESS.has(event.kind) && !event.meeting;

	// #region Agenda
	const agenda = (
		<section class="evm-doc__sec evm-agenda">
			<h3 class="evm-h">Agenda</h3>
			{canEdit
				? (
					<RichTextEditor
						// Quill owns its DOM after mount and is seeded exactly once, so a shared editor
						// would write the previous event's agenda back on the next keystroke. Keying it to
						// the subject is what makes opening a second event give you a second editor.
						key={event.id}
						value={event.description ?? ""}
						minRows={5}
						aria-label="Event agenda"
						placeholder="What is this session for? What should people bring?"
						onValueChange={(description: string) => props.onPatch({ description })}
					/>
				)
				: agendaText
				? (
					<div
						class="evm-rich"
						// A host writes this for attendees to read. The write path already sanitised it;
						// rendering through the same allow-list again means a row written any other way
						// (a seed, a service-role job, a call's agenda) cannot reach the DOM as markup.
						dangerouslySetInnerHTML={{ __html: sanitizeRichText(agendaText) }}
					/>
				)
				: <p class="evm-empty evm-empty--inline">No agenda was written for this one.</p>}
		</section>
	);
	// #endregion

	// #region The room
	const room = roomless ? null : canEdit
		? (
			<MeetingRoomField
				event={event}
				creating={creating}
				tz={tz}
				hour12={hour12}
				onPatch={props.onPatch}
				onRegenerate={props.onRegenerate}
				regenerating={props.regenerating}
				stream={props.stream}
			/>
		)
		: !meeting
		? null
		: (
			<section class="evm-doc__sec">
				<h3 class="evm-h">Meeting</h3>
				<dl class="evm-facts">
					<div class="evm-facts__row">
						<dt>Provider</dt>
						<dd>{meeting.providerLabel}</dd>
					</div>
					<div class="evm-facts__row">
						<dt>Join link</dt>
						<dd>
							{joinHref
								? (
									<a
										class="evm-link"
										href={joinHref}
										target="_blank"
										rel="noopener noreferrer"
									>
										{meeting.joinUrl}
										<Icon name="external-link" size="2xs" />
									</a>
								)
								: meeting.joinUrl
								? <span class="evm-facts__note">{meeting.joinUrl}</span>
								: meeting.pending
								? (
									<span class="evm-facts__note">
										Not created yet — it appears here once the session is confirmed.
									</span>
								)
								: <span class="evm-facts__note">Not shared with you.</span>}
						</dd>
					</div>
					{meeting.passcode
						? (
							<div class="evm-facts__row">
								<dt>Passcode</dt>
								<dd class="evm-facts__code">{meeting.passcode}</dd>
							</div>
						)
						: null}
					{meeting.details
						? (
							<div class="evm-facts__row">
								<dt>Details</dt>
								<dd>{meeting.details}</dd>
							</div>
						)
						: null}
				</dl>
			</section>
		);
	// #endregion

	// #region Connected calendars
	// A Reminder has no span, so it never goes out and there is nothing to keep back.
	const projectiveOnly = canEdit && !(props.moment ?? entryClassOf(event) === "reminder")
		? (
			<section class="evm-doc__sec">
				<ToggleSwitch
					size="sm"
					label="Keep this on Projective only"
					value={event.externalSync === false}
					onValueChange={(only: boolean) => props.onPatch({ externalSync: !only })}
				/>
			</section>
		)
		: null;
	// #endregion

	// #region Reminders
	// A new entry stages them with the rest of the working copy. On an entry that exists they are the
	// reader's own and save at once, and `event.reminders` says whether this entry takes any from here.
	const { onReminders } = props;
	const reminders = onReminders && (creating || event.reminders !== undefined)
		? (
			<EventRemindersField
				value={event.reminders ?? null}
				fallback={calendarPage.value?.prefs?.reminders ?? DEFAULT_ENTRY_REMINDERS}
				onChange={(next) =>
					creating ? props.onPatch({ reminders: next ?? undefined }) : onReminders(next)}
			/>
		)
		: null;
	// #endregion

	// #region Colour
	// A swatch of the host's own (Decision #408); a colour that is no swatch reads as the default.
	const ownAccent = swatchOf(event.accent) === "default" ? null : event.accent ?? null;
	const accent = useSignal<string | null>(ownAccent);
	useEffect(() => {
		accent.value = ownAccent;
	}, [ownAccent]);
	const colourId = `evm-colour-${event.id}`;
	const colour = canEdit
		? (
			<section class="evm-doc__sec">
				<h3 class="evm-h" id={colourId}>Colour</h3>
				<SwatchPicker
					size="sm"
					value={accent}
					aria-labelledby={colourId}
					onValueChange={(token) =>
						props.onRecolour
							? props.onRecolour(token)
							: props.onPatch({ accent: token ?? undefined })}
				/>
			</section>
		)
		: null;
	// #endregion

	// Only the personal agenda has routines, and only it publishes its page to this module.
	const organise = calendarPage.value
		? (
			<EventOrganiseFields
				event={event}
				onChange={(change) =>
					props.onOrganise ? props.onOrganise(change) : props.onPatch(organisedPatch(change))}
				// A new entry takes its routine's cadence unless it already has one of its own.
				onJoin={(routine) => {
					if (creating && routine.recurrenceRule && !event.recurrenceRule) {
						props.onPatch({ recurrenceRule: routine.recurrenceRule });
					}
				}}
			/>
		)
		: null;

	if (canEdit) {
		return (
			<div class="evm-compose">
				<div class="evm-compose__main">
					<section class="evm-doc__sec">
						<h3 class="evm-h">When</h3>
						{props.when}
					</section>
					{agenda}
					{colour}
				</div>
				<div class="evm-compose__side">
					{room}
					{organise}
					{creating
						? (
							<section class="evm-doc__sec">
								<h3 class="evm-h">Repeats</h3>
								<EventRecurrenceField
									event={event}
									tz={tz}
									withTemplates
									onPatch={props.onPatch}
								/>
							</section>
						)
						: repeat
						? (
							<section class="evm-doc__sec">
								<h3 class="evm-h">Repeats</h3>
								<p class="evm-room__note">{repeat}</p>
							</section>
						)
						: null}
					{reminders}
					{projectiveOnly}
				</div>
			</div>
		);
	}

	return (
		<div class="evm-doc">
			{agenda}
			{room}
			{reminders}

			{/* #region The occurrence itself */}
			<section class="evm-doc__sec">
				<h3 class="evm-h">This occurrence</h3>
				<dl class="evm-facts">
					<div class="evm-facts__row">
						<dt>When</dt>
						<dd>
							{calendarTime.fmtFullDate(event.start, tz)} ·{" "}
							{event.allDay ? "All day" : calendarTime.fmtRange(event.start, event.end, tz, hour12)}
						</dd>
					</div>
					<div class="evm-facts__row">
						<dt>{event.allDay || durationLabel(event.start, event.end) ? "Runs for" : "Due"}</dt>
						<dd>
							{event.allDay ? "All day" : durationLabel(event.start, event.end) ??
								calendarTime.fmtTime(event.start, tz, hour12)}
						</dd>
					</div>
					{repeat
						? (
							<div class="evm-facts__row">
								<dt>Repeats</dt>
								<dd>{repeat}</dd>
							</div>
						)
						: null}
					{event.organiser
						? (
							<div class="evm-facts__row">
								<dt>Organiser</dt>
								<dd>{event.organiser.name}</dd>
							</div>
						)
						: null}
					<div class="evm-facts__row">
						<dt>Timezone</dt>
						<dd>
							<Tooltip content="Every time on this surface is shown in the schedule's own zone, not your device's.">
								<span tabIndex={0}>{tz}</span>
							</Tooltip>
						</dd>
					</div>
					{typeof event.capacity === "number"
						? (
							<div class="evm-facts__row">
								<dt>Seats</dt>
								<dd>
									{event.attendees ?? 0} of {event.capacity} taken
								</dd>
							</div>
						)
						: null}
				</dl>
			</section>
			{/* #endregion */}
		</div>
	);
}
