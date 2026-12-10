import { assert, assertEquals } from "@std/assert";
import { dateInZone, type IsoDate, wallClockInZone } from "./civil.ts";
import {
	daysBetween,
	planDetach,
	planFirstCadence,
	planSeriesEdit,
	type SeriesPlan,
	type SeriesRefusal,
	type SeriesState,
	shiftRule,
} from "./series-edit.ts";

/** A civil date, as the planner takes one. */
const d = (date: string) => date as IsoDate;
const UTC = "UTC";
const LONDON = "Europe/London";
const H = 3_600_000;
const D = 24 * H;
/** Wednesday 2 December 2026, 09:00 UTC. */
const WED = Date.UTC(2026, 11, 2, 9);

/** A weekly Wednesday series of `n` occurrences, ids `m` (the master), `c1`, `c2`… */
function weekly(n = 4, over: Partial<SeriesState> = {}): SeriesState {
	return {
		anchorId: "m",
		anchorStart: WED,
		anchorArchived: false,
		rule: `FREQ=WEEKLY;BYDAY=WE;WKST=MO;COUNT=${n}`,
		exdates: [],
		live: Array.from(
			{ length: n },
			(_, i) => ({ id: i === 0 ? "m" : `c${i}`, start: WED + i * 7 * D }),
		),
		gaps: [],
		...over,
	};
}

/** The plan as a stop, or a failed test. */
function stopped(plan: SeriesPlan | SeriesRefusal): Extract<SeriesPlan, { mode: "stop" }> {
	assert(!("message" in plan) && plan.mode === "stop", "not a stop");
	return plan as Extract<SeriesPlan, { mode: "stop" }>;
}

function series(plan: SeriesPlan | SeriesRefusal): Extract<SeriesPlan, { mode: "series" }> {
	assert(!("message" in plan), "message" in plan ? plan.message : "");
	assertEquals(plan.mode, "series");
	return plan as Extract<SeriesPlan, { mode: "series" }>;
}

const dates = (starts: number[], tz = UTC) => starts.map((s) => dateInZone(s, tz));

// #region Rules
Deno.test("a day's shift turns the weekdays, and the month day and UNTIL follow the anchor", () => {
	assertEquals(
		shiftRule("FREQ=WEEKLY;BYDAY=WE;WKST=MO", 1, d("2026-12-03")),
		"FREQ=WEEKLY;BYDAY=TH;WKST=MO",
	);
	assertEquals(
		shiftRule("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", 1, d("2026-12-08")),
		"FREQ=WEEKLY;BYDAY=TU,WE,TH,FR,SA",
	);
	assertEquals(shiftRule("FREQ=WEEKLY;BYDAY=SU", -1, d("2026-12-05")), "FREQ=WEEKLY;BYDAY=SA");
	assertEquals(
		shiftRule("FREQ=MONTHLY;BYMONTHDAY=9", 1, d("2026-12-10")),
		"FREQ=MONTHLY;BYMONTHDAY=10",
	);
	assertEquals(
		shiftRule("FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=31", 1, d("2027-01-01")),
		"FREQ=YEARLY;BYMONTH=1;BYMONTHDAY=1",
	);
	assertEquals(
		shiftRule("FREQ=DAILY;UNTIL=20261231", 2, d("2026-12-04")),
		"FREQ=DAILY;UNTIL=20270102",
	);
	assertEquals(shiftRule("FREQ=MONTHLY;BYDAY=2TU", 1, d("2026-12-09")), "FREQ=MONTHLY;BYDAY=2TU");
	assertEquals(shiftRule("FREQ=WEEKLY;BYDAY=WE", 0, d("2026-12-02")), "FREQ=WEEKLY;BYDAY=WE");
	assertEquals(daysBetween(d("2026-12-30"), d("2027-01-02")), 3);
	assertEquals(daysBetween(d("2026-12-02"), d("2026-11-30")), -2);
});
// #endregion

// #region The whole series
Deno.test("an edit that moves nothing keeps every row on its own slot", () => {
	const plan = series(
		planSeriesEdit(weekly(), {
			id: "c2",
			was: WED + 14 * D,
			start: WED + 14 * D,
			end: WED + 14 * D + H,
		}, UTC),
	);
	assertEquals(plan.keep.map((s) => s.id), ["m", "c1", "c2", "c3"]);
	assertEquals(plan.keep.map((s) => s.start), [0, 1, 2, 3].map((i) => WED + i * 7 * D));
	assertEquals(plan.keep.every((s) => s.end - s.start === H), true);
	assertEquals([plan.archive, plan.unlink, plan.insert], [[], [], []]);
	assertEquals(plan.rule, "FREQ=WEEKLY;BYDAY=WE;WKST=MO;COUNT=4");
});

