import { assertEquals } from "@std/assert";
import {
	effectivePresence,
	manualStatusStands,
	PRESENCE_STATUS_LABEL,
	PRESENCE_STATUSES,
	type PresenceDocument,
	PresenceDocumentSchema,
	SetPresenceInputSchema,
	syncsWithCalendar,
} from "./presence.ts";

/**
 * The status model of Decision #718: five statuses, a separate calendar sync, and Available whenever
 * nothing says otherwise — so a person with a status document always has a status.
 */

const NOW = Date.parse("2026-12-10T12:00:00Z");
const LATER = "2026-12-10T15:00:00Z";
const EARLIER = "2026-12-10T09:00:00Z";

function doc(patch: Partial<PresenceDocument> = {}): PresenceDocument {
	return {
		availabilityStatus: "available",
		availabilityNote: null,
		availabilityUntil: null,
		autoFromCalendar: true,
		showAvailabilityStatus: true,
		calendarNow: null,
		...patch,
	};
}

Deno.test("presence: five concrete statuses, no auto", () => {
	assertEquals([...PRESENCE_STATUSES], ["available", "busy", "tentative", "focus", "not_working"]);
	assertEquals(Object.keys(PRESENCE_STATUS_LABEL).includes("auto"), false);
	assertEquals(
		PresenceDocumentSchema.safeParse({ ...doc(), availabilityStatus: "auto" }).success,
		false,
	);
});

Deno.test("presence: synced with no calendar and no hours reads Available, never nothing", () => {
	const r = effectivePresence(doc(), null, NOW);
	assertEquals(r?.tone, "available");
	assertEquals(r?.source, "default");
});

Deno.test("presence: an older read without the flag counts as synced", () => {
	const parsed = PresenceDocumentSchema.parse({
		availabilityStatus: "busy",
		availabilityNote: null,
		availabilityUntil: null,
		calendarNow: null,
	});
	assertEquals(parsed.autoFromCalendar, true);
	assertEquals(syncsWithCalendar(undefined), true);
});

Deno.test("presence: synced, the calendar then the hours decide; outside hours reads Not working", () => {
	const busy = doc({ calendarNow: { state: "busy", until: LATER } });
	assertEquals(effectivePresence(busy, null, NOW)?.tone, "busy");
	assertEquals(effectivePresence(busy, null, NOW)?.source, "calendar");
	const ended = doc({ calendarNow: { state: "busy", until: EARLIER } });
	assertEquals(effectivePresence(ended, null, NOW)?.source, "default");
	const away = effectivePresence(doc(), { tone: "away", next: "Back Mon 9:00 AM" }, NOW);
	assertEquals(away?.tone, "not_working");
	assertEquals(away?.source, "hours");
});

Deno.test("presence: a status with a clear time stands over the sync until it lapses", () => {
	const focus = doc({
		availabilityStatus: "focus",
		availabilityUntil: LATER,
		availabilityNote: "Deep work",
	});
	assertEquals(manualStatusStands(focus, NOW), true);
	const r = effectivePresence(focus, { tone: "available", next: null }, NOW);
	assertEquals([r?.tone, r?.source, r?.note], ["focus", "manual", "Deep work"]);
	const lapsed = doc({
		availabilityStatus: "focus",
		availabilityUntil: EARLIER,
		availabilityNote: "Deep work",
	});
	const after = effectivePresence(lapsed, null, NOW);
	assertEquals([after?.tone, after?.source, after?.note], ["available", "default", null]);
});

Deno.test("presence: with the sync on, a status with no clear time is only the last pick", () => {
	const last = doc({ availabilityStatus: "busy" });
	assertEquals(manualStatusStands(last, NOW), false);
	assertEquals(effectivePresence(last, null, NOW)?.tone, "available");
});

Deno.test("presence: with the sync off, the status stands; lapsed, it reads Available", () => {
	const off = doc({
		availabilityStatus: "not_working",
		autoFromCalendar: false,
		calendarNow: { state: "busy", until: LATER },
	});
	assertEquals(effectivePresence(off, { tone: "available", next: null }, NOW)?.tone, "not_working");
	const lapsed = doc({
		availabilityStatus: "busy",
		availabilityUntil: EARLIER,
		autoFromCalendar: false,
	});
	const r = effectivePresence(lapsed, { tone: "busy", next: null }, NOW);
	assertEquals([r?.tone, r?.source], ["available", "default"]);
});

Deno.test("presence: someone else's hidden status draws no dot", () => {
	assertEquals(effectivePresence(null, null, NOW), null);
});

Deno.test("presence: the write takes the sync switch on its own", () => {
	assertEquals(SetPresenceInputSchema.safeParse({ autoFromCalendar: false }).success, true);
	assertEquals(SetPresenceInputSchema.safeParse({ availabilityStatus: "auto" }).success, false);
	assertEquals(SetPresenceInputSchema.safeParse({}).success, false);
});
