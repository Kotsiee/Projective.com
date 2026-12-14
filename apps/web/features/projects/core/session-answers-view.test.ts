import { assertEquals } from "@std/assert";
import type { SessionBooking } from "@projective/types/projects";
import { answersHeading, bookingMeta, bookingNote } from "./session-answers-view.ts";
import { test } from "@projective/testing";

const booking = (over: Partial<SessionBooking> = {}): SessionBooking => ({
	membershipId: "00000000-0000-4000-8000-000000000001",
	name: "Ana Ruiz",
	handle: "ana",
	seats: 1,
	status: "active",
	bookedAt: "2026-10-03T22:30:00.000Z",
	sharedBy: null,
	withheld: false,
	answers: [{ label: "Your goal", value: "Ship it" }],
	...over,
});

test("the heading names the client on a 1-1 and the attendees on a group session", () => {
	assertEquals(answersHeading("normal"), "What your client told you");
	assertEquals(answersHeading("group"), "What your attendees told you");
});

test("a booking's meta line: its seats and its UTC day, and when it is over", () => {
	assertEquals(bookingMeta(booking()), "1 seat · booked 3 Oct");
	assertEquals(
		bookingMeta(booking({ seats: 3, status: "completed" })),
		"3 seats · booked 3 Oct · finished",
	);
	assertEquals(bookingMeta(booking({ bookedAt: "not a date" })), "1 seat");
});

test("a seat claimed through a link names whose link, and is said to be claimed", () => {
	assertEquals(
		bookingMeta(booking({ sharedBy: "Ben Ode" })),
		"Seat shared by Ben Ode · claimed 3 Oct",
	);
});

test("why a booking shows no answers", () => {
	assertEquals(bookingNote(booking()), null);
	assertEquals(bookingNote(booking({ answers: [] })), "No answers given.");
	assertEquals(
		bookingNote(booking({ sharedBy: "Ben Ode", answers: [] })),
		"Ben Ode's answers cover this seat.",
	);
	assertEquals(
		bookingNote(booking({ withheld: true, answers: [] })),
		"Answers from an account under 18 are not shown.",
	);
});