Deno.test("a later time and a longer span on one occurrence reach every occurrence", () => {
	const at = WED + 7 * D;
	const plan = series(
		planSeriesEdit(weekly(), { id: "c1", was: at, start: at + H, end: at + 3 * H }, UTC),
	);
	assertEquals(plan.keep.map((s) => s.id), ["m", "c1", "c2", "c3"]);
	assertEquals(plan.keep.map((s) => s.start), [0, 1, 2, 3].map((i) => WED + i * 7 * D + H));
	assertEquals(plan.keep.every((s) => s.end - s.start === 2 * H), true);
	assertEquals(plan.insert, []);
});

Deno.test("a day moved on one occurrence moves the series and its rule by that day, ids and gaps with it", () => {
	const at = WED + 7 * D;
	const state = weekly(4, {
		exdates: [d("2026-12-16")],
		live: weekly().live.filter((r) => r.id !== "c2"),
	});
	const plan = series(
		planSeriesEdit(state, { id: "c1", was: at, start: at + D, end: at + D + H }, UTC),
	);
	assertEquals(plan.rule, "FREQ=WEEKLY;BYDAY=TH;WKST=MO;COUNT=4");
	assertEquals(plan.exdates, [d("2026-12-17")]);
	assertEquals(plan.keep.map((s) => [s.id, dateInZone(s.start, UTC)]), [
		["m", d("2026-12-03")],
		["c1", d("2026-12-10")],
		["c3", d("2026-12-24")],
	]);
	assertEquals([plan.archive, plan.insert], [[], []]);
});

Deno.test("a rule that lays more occurrences fills the new slots; one that lays fewer takes rows off", () => {
	const more = series(
		planSeriesEdit(weekly(), {
			id: "m",
			was: WED,
			start: WED,
			end: WED + H,
			rule: "FREQ=DAILY;COUNT=6",
		}, UTC),
	);
	assertEquals(more.keep.map((s) => s.id), ["m", "c1", "c2", "c3"]);
	assertEquals(dates(more.keep.map((s) => s.start)), [
		d("2026-12-02"),
		d("2026-12-03"),
		d("2026-12-04"),
		d("2026-12-05"),
	]);
	assertEquals(dates(more.insert.map((s) => s.start)), [d("2026-12-06"), d("2026-12-07")]);

	const fewer = series(
		planSeriesEdit(weekly(), {
			id: "c1",
			was: WED + 7 * D,
			start: WED + 7 * D,
			end: WED + 7 * D + H,
			rule: "FREQ=WEEKLY;BYDAY=WE;WKST=MO;COUNT=2",
		}, UTC),
	);
	assertEquals(fewer.keep.map((s) => s.id), ["m", "c1"]);
	assertEquals(fewer.archive, ["c2", "c3"]);
	assertEquals(fewer.unlink, ["c2", "c3"]);
	assertEquals(fewer.insert, []);
});

Deno.test("an occurrence taken off on its own stays off, as a date, through a series edit", () => {
	const state = weekly(4, {
		live: weekly().live.filter((r) => r.id !== "c2"),
		gaps: [{ id: "c2", start: WED + 14 * D }],
		exdates: [d("2026-12-23")],
	});
	const plan = series(
		planSeriesEdit(state, { id: "m", was: WED, start: WED + H, end: WED + 2 * H }, UTC),
	);
	assertEquals(plan.keep.map((s) => s.id), ["m", "c1"]);
	assertEquals(plan.exdates, [d("2026-12-16"), d("2026-12-23")]);
	assertEquals(plan.unlink, ["c3", "c2"]);
	assertEquals(plan.archive, ["c3"]);
	assertEquals(plan.insert, []);
});

Deno.test("a master taken off keeps DTSTART but lays nothing there", () => {
	const state = weekly(3, {
		anchorArchived: true,
		live: weekly(3).live.filter((r) => r.id !== "m"),
	});
	const plan = series(
		planSeriesEdit(
			state,
			{ id: "c1", was: WED + 7 * D, start: WED + 7 * D, end: WED + 7 * D + H },
			UTC,
		),
	);
	assertEquals(plan.keep.map((s) => [s.id, dateInZone(s.start, UTC)]), [
		["m", d("2026-12-02")],
		["c1", d("2026-12-09")],
		["c2", d("2026-12-16")],
	]);
	assertEquals(plan.insert, []);
});

Deno.test("a 09:00 series stays at 09:00 on the wall clock across the clocks going back", () => {
	const start = Date.UTC(2026, 9, 21, 8); // Wed 21 Oct 2026, 09:00 BST
	const state: SeriesState = {
		anchorId: "m",
		anchorStart: start,
		anchorArchived: false,
		rule: "FREQ=WEEKLY;BYDAY=WE;WKST=MO;COUNT=3",
		exdates: [],
		live: [{ id: "m", start }],
		gaps: [],
	};
	const plan = series(
		planSeriesEdit(state, { id: "m", was: start, start: start + H, end: start + 2 * H }, LONDON),
	);
	const times = [...plan.keep, ...plan.insert].map((s) => wallClockInZone(s.start, LONDON).minute);
	assertEquals(times, [600, 600, 600]);
	assertEquals(dates(plan.insert.map((s) => s.start), LONDON), [d("2026-10-28"), d("2026-11-04")]);
});

