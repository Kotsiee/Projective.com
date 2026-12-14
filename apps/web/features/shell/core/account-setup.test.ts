/// <reference lib="dom" />
import { assertEquals } from "@std/assert";
import type { ProfileHours } from "@projective/types/profile";
import { atSoftCap, presenceAt } from "./account-setup.ts";
import { test } from "@projective/testing";

/**
 * The owner's derived presence (Decision #680 ruling (B)): Available inside published working hours,
 * Busy inside them with the held workload at the Global Soft Cap, Away outside them whatever the
 * load. There is no manual override (#676 (A)); with no hours published there is nothing to say.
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

test("presence: inside the hours, below the soft cap, is Available now", () => {
	assertEquals(presenceAt(HOURS, INSIDE)?.tone, "available");
	assertEquals(presenceAt(HOURS, INSIDE, { current: 9.9, cap: 10 })?.label, "Available now");
});

test("presence: inside the hours with the load at the soft cap is Busy", () => {
	const at = presenceAt(HOURS, INSIDE, { current: 10, cap: 10 });
	assertEquals(at?.tone, "busy");
	assertEquals(at?.label, "Busy");
	assertEquals(presenceAt(HOURS, INSIDE, { current: 12.5, cap: 10 })?.tone, "busy", "over it too");
});

test("presence: outside the hours is Away, whatever the load", () => {
	assertEquals(presenceAt(HOURS, OUTSIDE)?.tone, "away");
	assertEquals(presenceAt(HOURS, OUTSIDE, { current: 10, cap: 10 })?.label, "Away");
});

test("presence: no published hours, nothing to say", () => {
	assertEquals(presenceAt(null, INSIDE, { current: 10, cap: 10 }), null);
	assertEquals(presenceAt({ timezone: "Europe/London", rules: [] }, INSIDE), null);
});

test("the soft cap: reached at or over it; no load, or no cap, is never at it", () => {
	assertEquals(atSoftCap({ current: 10, cap: 10 }), true);
	assertEquals(atSoftCap({ current: 9.99, cap: 10 }), false);
	assertEquals(atSoftCap({ current: 3, cap: 0 }), false, "a zero cap is unset, not reached");
	assertEquals(atSoftCap(null), false);
	assertEquals(atSoftCap(undefined), false);
});
