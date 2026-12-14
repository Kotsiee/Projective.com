import { assertEquals } from "@std/assert";
import type { PresenceDocument } from "@projective/types/org";
import { applyPresencePatch } from "./presence-state.ts";
import { test } from "@projective/testing";

/** The store folds a patch exactly as `org.set_my_presence` does (Decision #718). */

const SOON = new Date(Date.now() + 3_600_000).toISOString();

const SYNCED: PresenceDocument = {
	availabilityStatus: "available",
	availabilityNote: null,
	availabilityUntil: null,
	autoFromCalendar: true,
	showAvailabilityStatus: true,
	calendarNow: null,
};

test("presence-state: a status picked with a clear time keeps the sync on", () => {
	const next = applyPresencePatch(SYNCED, { availabilityStatus: "busy", availabilityUntil: SOON });
	assertEquals([next.availabilityStatus, next.availabilityUntil, next.autoFromCalendar], [
		"busy",
		SOON,
		true,
	]);
});

test("presence-state: a status picked with Don't clear turns the sync off", () => {
	const next = applyPresencePatch(SYNCED, { availabilityStatus: "focus", availabilityUntil: null });
	assertEquals([next.availabilityStatus, next.autoFromCalendar], ["focus", false]);
});

test("presence-state: Don't clear on a standing timed status turns the sync off", () => {
	const timed = { ...SYNCED, availabilityStatus: "busy" as const, availabilityUntil: SOON };
	assertEquals(applyPresencePatch(timed, { availabilityUntil: null }).autoFromCalendar, false);
});

test("presence-state: turning the sync on ends a hand-set status", () => {
	const off = {
		...SYNCED,
		availabilityStatus: "busy" as const,
		availabilityUntil: SOON,
		autoFromCalendar: false,
	};
	const next = applyPresencePatch(off, { autoFromCalendar: true });
	assertEquals([next.availabilityUntil, next.autoFromCalendar], [null, true]);
});

test("presence-state: an unread store starts synced and Available", () => {
	const next = applyPresencePatch(null, { availabilityNote: "Back after lunch" });
	assertEquals([next.availabilityStatus, next.autoFromCalendar, next.availabilityNote], [
		"available",
		true,
		"Back after lunch",
	]);
});
