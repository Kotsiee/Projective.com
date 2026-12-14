import { assertEquals } from "@std/assert";
import type { AvailabilityRule } from "@projective/types/scheduling";
import { nowShare, weekRows } from "./hours-week.ts";
import { test } from "@projective/testing";

const rule = (
	weekday: number,
	startMinute: number,
	endMinute: number,
): AvailabilityRule => ({ weekday, startMinute, endMinute } as AvailabilityRule);

test("the grid is seven rows, Monday first, with days off as no bands", () => {
	const rows = weekRows([rule(1, 540, 1050)], 1);
	assertEquals(rows.map((r) => r.day), ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
	assertEquals(rows[0].bands, [{ from: 37.5, to: 72.9 }]);
	assertEquals(rows[0].times, "9:00 AM – 5:30 PM");
	assertEquals(rows[0].today, true);
	assertEquals([rows[1].bands, rows[1].times, rows[1].today], [[], null, false]);
});

test("touching or overlapping bands merge; a lunch gap stays a gap; the words are the outer span", () => {
	const rows = weekRows([
		rule(2, 780, 1020),
		rule(2, 540, 720),
		rule(2, 1020, 1080),
		rule(2, 600, 700),
	], null);
	const tue = rows[1];
	assertEquals(tue.bands, [{ from: 37.5, to: 50 }, { from: 54.2, to: 75 }]);
	assertEquals(tue.times, "9:00 AM – 6:00 PM");
});

test("a rule that is not working hours, or ends before it starts, draws nothing", () => {
	const rows = weekRows([
		{ ...rule(3, 540, 600), kind: "blocked" } as unknown as AvailabilityRule,
		rule(3, 600, 540),
	], null);
	assertEquals(rows[2].bands, []);
});

test("now is a share of the day, clamped", () => {
	assertEquals([nowShare(0), nowShare(720), nowShare(2000)], [0, 50, 100]);
});