Deno.test("a whole-day series keeps whole days across a DST change", () => {
	const start = Date.UTC(2026, 9, 24, 23); // Sun 25 Oct 2026, 00:00 BST
	const plan = series(
		planFirstCadence({ id: "m", start, end: start + 25 * H }, "FREQ=DAILY;COUNT=2", LONDON, true),
	);
	const [next] = plan.insert;
	assertEquals(wallClockInZone(next.start, LONDON), { date: d("2026-10-26"), minute: 0 });
	assertEquals(wallClockInZone(next.end, LONDON), { date: d("2026-10-27"), minute: 0 });
});
// #endregion

// #region Stopping, detaching, starting
Deno.test("stopping from a later occurrence keeps it alone and takes the rest off", () => {
	const plan = stopped(
		planSeriesEdit(weekly(), {
			id: "c2",
			was: WED + 14 * D,
			start: WED + 14 * D,
			end: WED + 14 * D + H,
			rule: null,
		}, UTC),
	);
	assertEquals(plan.keep.id, "c2");
	assertEquals(plan.archive, ["m", "c1", "c3"]);
	assertEquals(plan.unlink, ["c2"]);
});

Deno.test("stopping from the master unlinks every occurrence, so the rule can come off", () => {
	const state = weekly(3, { gaps: [{ id: "g", start: WED + 21 * D }] });
	const plan = stopped(
		planSeriesEdit(state, { id: "m", was: WED, start: WED, end: WED + H, rule: null }, UTC),
	);
	assertEquals(plan.archive, ["c1", "c2"]);
	assertEquals(plan.unlink, ["c1", "c2", "g"]);
});

Deno.test("a detached occurrence leaves a gap on the date it held; the master leaves none", () => {
	const later = planDetach(weekly(), {
		id: "c1",
		was: WED + 7 * D,
		start: WED + 8 * D,
		end: WED + 8 * D + H,
	}, UTC);
	assertEquals(later.mode, "detach");
	assert(later.mode === "detach");
	assertEquals(later.exdates, [d("2026-12-09")]);
	assertEquals(later.keep, { id: "c1", start: WED + 8 * D, end: WED + 8 * D + H });

	const master = planDetach(weekly(), { id: "m", was: WED, start: WED, end: WED + H }, UTC);
	assert(master.mode === "detach");
	assertEquals(master.exdates, []);
});

Deno.test("a series edit after a detach never lays the detached date again", () => {
	const detached = planDetach(weekly(), {
		id: "c1",
		was: WED + 7 * D,
		start: WED + 7 * D,
		end: WED + 7 * D + H,
	}, UTC);
	assert(detached.mode === "detach");
	const after = weekly(4, {
		exdates: detached.exdates,
		live: weekly().live.filter((r) => r.id !== "c1"),
	});
	const plan = series(
		planSeriesEdit(after, {
			id: "m",
			was: WED,
			start: WED,
			end: WED + H,
			rule: "FREQ=WEEKLY;BYDAY=WE;WKST=MO;COUNT=6",
		}, UTC),
	);
	const laid = dates([...plan.keep, ...plan.insert].map((s) => s.start)).sort();
	assertEquals(laid.includes(d("2026-12-09")), false);
	assertEquals(laid, [
		d("2026-12-02"),
		d("2026-12-16"),
		d("2026-12-23"),
		d("2026-12-30"),
		d("2027-01-06"),
	]);
});

Deno.test("a first cadence lays the rule's later occurrences after the entry", () => {
	const plan = series(
		planFirstCadence({ id: "e", start: WED, end: WED + H }, "FREQ=DAILY;COUNT=3", UTC),
	);
	assertEquals(plan.keep, [{ id: "e", start: WED, end: WED + H }]);
	assertEquals(plan.insert, [{ start: WED + D, end: WED + D + H }, {
		start: WED + 2 * D,
		end: WED + 2 * D + H,
	}]);
	assertEquals(plan.rule, "FREQ=DAILY;COUNT=3");
});

Deno.test("an open-ended rule lays the batch cap and says it runs on", () => {
	const plan = series(planFirstCadence({ id: "e", start: WED, end: WED + H }, "FREQ=DAILY", UTC));
	assertEquals(plan.keep.length + plan.insert.length, 42);
	assertEquals(plan.clipped, true);
});

Deno.test("a rule the expansion refuses is refused, not laid", () => {
	const plan = planFirstCadence({ id: "e", start: WED, end: WED + H }, "FREQ=WEEKLY;COUNT=0", UTC);
	assert("message" in plan);
});
// #endregion
