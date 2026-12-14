import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import type { CalendarEvent, EventAttendee, EventMeeting } from "@projective/types/scheduling";
import { draftMeeting } from "./meeting-link.ts";
import { effectiveAccent } from "@ui/calendar/core/kinds.ts";
import { entryMark, facesOf, gridEvents, meetingMarkOf } from "./grid-marks.ts";
import { test } from "@projective/testing";

const event = (over: Partial<CalendarEvent>) =>
	({ id: "e", title: "", kind: "sync", start: 0, end: 1, ...over }) as CalendarEvent;
const person = (id: string, over: Partial<EventAttendee> = {}) =>
	({
		id,
		name: `Person ${id}`,
		avatar: `https://img.example/${id}.jpg`,
		handle: null,
		role: "participant",
		response: "accepted",
		respondedAt: null,
		isViewer: false,
		note: null,
		...over,
	}) as EventAttendee;
const custom = (joinUrl: string): EventMeeting => ({ ...draftMeeting("custom"), joinUrl });

test("a card has faces only with more than one person on it, and never the viewer's", () => {
	assertEquals(facesOf(event({})), undefined);
	assertEquals(
		facesOf(event({ roster: [person("me", { role: "host", isViewer: true })] })),
		undefined,
	);
	const faces = facesOf(event({
		roster: [person("me", { isViewer: true }), person("h", { role: "host" }), person("b")],
	}));
	assertEquals(faces?.map((f) => f.id), ["h", "b"]);
	assertEquals(faces?.[0], {
		id: "h",
		name: "Person h",
		avatarUrl: "https://img.example/h.jpg",
		isHost: true,
	});
	// A masked block names nobody (§Part 1.4).
	assertEquals(facesOf(event({ masked: true, roster: [person("a"), person("b")] })), undefined);
});

test("the meeting mark follows a provider or a link that passes the allow-list", () => {
	assertEquals(meetingMarkOf(event({})), undefined);
	const meet = meetingMarkOf(event({ meeting: draftMeeting("google") }));
	assertEquals(meet?.label, "Google Meet");
	assert(meet?.imageUrl?.startsWith("data:image/svg+xml,"));
	// Zoom has no artwork: the engine draws its own glyph.
	assertEquals(meetingMarkOf(event({ meeting: draftMeeting("zoom") })), { label: "Zoom" });
	// A pasted link is labelled by its app, not by the bucket it is stored in.
	assertEquals(
		meetingMarkOf(event({ meeting: custom("https://whereby.com/team-standup") }))?.label,
		"Whereby",
	);
	assertEquals(meetingMarkOf(event({ meeting: custom("https://example.com/room") })), undefined);
	assertEquals(meetingMarkOf(event({ meeting: draftMeeting("custom") })), undefined);
});

test("an entry with nothing to draw passes through, and a copy is stable across calls", () => {
	const plain = event({});
	const met = event({ meeting: draftMeeting("zoom") });
	const [a, b] = gridEvents([plain, met]);
	assertStrictEquals(a, plain);
	assertEquals(b.meetingMark, { label: "Zoom" });
	assertStrictEquals(gridEvents([met])[0], b);
});

test("a row's dot is its card's colour: the entry's own accent, else its state's", () => {
	const paint = (over: Partial<CalendarEvent>) => entryMark(event(over)).paint;
	assertEquals(paint({ accent: "--swatch-teal" }), "var(--swatch-teal)");
	assertEquals(paint({ accent: "#a1b2c3" }), "#a1b2c3");
	assertEquals(paint({}), `var(${effectiveAccent("sync", undefined, false)})`);
	assertEquals(paint({ allDay: true }), `var(${effectiveAccent("sync", undefined, false, true)})`);
	assertEquals(
		paint({ kind: "deadline" }),
		`var(${effectiveAccent("deadline", undefined, false)})`,
	);
});

test("a wash is drawn by what makes its card legible: tentative by its edge, busy by its ink", () => {
	const tentative = effectiveAccent("sync", "tentative", false);
	const busy = effectiveAccent("sync", "busy", false);
	assertEquals(entryMark(event({ status: "tentative" })), {
		paint: `var(${tentative}-edge)`,
		hollow: true,
	});
	assertEquals(entryMark(event({ kind: "busy" })), {
		paint: `var(--on-${busy.slice(2)})`,
		hollow: false,
	});
	// A masked block is coloured by its status, not by its all-day span.
	assertEquals(
		entryMark(event({ masked: true, status: "busy", allDay: true })).paint,
		`var(--on-${busy.slice(2)})`,
	);
});

test("a row's dot is a ring where its card is a ghost: open to bookings, or unanswered", () => {
	const hollow = (over: Partial<CalendarEvent>) => entryMark(event(over)).hollow;
	assert(hollow({ availabilityBehavior: "passive" }));
	assert(hollow({ userAttendeeStatus: "pending" }));
	assertEquals(hollow({ availabilityBehavior: "disruptive" }), false);
	assertEquals(hollow({ masked: true, availabilityBehavior: "passive" }), false);
});
