import { assertEquals } from "@std/assert";
import type { MeetLobby } from "@projective/types/scheduling";
import {
	checkInLabel,
	countdown,
	joinGate,
	lobbyPhase,
	lobbyStatus,
	lobbyWhen,
	zoneLabel,
} from "./meet-lobby.ts";
import { test } from "@projective/testing";

const MIN = 60_000;
const START = Date.UTC(2026, 11, 8, 10, 30);

function lobby(over: Partial<MeetLobby> = {}): MeetLobby {
	return {
		slug: "rom-abc",
		address: "https://projective.test/meet/rom-abc",
		state: "upcoming",
		role: "attendee",
		kind: "event",
		providerLabel: "Google Meet",
		title: "Stage 2 review",
		context: null,
		startsAt: START,
		endsAt: START + 30 * MIN,
		opensAt: START - 10 * MIN,
		hostEarly: true,
		passcode: null,
		details: null,
		agenda: "",
		attachments: [],
		roster: [],
		checkIns: [],
		rsvpEventId: null,
		viewerResponse: null,
		timezone: "Europe/London",
		...over,
	};
}

test("countdown keeps two units and never goes negative", () => {
	assertEquals(countdown(14 * MIN + 20_000), "14m 20s");
	assertEquals(countdown(2 * 60 * MIN + 5 * MIN), "2h 05m");
	assertEquals(countdown(3 * 24 * 60 * MIN + 4 * 60 * MIN), "3d 4h");
	assertEquals(countdown(45_000), "45s");
	assertEquals(countdown(-5_000), "0s");
});

test("the phase follows the window the server stamped", () => {
	const l = lobby();
	assertEquals(lobbyPhase(l, START - 20 * MIN), "waiting");
	assertEquals(lobbyPhase(l, START - 5 * MIN), "open");
	assertEquals(lobbyPhase(l, START + MIN), "live");
	assertEquals(lobbyPhase(l, START + 30 * MIN), "ended");
});

test("the status line ticks and names each phase", () => {
	const l = lobby();
	assertEquals(lobbyStatus(l, START - 14 * MIN - 20_000).text, "Starts in 14m 20s");
	assertEquals(lobbyStatus(l, START - 4 * MIN).text, "Room open · Starts in 4m 00s");
	assertEquals(lobbyStatus(l, START + MIN).text, "Room open · Live now");
	assertEquals(lobbyStatus(l, START + 31 * MIN).text, "Meeting ended");
	assertEquals(lobbyStatus(lobby({ state: "cancelled" }), START).tone, "blocked");
});

test("Join opens with the window, says why before it, and closes at the end", () => {
	const before = joinGate(lobby(), START - 20 * MIN);
	assertEquals(before.enabled, false);
	assertEquals(before.label, "Join Google Meet");
	assertEquals(before.reason, "Join opens at 10:20 AM.");
	assertEquals(joinGate(lobby(), START - 5 * MIN).enabled, true);
	assertEquals(joinGate(lobby({ state: "open" }), START + 31 * MIN).enabled, false);
});

test("a host may open their own room early, but not a sitting's", () => {
	const early = joinGate(lobby({ role: "host" }), START - 60 * MIN);
	assertEquals(early, { enabled: true, label: "Open room early", reason: null, early: true });
	assertEquals(
		joinGate(lobby({ role: "host", hostEarly: false }), START - 60 * MIN).enabled,
		false,
	);
});

test("the door's refusals win over the clock", () => {
	const rsvp = joinGate(lobby({ state: "needs_rsvp" }), START);
	assertEquals(rsvp.enabled, false);
	assertEquals(rsvp.reason, "Accept the invitation, and Join opens for you.");
	assertEquals(
		joinGate(lobby({ state: "no_room", role: "host" }), START - 60 * MIN).enabled,
		false,
	);
	assertEquals(
		joinGate(lobby({ providerLabel: null, state: "open" }), START).label,
		"Join meeting",
	);
});

test("words: the when, a check-in and the zone", () => {
	const when = lobbyWhen(lobby());
	assertEquals(when.time, "10:30 AM – 11:00 AM");
	const checkIns = [{ seatId: "s1", at: START - 2 * MIN }];
	assertEquals(checkInLabel("s1", checkIns, "Europe/London"), "Joined · 10:28 AM");
	assertEquals(checkInLabel("s2", checkIns, "Europe/London"), "Not joined yet");
	assertEquals(zoneLabel("Europe/London", START), "London · GMT");
	assertEquals(zoneLabel("America/New_York", START), "New York · GMT-5");
});
