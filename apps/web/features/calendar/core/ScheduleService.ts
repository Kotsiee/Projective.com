import { getScheduling, postScheduling } from "./api.ts";
import type {
	CalendarEvent,
	CalendarPage,
	CallActionInput,
	ClashQuery,
	CreateRoutineInput,
	EntryEditScope,
	EntryFields,
	EntryOwner,
	EntryReminder,
	EntryRoom,
	EventClashVerdict,
	MeetingLinkVerdict,
	OrganiseEntryInput,
	PresetListResult,
	RescheduleInput,
	Routine,
	RsvpInput,
	SchedulePage,
	UpdateRoutineInput,
} from "@projective/types/scheduling";
import type { CalendarResult } from "../types/results.ts";

/**
 * How far an edit reaches, and what it says about the series (Decision #712). `series` reaches every
 * occurrence; `occurrence` takes the entry out of its series. `rule` is the series' rule from now on,
 * absent to keep it (moved with any change of day) and `null` to stop it; `reminders` are the caller's
 * own alerts for every row the edit reaches, absent to leave them.
 */
export interface EntryReach {
	scope: EntryEditScope;
	rule?: string | null;
	reminders?: EntryReminder[] | null;
}

/** What an edit answers: the entry, every other row it changed, and the rows it took off. */
export interface EntryEdit {
	event: CalendarEvent;
	series?: CalendarEvent[];
	removed?: string[];
}

/**
 * ScheduleService — the THIN client service the calendar islands use to (re)fetch a page or record a
 * response. It builds the query string / body and delegates to {@link getScheduling} /
 * {@link postScheduling}; it never touches the backend directly (that is the SSR resolver's job), and
 * it decides nothing — a refused write comes back with `errors.reason`, a `RescheduleRefusalReason`,
 * which the surface renders rather than re-deriving.
 *
 * Nothing here names WHO is asking: every private read and every write is answered as the session's
 * own user, so there is no parameter a caller could set to read or act as somebody else.
 */
