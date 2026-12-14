import { assert, assertEquals } from "@std/assert";
import type {
	AvailabilityRuleDraft,
	BookableSlot,
	IsoDate,
	SlotGrid,
	SlotPreview,
} from "@projective/types/scheduling";
import type { Preset as SchedulerPreset } from "@ui/calendar/islands/availability-scheduler/types.ts";
import {
	previewAskOf,
	previewDays,
	previewSummary,
	previewWindow,
	shownPreview,
	slotMarksOf,
} from "./availability-preview.ts";
import { test } from "@projective/testing";

/**
 * availability-preview_test — the pure half of "Preview bookable slots" (Decision #702): which week a
 * page state asks about, what it never asks, and how one answer becomes marks, a line and a list.
 */

// #region Fixtures
const TZ = "Europe/London";
/** Wednesday 4 March 2026, 12:00 GMT — the week the grid shows starts Monday 2 March. */
const WEDNESDAY = Date.parse("2026-03-04T12:00:00Z");
const MONDAY = Date.parse("2026-03-02T00:00:00Z");
const at = (iso: string) => Date.parse(iso);

function rule(over: Partial<AvailabilityRuleDraft> = {}): AvailabilityRuleDraft {
	return {
		id: "r1",
		effect: "add",
		pattern: { type: "weekly", days: [1, 2, 3, 4, 5], interval: 1 },
		condition: { unlessWeekdays: [] },
		bands: [{ start: 540, end: 1020 }],
		startsOn: "2026-01-05" as IsoDate,
		endsOn: null,
		priority: 50,
		label: "",
		active: true,
		fee: null,
		colorToken: null,
		...over,
	};
}

function preset(over: Partial<SchedulerPreset> = {}): SchedulerPreset {
	return {
		id: "5c4d7a10-0000-4000-8000-0000000000d1",
		name: "Weekdays",
		description: "",
		timezone: TZ,
		isDefault: true,
		scope: "library",
		blueprintId: null,
		rules: [rule()],
		archivedAt: null,
		...over,
	};
}

function slot(
	id: string,
	start: string,
	minutes: number,
	over: Partial<BookableSlot> = {},
): BookableSlot {
	const startsAt = at(start);
	return {
		id,
		startsAt,
		endsAt: startsAt + minutes * 60_000,
		available: true,
		reason: null,
		seatsRemaining: null,
		...over,
	};
}

function day(key: string, startsAt: number) {
	const d = new Date(startsAt);
	return {
		key,
		startsAt,
		dayOfMonth: d.getUTCDate(),
		weekday: d.getUTCDay(),
		month: d.getUTCMonth(),
		year: d.getUTCFullYear(),
		isToday: false,
		openCount: 0,
		totalCount: 0,
	};
}

function answer(
	slots: Record<string, BookableSlot[]>,
	over: Partial<SlotPreview> = {},
): SlotPreview {
	const grid: SlotGrid = {
		purpose: "discovery_call",
		subjectId: "discovery-call",
		providerTimezone: TZ,
		viewerTimezone: TZ,
		durationMinutes: 20,
		sessionCount: 1,
		days: [
			day("2026-03-03", at("2026-03-03T00:00:00Z")),
			day("2026-03-04", at("2026-03-04T00:00:00Z")),
		],
		slots,
		bands: {},
		windowStart: MONDAY,
		windowEnd: MONDAY + 45 * 86_400_000,
		closed: false,
		closedReason: null,
	};
	return {
		options: [
			{ key: "call:courtesy", booker: { kind: "call", callType: "courtesy" }, label: "Free call" },
			{ key: "call:paid", booker: { kind: "call", callType: "paid" }, label: "Paid call" },
		],
		chosen: "call:courtesy",
		grid,
		note: null,
		...over,
	};
}

const WEEK = {
	"2026-03-03": [
		slot("a", "2026-03-03T09:00:00Z", 20),
		slot("b", "2026-03-03T09:30:00Z", 20, { available: false, reason: "taken" }),
		// Too soon is a fact about the clock, not the template: it is not drawn.
		slot("c", "2026-03-03T08:00:00Z", 20, { available: false, reason: "inside_minimum_notice" }),
	],
	"2026-03-04": [slot("d", "2026-03-04T14:00:00Z", 20)],
};
// #endregion

// #region Asking
test("previewWindow: the grid's own Monday-first week around the focus", () => {
	assertEquals(previewWindow(WEDNESDAY, TZ), { from: MONDAY, days: 7 });
	// Sunday still belongs to the week that began the Monday before.
	assertEquals(previewWindow(at("2026-03-08T20:00:00Z"), TZ), { from: MONDAY, days: 7 });
});

