import { assertEquals } from "@std/assert";
import type { CalendarEvent } from "@projective/types/scheduling";
import { test } from "@projective/testing";
import type { MenuItem } from "@ui/types/mod.ts";
import { type CalendarAreaInput, calendarAreaMenu, eventMenu } from "./event-menu.ts";
import { duplicateSeed, eventDetailsText } from "./event-details.ts";

const EVENT: CalendarEvent = {
	id: "ev-1",
	title: "Studio time",
	kind: "sync",
	start: Date.parse("2026-11-16T10:00:00.000Z"),
	end: Date.parse("2026-11-16T11:30:00.000Z"),
	location: "Studio 2",
	routineId: "r-1",
	accent: "teal",
	recurrenceRule: "FREQ=WEEKLY",
};

const keys = (rows: readonly MenuItem[]) => rows.map((r) => r.separator ? "—" : r.key ?? r.label);
const noop = () => {};

test("an entry's menu lists only what its surface can honour", () => {
	assertEquals(keys(eventMenu(EVENT, { open: noop, href: "/calendar?event=ev-1" })), [
		"open",
		"—",
		"link-copy",
	]);
	assertEquals(
		keys(eventMenu(EVENT, {
			open: noop,
			edit: noop,
			duplicate: noop,
			projectHref: "/projects/prj-a",
			organise: [{ key: "colour", label: "Colour" }],
			href: "/calendar?event=ev-1",
			copyDetails: noop,
			remove: noop,
		})),
		[
			"open",
			"edit",
			"duplicate",
			"project",
			"—",
			"colour",
			"—",
			"link-copy",
			"copy-details",
			"—",
			"delete",
		],
	);
});

const AREA: CalendarAreaInput = { create: [], view: "week", onView: noop, lane: [] };

test("the empty-area menu ticks the view on screen and switches to another", () => {
	const seen: string[] = [];
	const [view] = calendarAreaMenu({ ...AREA, onView: (v) => seen.push(v) });
	assertEquals(view.items?.filter((r) => r.checked).map((r) => r.key), ["week"]);
	const month = view.items?.find((r) => r.key === "month");
	month?.command?.({ originalEvent: new Event("click"), item: month });
	assertEquals(seen, ["month"]);
});

test("the calendars are offered only where there is more than one to choose between", () => {
	const one = [{ value: "projective", label: "Projective" }];
	const two = [...one, { value: "google", label: "Google Calendar" }];
	const rows = (options: typeof one) =>
		calendarAreaMenu({
			...AREA,
			calendars: { options, shown: ["projective"], onToggle: noop },
			availabilityHref: "/calendar?view=availability",
		});
	assertEquals(keys(rows(one)), ["choice:View", "availability"]);
	const [filter] = rows(two);
	assertEquals(filter.label, "Calendars");
	assertEquals(filter.items?.map((r) => r.checked), [true, false]);
});

test("a copied entry reads as its title, when, where and its address", () => {
	assertEquals(
		eventDetailsText(EVENT, "UTC", "https://x.test/calendar?event=ev-1").split("\n"),
		[
			"Studio time",
			"Monday, November 16, 2026, 10:00 AM – 11:30 AM (UTC)",
			"Studio 2",
			"https://x.test/calendar?event=ev-1",
		],
	);
	const DAY = 86_400_000;
	const start = Date.parse("2026-11-16T00:00:00.000Z");
	assertEquals(
		eventDetailsText(
			{ ...EVENT, title: "", location: undefined, allDay: true, start, end: start + 2 * DAY },
			"UTC",
			"",
		),
		"Untitled\nMonday, November 16, 2026 – Tuesday, November 17, 2026",
	);
});

test("a duplicate keeps the entry's place and routine, and never its series", () => {
	const seed = duplicateSeed(EVENT);
	assertEquals(seed.location, "Studio 2");
	assertEquals(seed.routineId, "r-1");
	assertEquals("recurrenceRule" in seed, false);
	assertEquals("id" in seed, false);
});