export const ScheduleService = {
	/** The project (or channel) calendar page, read around `around` (`YYYY-MM-DD`) when given. */
	calendar(
		projectId: string,
		channelId?: string | null,
		around?: string | null,
	): Promise<CalendarResult<{ page: CalendarPage }>> {
		const qs = new URLSearchParams({ projectId });
		if (channelId) qs.set("channelId", channelId);
		if (around) qs.set("around", around);
		return getScheduling<{ page: CalendarPage }>(`/api/scheduling/calendar?${qs.toString()}`);
	},

	/**
	 * The acting account's own agenda (`/calendar`), read around `around` when given. Scope comes from
	 * the session, never a param.
	 */
	personal(around?: string | null): Promise<CalendarResult<{ page: SchedulePage }>> {
		const qs = around ? `?${new URLSearchParams({ around }).toString()}` : "";
		return getScheduling<{ page: SchedulePage }>(`/api/scheduling/personal${qs}`);
	},

	/** A `@handle`'s availability schedule page, read around `around` when given. */
	availability(
		handle: string,
		around?: string | null,
	): Promise<CalendarResult<{ page: SchedulePage }>> {
		const qs = new URLSearchParams({ handle });
		if (around) qs.set("around", around);
		return getScheduling<{ page: SchedulePage }>(`/api/scheduling/availability?${qs.toString()}`);
	},

	/** The acting owner's live availability presets — the Availability tab's templates. */
	presets(): Promise<CalendarResult<PresetListResult>> {
		return getScheduling<PresetListResult>("/api/scheduling/presets");
	},

	/** A session-based entity's schedule page. */
	schedule(entityId: string): Promise<CalendarResult<{ page: SchedulePage }>> {
		const qs = new URLSearchParams({ entityId });
		return getScheduling<{ page: SchedulePage }>(`/api/scheduling/schedule?${qs.toString()}`);
	},

	/** Record the viewer's own RSVP; resolves with the refreshed event. */
	respond(input: RsvpInput): Promise<CalendarResult<{ event: CalendarEvent }>> {
		return postScheduling<{ event: CalendarEvent }>("/api/scheduling/rsvp", input);
	},

	/** Seat people on one of the caller's own entries; resolves with it re-read. */
	invite(
		eventId: string,
		userIds: string[],
		emails: string[] = [],
	): Promise<CalendarResult<{ event: CalendarEvent }>> {
		return postScheduling<{ event: CalendarEvent }>("/api/scheduling/invites", {
			eventId,
			userIds,
			emails,
		});
	},

	/** Withdraw one invitation; resolves with the entry re-read. */
	withdrawInvite(
		eventId: string,
		attendeeId: string,
	): Promise<CalendarResult<{ event: CalendarEvent }>> {
		const qs = new URLSearchParams({ eventId, attendeeId });
		return postScheduling<{ event: CalendarEvent }>(
			`/api/scheduling/invites?${qs.toString()}`,
			undefined,
			"DELETE",
		);
	},

	/** What already holds the reader's own time across a span. Answered as the session, never a param. */
	clashes(query: ClashQuery): Promise<CalendarResult<EventClashVerdict>> {
		const qs = new URLSearchParams({ start: String(query.start), end: String(query.end) });
		if (query.excludeEventId) qs.set("excludeEventId", query.excludeEventId);
		return getScheduling<EventClashVerdict>(`/api/scheduling/clashes?${qs.toString()}`);
	},

	/** Make one move on a discovery call; resolves with it, or `null` once it has left the calendar. */
	callAction(input: CallActionInput): Promise<CalendarResult<{ event: CalendarEvent | null }>> {
		return postScheduling<{ event: CalendarEvent | null }>("/api/scheduling/calls", input);
	},

	/** Apply one move to an event's reschedule negotiation; resolves with the refreshed event. */
	reschedule(input: RescheduleInput): Promise<CalendarResult<{ event: CalendarEvent }>> {
		return postScheduling<{ event: CalendarEvent }>("/api/scheduling/reschedule", input);
	},

	/**
	 * Create entries on the caller's own calendar, or with `owner` on a team's or business's own
	 * (Decision #725); resolves with them as the calendar draws them.
	 */
	create(
		entries: EntryFields[],
		room?: EntryRoom | null,
		reminders?: EntryReminder[] | null,
		owner?: EntryOwner | null,
	): Promise<CalendarResult<{ events: CalendarEvent[] }>> {
		return postScheduling<{ events: CalendarEvent[] }>(
			"/api/scheduling/events",
			{ entries, room, reminders, ...(owner ? { owner } : {}) },
		);
	},

	/**
	 * Edit one of the caller's own entries, as far as `reach` says; without one, this row alone. Resolves
	 * with it, every other row the edit changed, and the ones it took off, re-read.
	 */
	update(
		eventId: string,
		fields: EntryFields,
		room?: EntryRoom | null,
		reach?: EntryReach,
	): Promise<CalendarResult<EntryEdit>> {
		return postScheduling<EntryEdit>(
			"/api/scheduling/events",
			{
				...fields,
				eventId,
				room,
				...(reach
					? { scope: reach.scope, recurrenceRule: reach.rule, reminders: reach.reminders }
					: {}),
			},
			"PATCH",
		);
	},

	/** Set the caller's own alerts for an entry they hold; `null` follows their default. */
	setReminders(
		eventId: string,
		reminders: EntryReminder[] | null,
	): Promise<CalendarResult<{ event: CalendarEvent }>> {
		return postScheduling<{ event: CalendarEvent }>(
			"/api/scheduling/reminders",
			{ eventId, reminders },
			"PUT",
		);
	},

	/** Create a routine on the caller's own schedule. */
	createRoutine(input: CreateRoutineInput): Promise<CalendarResult<{ routine: Routine }>> {
		return postScheduling<{ routine: Routine }>("/api/scheduling/routines", input);
	},

	/** Change or archive one of the caller's routines. */
	updateRoutine(input: UpdateRoutineInput): Promise<CalendarResult<{ routine: Routine }>> {
		return postScheduling<{ routine: Routine }>("/api/scheduling/routines", input, "PATCH");
	},

	/** Organise an entry and its whole series; resolves with every row that changed. */
	organise(input: OrganiseEntryInput): Promise<CalendarResult<{ events: CalendarEvent[] }>> {
		return postScheduling<{ events: CalendarEvent[] }>("/api/scheduling/routines", input, "PUT");
	},

	/**
	 * Replace the generated meeting link on one of the caller's own entries (Decision #700). A press
	 * inside the limit is refused with `details.regenerateAfter` (epoch ms).
	 */
	regenerateRoom(eventId: string): Promise<CalendarResult<{ event: CalendarEvent }>> {
		return postScheduling<{ event: CalendarEvent }>("/api/scheduling/rooms", { eventId });
	},

	/** Vet a pasted meeting link, the live-stream check included, before it is saved. */
	checkMeetingLink(link: string): Promise<CalendarResult<MeetingLinkVerdict>> {
		return postScheduling<MeetingLinkVerdict>("/api/scheduling/meeting-link", { link });
	},

	/** Take one of the caller's own entries off the calendar. */
	remove(eventId: string): Promise<CalendarResult<{ eventId: string }>> {
		const qs = new URLSearchParams({ eventId });
		return postScheduling<{ eventId: string }>(
			`/api/scheduling/events?${qs.toString()}`,
			undefined,
			"DELETE",
		);
	},
};
