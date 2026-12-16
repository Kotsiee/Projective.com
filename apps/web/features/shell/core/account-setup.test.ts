/// <reference lib="dom" />
import { assertEquals } from "@std/assert";
import type { PresenceDocument } from "@projective/types/org";
import type { ProfileHours } from "@projective/types/profile";
import { presenceAt, statusAt } from "./account-setup.ts";
import { test } from "@projective/testing";

/**
 * The owner's derived presence: Available inside published working hours, Away outside them, and
 * nothing to say with no hours published. How much work they hold never makes it Busy (Decision #769):
 * a hand-set status (Decision #701) or a calendar entry does.
 */

// #region Fixtures
/** Every day, 9:00 to 17:30, London: so the test does not depend on which weekday it runs. */
const HOURS: ProfileHours = {
	timezone: "Europe/London",
	rules: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
		weekday,
		startMinute: 9 * 60,
		endMinute: 17 * 60 + 30,
	})),
};
/** Noon in London (GMT in late November): inside the band. */
const INSIDE = Date.parse("2026-11-30T12:00:00.000Z");
/** Ten at night in London: outside it. */
const OUTSIDE = Date.parse("2026-11-30T22:00:00.000Z");
// #endregion

test("presence: inside the hours is Available now", () => {
	assertEquals(presenceAt(HOURS, INSIDE)?.tone, "available");
	assertEquals(presenceAt(HOURS, INSIDE)?.label, "Available now");
});

test("presence: outside the hours is Away", () => {
	assertEquals(presenceAt(HOURS, OUTSIDE)?.tone, "away");
	assertEquals(presenceAt(HOURS, OUTSIDE)?.label, "Away");
});

test("presence: no published hours, nothing to say", () => {
	assertEquals(presenceAt(null, INSIDE), null);
	assertEquals(presenceAt({ timezone: "Europe/London", rules: [] }, INSIDE), null);
});

test("presence: Busy comes from the person or their calendar, never from the hours", () => {
	const synced: PresenceDocument = {
		availabilityStatus: "available",
		availabilityNote: null,
		availabilityUntil: null,
		autoFromCalendar: true,
		calendarNow: null,
	};
	assertEquals(statusAt(HOURS, synced, INSIDE)?.tone, "available");
	const meeting = statusAt(
		HOURS,
		{ ...synced, calendarNow: { state: "busy", until: "2026-11-30T13:00:00.000Z" } },
		INSIDE,
	);
	assertEquals([meeting?.tone, meeting?.source], ["busy", "calendar"]);
	const byHand = statusAt(
		HOURS,
		{ ...synced, availabilityStatus: "busy", autoFromCalendar: false },
		INSIDE,
	);
	assertEquals([byHand?.tone, byHand?.source], ["busy", "manual"]);
});
