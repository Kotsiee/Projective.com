import { calendarTime } from "@projective/ui/calendar";
import type { CalendarEvent } from "@projective/types/scheduling";
import { timesLabel } from "./event-view.ts";
import type { EntrySeed } from "./routine-view.ts";

/**
 * event-details — an entry read out as plain text for the clipboard, and what a duplicate of it starts
 * with. Pure.
 */

/** One entry as a few plain lines: its title, when, and where, then the address that opens it. */
export function eventDetailsText(event: CalendarEvent, tz: string, link: string): string {
	const first = calendarTime.fmtFullDate(event.start, tz);
	// An all-day entry ends at the midnight after its last day.
	const last = calendarTime.fmtFullDate(Math.max(event.start, event.end - 1), tz);
	const day = event.allDay && last !== first ? `${first} – ${last}` : first;
	const when = event.allDay ? day : `${day}, ${timesLabel(event, tz, true)} (${tz})`;
	return [event.title || "Untitled", when, event.location, link].filter(Boolean).join("\n");
}

/**
 * What a duplicate carries beyond its time and title: where it is, its agenda, colour, routine and
 * whether it holds time. Its guests and its room stay with the original, and a copy of one occurrence is
 * one entry, not another series.
 */
export function duplicateSeed(event: CalendarEvent): EntrySeed {
	return {
		location: event.location,
		description: event.description,
		accent: event.accent,
		externalSync: event.externalSync,
		routineId: event.routineId,
		availabilityBehavior: event.availabilityBehavior,
	};
}
