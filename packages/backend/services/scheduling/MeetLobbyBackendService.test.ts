import { assertEquals } from "@std/assert";
import type { CalendarEvent, EventAttendee, RoomLobbyRow } from "@projective/types/scheduling";
import { composeLobby, HOST_SEAT } from "./MeetLobbyBackendService.ts";
import { test } from "@projective/testing";

/**
 * MeetLobbyBackendService_test — the lobby's composition (Decision #703). Who may read a room, and
 * when it opens, are `scheduling.room_lobby`'s (`supabase/probes/rooms.sql` §13); this pins what the
 * service adds: the host drawn on a roster that has no row for them, each check-in landing on the row
 * it belongs to, the address a person copies, and who is offered an answer.
 */

// #region Fixtures
const EVENT = "e0e0e0e0-0000-4000-8000-000000000001";
const SEAT = "a0a0a0a0-0000-4000-8000-000000000001";
const START = Date.UTC(2026, 11, 8, 10, 30);
const END = START + 30 * 60_000;

function seat(over: Partial<EventAttendee>): EventAttendee {
	return {
		id: SEAT,
		name: "Juno Park",
		avatar: null,
		handle: "juno",
		role: "participant",
		response: "pending",
		respondedAt: null,
		isViewer: false,
		note: null,
		...over,
	};
}

function row(
	over: Partial<RoomLobbyRow> = {},
): RoomLobbyRow & { kind: "event" | "call" | "sitting" } {
	return {
		state: "upcoming",
		url: null,
		role: "attendee",
		kind: "event",
		provider: "google_meet",
		title: "Kickoff",
		starts_at: new Date(START).toISOString(),
		opens_at: new Date(START - 10 * 60_000).toISOString(),
		closes_at: new Date(END).toISOString(),
		event_id: EVENT,
		call_id: null,
		session_event_id: null,
		check_ins: [],
		...over,
	} as RoomLobbyRow & { kind: "event" | "call" | "sitting" };
}

function entry(roster: EventAttendee[], over: Partial<CalendarEvent> = {}): CalendarEvent {
	return {
		id: EVENT,
		title: "Kickoff",
		start: START,
		end: END,
		organiser: { name: "Maris Vale", avatar: null, handle: "maris" },
		roster,
		description: "<p>Scope</p>",
		attachments: [],
		...over,
	} as CalendarEvent;
}
// #endregion

test("the host is drawn first from the organiser when the roster holds no row for them", () => {
	const lobby = composeLobby({
		slug: "rom-abc",
		origin: "https://projective.test/",
		row: row(),
		event: entry([seat({ isViewer: true })]),
		timezone: "Europe/London",
	});
	assertEquals(lobby.roster.map((a) => [a.id, a.role]), [[HOST_SEAT, "host"], [
		SEAT,
		"participant",
	]]);
	assertEquals(lobby.address, "https://projective.test/meet/rom-abc");
	assertEquals(lobby.opensAt, START - 10 * 60_000);
	assertEquals(lobby.hostEarly, true);
});

test("a check-in lands on its seat, the host's on the host row, and the earliest one wins", () => {
	const at = (min: number) => new Date(START + min * 60_000).toISOString();
	const lobby = composeLobby({
		slug: "rom-abc",
		origin: "https://projective.test",
		row: row({
			state: "open",
			check_ins: [
				{ attendee_id: SEAT, side: null, at: at(3) },
				{ attendee_id: SEAT, side: null, at: at(-2) },
				{ attendee_id: null, side: "host", at: at(-5) },
				{ attendee_id: "f0f0f0f0-0000-4000-8000-000000000009", side: null, at: at(1) },
			],
		}),
		event: entry([seat({})]),
		timezone: "Europe/London",
	});
	assertEquals(lobby.checkIns, [
		{ seatId: HOST_SEAT, at: START - 5 * 60_000 },
		{ seatId: SEAT, at: START - 2 * 60_000 },
	]);
});

test("only an invitee of an entry is offered an answer; the host and a sitting are not", () => {
	const invitee = composeLobby({
		slug: "rom-abc",
		origin: "https://projective.test",
		row: row({ state: "needs_rsvp" }),
		event: entry([seat({ isViewer: true })]),
		timezone: "UTC",
	});
	assertEquals([invitee.rsvpEventId, invitee.viewerResponse], [EVENT, "pending"]);

	const host = composeLobby({
		slug: "rom-abc",
		origin: "https://projective.test",
		row: row({ role: "host" }),
		event: entry([seat({})], { viewerIsHost: true }),
		timezone: "UTC",
	});
	assertEquals([host.rsvpEventId, host.roster[0].isViewer], [null, true]);

	const sitting = composeLobby({
		slug: "rom-abc",
		origin: "https://projective.test",
		row: row({ kind: "sitting", event_id: null, session_event_id: EVENT }),
		event: null,
		timezone: "UTC",
	});
	assertEquals([sitting.rsvpEventId, sitting.hostEarly, sitting.roster.length], [null, false, 0]);
	assertEquals([sitting.title, sitting.startsAt, sitting.endsAt], ["Kickoff", START, END]);
});