test("previewAskOf: the unsaved template as Save sends it, for the focused week", () => {
	const draft = preset({
		rules: [rule(), rule({ id: "r2", pattern: { type: "weekly", days: [6], interval: 1 } })],
	});
	const ask = previewAskOf(true, draft, "week", WEDNESDAY, { kind: "call", callType: "paid" });
	assert(ask.kind === "ask");
	assertEquals(ask.input.from, MONDAY);
	assertEquals(ask.input.days, 7);
	assertEquals(ask.input.timezone, TZ);
	assertEquals(ask.input.booker, { kind: "call", callType: "paid" });
	assertEquals(ask.input.draft.rules.map((r) => r.id), ["r1", "r2"]);
	assertEquals(ask.input.draft.isDefault, true);
	// The Day view reads the same week it scrolls through.
	assertEquals(previewAskOf(true, draft, "day", WEDNESDAY, null), {
		...ask,
		input: { ...ask.input, booker: null },
	});
});

test("previewAskOf: off, nothing open, or Month asks nothing and says nothing", () => {
	assertEquals(previewAskOf(false, preset(), "week", WEDNESDAY, null), {
		kind: "skip",
		reason: null,
	});
	assertEquals(previewAskOf(true, null, "week", WEDNESDAY, null), { kind: "skip", reason: null });
	assertEquals(previewAskOf(true, preset(), "month", WEDNESDAY, null), {
		kind: "skip",
		reason: null,
	});
});

test("previewAskOf: a template Save would refuse is not previewed; Save's reason is the answer", () => {
	const ask = previewAskOf(true, preset({ name: "   " }), "week", WEDNESDAY, null);
	assert(ask.kind === "skip" && typeof ask.reason === "string" && ask.reason.length > 0);
});
// #endregion

// #region Answering
test("slotMarksOf: open and held slots are marked; a slot refused by the clock is not", () => {
	assertEquals(slotMarksOf(answer(WEEK)), [
		{ start: at("2026-03-03T09:00:00Z"), end: at("2026-03-03T09:20:00Z"), open: true },
		{ start: at("2026-03-03T09:30:00Z"), end: at("2026-03-03T09:50:00Z"), open: false },
		{ start: at("2026-03-04T14:00:00Z"), end: at("2026-03-04T14:20:00Z"), open: true },
	]);
	assertEquals(slotMarksOf(null), []);
	assertEquals(slotMarksOf(answer({}, { grid: null })), []);
});

test("previewSummary: the booker's counts, with the server's caveat kept", () => {
	assertEquals(
		previewSummary({ status: "ready", preview: answer(WEEK) }),
		"Free call: 2 open slots, 1 held this week",
	);
	assertEquals(
		previewSummary({
			status: "ready",
			preview: answer(WEEK, { note: "Calls book your weekly hours only." }),
		}),
		"Free call: 2 open slots, 1 held this week. Calls book your weekly hours only.",
	);
	assertEquals(
		previewSummary({
			status: "ready",
			preview: answer({ "2026-03-04": [slot("d", "2026-03-04T14:00:00Z", 20)] }),
		}),
		"Free call: 1 open slot this week",
	);
});

test("previewSummary: no grid, a closed schedule, a failure and a first load each say why", () => {
	assertEquals(previewSummary({ status: "idle" }), "");
	assertEquals(
		previewSummary({
			status: "ready",
			preview: answer({}, { grid: null, chosen: null, note: "Nothing books this." }),
		}),
		"Nothing books this.",
	);
	const closed = answer({});
	assert(closed.grid);
	closed.grid.closed = true;
	closed.grid.closedReason = "Not taking bookings.";
	assertEquals(previewSummary({ status: "ready", preview: closed }), "Not taking bookings.");
	assertEquals(previewSummary({ status: "error", message: "Try again." }), "Try again.");
	assertEquals(previewSummary({ status: "loading", last: null }), "Finding slots…");
	// A reload keeps saying what is on screen until the new answer lands.
	assertEquals(
		previewSummary({ status: "loading", last: answer(WEEK) }),
		"Free call: 2 open slots, 1 held this week",
	);
	assertEquals(shownPreview({ status: "error", message: "x" }), null);
});

test("previewDays: the marks as days of times in the template's zone, held ones named", () => {
	assertEquals(previewDays(answer(WEEK), TZ), [
		{
			key: "2026-03-03",
			label: "Tuesday 3 March",
			times: [{ id: "a", text: "09:00–09:20" }, { id: "b", text: "09:30–09:50 (held)" }],
		},
		{ key: "2026-03-04", label: "Wednesday 4 March", times: [{ id: "d", text: "14:00–14:20" }] },
	]);
	assertEquals(previewDays(null, TZ), []);
});
// #endregion
