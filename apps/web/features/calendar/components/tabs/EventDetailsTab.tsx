import type { ComponentChildren, JSX } from "preact";
import { RichTextEditor } from "@projective/ui/editor";
import { ToggleSwitch } from "@projective/ui/fields";
import { Tooltip } from "@projective/ui/feedback";
import { calendarTime } from "@projective/ui/calendar";
import type { CalendarEvent, EntryReminder } from "@projective/types/scheduling";
import { DEFAULT_ENTRY_REMINDERS, entryClassOf } from "@projective/types/scheduling";
import { sanitizeRichText } from "@projective/types/richtext";
import { calendarPage } from "../../core/calendar-state.ts";
import { repeatSentence, seriesMasterOf } from "../../core/event-recurrence.ts";
import { durationLabel, type EventMode } from "../../core/event-view.ts";
import type { StreamVerdict } from "../MeetingRoomField.tsx";
import { EventRecurrenceField } from "../EventRecurrenceField.tsx";
import { EventRemindersField } from "../EventRemindersField.tsx";

/**
 * EventDetailsTab — when the entry runs, what it is for, and who hears about it (Decision #711).
 *
 * **Editing is one column, read top to bottom:** When & Repeats, the Agenda, the Reminders, and
 * whether it stays on Projective. What the entry is drawn in and how it sits in the week (its colour,
 * its availability, its routine) moved to the modal's header beside the entry type, and the room, the
 * guest list and the answers moved to the Meeting tab, so this tab holds only what the entry says.
 *
 * **Any Event may repeat, routine or not.** The Repeats control sits under the times: the common
 * cadences, a Custom rule, and a copy of an Availability template's days. A standalone entry that
 * exists can be given a cadence too, which lays its series down on Save; an entry already in a series,
 * one from a connected calendar, or one with guests reads its repeat as a sentence instead, because a
 * rule edited there would reach no write path.
 *
 * **A seat that cannot change something sees the ANSWER, never a disabled control.** The host writes
 * the agenda in a real editor; everybody else reads prose and the occurrence's facts.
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
	/**
	 * Whether an entry that exists may have its cadence set here: a standalone, unshared entry's first,
	 * or its series' rule (Decision #712). A new entry always may.
	 */
	canRepeat?: boolean;
	/** Said in place of how the entry repeats, when it cannot be changed here (an occurrence leaving). */
	repeatNote?: string;
	/** While editing: the When row (the modal's meta bar), drawn at the head of the column. */
	when?: ComponentChildren;
	onPatch: (patch: Partial<CalendarEvent>) => void;
	/**
	 * Save the reader's own alerts for an entry that exists, straight away: like an RSVP they are not
	 * part of the staged working copy. Absent, a surface offers none.
	 */
	onReminders?: (reminders: EntryReminder[] | null) => void;
}

export type { StreamVerdict };

export function EventDetailsTab(props: EventDetailsTabProps): JSX.Element {
	const { event, tz, hour12, canEdit } = props;
	const page = calendarPage.value?.events ?? [];
	const repeat = props.repeatNote ?? repeatSentence(event, page, tz);
	// A series' later occurrences leave an agenda they share with their master to it.
	const agendaText = event.description ?? seriesMasterOf(event, page)?.description;
	const creating = props.mode === "create";
	const moment = props.moment ?? entryClassOf(event) === "reminder";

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

	// #region Connected calendars
	// A Reminder has no span, so it never goes out and there is nothing to keep back.
	const projectiveOnly = canEdit && !moment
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

	if (canEdit) {
		// A Reminder repeats as readily as an Event ("every weekday at 9"), so the kind does not gate it.
		const repeats = creating || props.canRepeat
			? (
				<EventRecurrenceField
					event={event}
					tz={tz}
					withTemplates
					onPatch={props.onPatch}
				/>
			)
			: repeat
			? <p class="evm-room__note">{repeat}</p>
			: null;
		return (
			<div class="evm-doc evm-doc--edit">
				<section class="evm-doc__sec evm-when">
					<h3 class="evm-h">{repeats ? "When & repeats" : "When"}</h3>
					{props.when}
					{repeats}
				</section>
				{agenda}
				{reminders}
				{projectiveOnly}
			</div>
		);
	}

	return (
		<div class="evm-doc">
			{agenda}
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
