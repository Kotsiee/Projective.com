import { assertEquals, assertRejects } from "@std/assert";
import type { CalendarEvent, CalendarPage } from "@projective/types/scheduling";
import { CalendarPageSchema } from "@projective/types/scheduling";
import {
	entityProjectIds,
	mapPooled,
	mergeEntityCalendar,
	projectEntityPage,
	seatEntityEvent,
	seatEntityEvents,
} from "./entity-calendar.ts";

/**
 * The entity calendar's pure half (Decision #308): which projects a team's or business's console
 * Calendar reads, and how their pages fold into the one page the console draws.
 */

// #region Fixtures
const NOW = Date.UTC(2026, 9, 20, 9);
const META = { ref: "northwind", title: "Northwind", timezone: "Europe/London", now: NOW };

function ev(id: string, start: number, extra: Partial<CalendarEvent> = {}): CalendarEvent {
	return { id, title: id, kind: "sync", start, end: start + 1_800_000, ...extra };
}

function page(projectId: string, events: CalendarEvent[], viewerIsClient = false): CalendarPage {
	return {
		scope: "project",
		projectId,
		channelId: null,
		title: `Project ${projectId}`,
		timezone: "Europe/London",
		viewerIsClient,
		canCreate: true,
		events,
		now: NOW,
	};
}
// #endregion

// #region entityProjectIds
Deno.test("entityProjectIds: trims, drops blanks and case-insensitive duplicates, keeps order", () => {
	assertEquals(
		entityProjectIds([" prj-a ", "prj-b", "", "PRJ-A", "prj-c", "prj-b"]),
		["prj-a", "prj-b", "prj-c"],
	);
});

Deno.test("entityProjectIds: caps the read", () => {
	assertEquals(entityProjectIds(["prj-a", "prj-b", "prj-c"], 2), ["prj-a", "prj-b"]);
});
// #endregion

// #region mapPooled
Deno.test("mapPooled: answers in input order with at most `limit` in flight", async () => {
	let inFlight = 0;
	let peak = 0;
	const out = await mapPooled([30, 10, 20, 0, 5], 2, async (ms) => {
		inFlight++;
		peak = Math.max(peak, inFlight);
		await new Promise((r) => setTimeout(r, ms));
		inFlight--;
		return ms * 2;
	});
	assertEquals(out, [60, 20, 40, 0, 10]);
	assertEquals(peak, 2);
});

Deno.test("mapPooled: an empty list reads nothing", async () => {
	assertEquals(await mapPooled([], 4, () => Promise.reject(new Error("read"))), []);
});

Deno.test("mapPooled: one failed read fails the whole map", async () => {
	await assertRejects(() =>
		mapPooled(["a", "b"], 2, (x) => x === "b" ? Promise.reject(new Error("b")) : Promise.resolve(x))
	);
});
// #endregion

// #region mergeEntityCalendar
Deno.test("mergeEntityCalendar: unions, sorts by start, keeps each event once", () => {
	const merged = mergeEntityCalendar([
		page("prj-a", [ev("m2", NOW + 2), ev("due-1", NOW)]),
		page("prj-b", [ev("m1", NOW + 1), ev("m2", NOW + 2)]),
	], META);
	assertEquals(merged.events.map((e) => e.id), ["due-1", "m1", "m2"]);
	assertEquals(merged.events.find((e) => e.id === "m2")?.projectId, "prj-a");
});

Deno.test("mergeEntityCalendar: stamps each event's project, link and project-led meta", () => {
	const merged = mergeEntityCalendar([
		page("prj-a", [
			ev("due-s", NOW, { kind: "deadline", meta: "Stage deadline", href: "/projects/prj-a/stg-x" }),
			ev("meet", NOW + 1),
		]),
	], META);
	const [due, meet] = merged.events;
	assertEquals(due.projectId, "prj-a");
	assertEquals(due.href, "/projects/prj-a/stg-x");
	assertEquals(due.meta, "Project prj-a · Stage deadline");
	assertEquals(meet.href, "/projects/prj-a/calendar");
	assertEquals(meet.meta, "Project prj-a");
});

Deno.test("mergeEntityCalendar: an entity page, read-only, valid against the SSOT", () => {
	const merged = mergeEntityCalendar([page("prj-a", [ev("m", NOW)])], META);
	assertEquals(merged.scope, "entity");
	assertEquals(merged.projectId, "northwind");
	assertEquals(merged.channelId, null);
	assertEquals(merged.canCreate, false);
	assertEquals(merged.timezone, "Europe/London");
	assertEquals(merged.now, NOW);
	assertEquals(CalendarPageSchema.safeParse(merged).success, true);
});

Deno.test("mergeEntityCalendar: the viewer is the client only of a page of client-side projects", () => {
	assertEquals(mergeEntityCalendar([], META).viewerIsClient, false);
	assertEquals(
		mergeEntityCalendar([page("prj-a", [], true), page("prj-b", [], true)], META).viewerIsClient,
		true,
	);
	assertEquals(
		mergeEntityCalendar([page("prj-a", [], true), page("prj-b", [], false)], META).viewerIsClient,
		false,
	);
});

Deno.test("mergeEntityCalendar: no visible project is an empty calendar, not a missing one", () => {
	const merged = mergeEntityCalendar([], META);
	assertEquals(merged.events, []);
	assertEquals(CalendarPageSchema.safeParse(merged).success, true);
});

Deno.test("mergeEntityCalendar: an over-long project title is clamped into the meta bound", () => {
	const long = {
		...page("prj-a", [ev("m", NOW, { meta: "x".repeat(150) })]),
		title: "T".repeat(150),
	};
	const merged = mergeEntityCalendar([long], META);
	assertEquals(merged.events[0].meta!.length, 160);
	assertEquals(CalendarPageSchema.safeParse(merged).success, true);
});
// #endregion

// #region The entity's own entries (Decision #725)
Deno.test("mergeEntityCalendar: the entity's own entries stay its own, beside its projects'", () => {
	const own = seatEntityEvent(ev("retro", NOW + 3_600_000, { meta: "Fortnightly" }), true);
	const merged = mergeEntityCalendar([page("prj-a", [ev("m", NOW)])], META, [own]);
	assertEquals(merged.events.map((e) => e.id), ["m", "retro"]);
	const retro = merged.events[1];
	assertEquals([retro.projectId, retro.href, retro.meta], [undefined, undefined, "Fortnightly"]);
	assertEquals([retro.viewerIsMember, retro.viewerIsHost], [true, true]);
	assertEquals(CalendarPageSchema.safeParse(merged).success, true);
});

Deno.test("mergeEntityCalendar: an id the entity's own list carries is never doubled by a project's", () => {
	const merged = mergeEntityCalendar([page("prj-a", [ev("x", NOW)])], META, [ev("x", NOW)]);
	assertEquals(merged.events.length, 1);
	assertEquals(merged.events[0].projectId, undefined);
});

Deno.test("mergeEntityCalendar: canCreate is the reader's to say, and a page with no owner says no", () => {
	assertEquals(mergeEntityCalendar([], { ...META, canCreate: true }).canCreate, true);
	assertEquals(mergeEntityCalendar([], { ...META, canCreate: false }).canCreate, false);
	assertEquals(mergeEntityCalendar([page("prj-a", [])], META).canCreate, false);
});

Deno.test("seatEntityEvent: every member is a party; only a manager hosts, whoever made it", () => {
	const made = ev("retro", NOW, { viewerIsHost: true, canEmailGuests: true });
	const member = seatEntityEvent(made, false);
	assertEquals([member.viewerIsMember, member.viewerIsHost, member.canEmailGuests], [
		true,
		false,
		undefined,
	]);
	const manager = seatEntityEvent(ev("retro", NOW, { viewerIsHost: false }), true);
	assertEquals([manager.viewerIsMember, manager.viewerIsHost], [true, true]);
});

Deno.test("seatEntityEvents: only a row with no engagement on a seated schedule is seated", () => {
	const rows = new Map([
		["own", { schedule_id: "team-s", project_id: null }],
		["mine", { schedule_id: "my-s", project_id: null }],
		["work", { schedule_id: "team-s", project_id: "p1" }],
	]);
	const out = seatEntityEvents(
		[ev("own", NOW), ev("mine", NOW, { viewerIsHost: true }), ev("work", NOW)],
		rows,
		new Map([["team-s", false]]),
	);
	assertEquals(out.map((e) => [e.id, e.viewerIsMember ?? null, e.viewerIsHost ?? null]), [
		["own", true, false],
		["mine", null, true],
		["work", null, null],
	]);
	assertEquals(seatEntityEvents([ev("own", NOW)], rows, new Map()), [ev("own", NOW)]);
});
// #endregion

// #region projectEntityPage
Deno.test("projectEntityPage: a deadline the reader is no party to keeps its project, nothing more", () => {
	const deadline = ev("due-1", NOW, {
		kind: "deadline",
		meta: "Stage deadline",
		href: "/projects/p1/stg-1",
		organiser: { name: "Priya", avatar: null, handle: "priya" },
	});
	const merged = mergeEntityCalendar([page("p1", [deadline])], META);
	const out = projectEntityPage(merged, { authenticated: true, handle: "ines" });
	assertEquals(out.events[0].projectId, "p1");
	assertEquals(out.events[0].href, "/projects/p1/stg-1");
	assertEquals(out.events[0].organiser, undefined);
});

Deno.test("projectEntityPage: a party's event and the entity's own entries pass as they are", () => {
	const mine = ev("m", NOW, { viewerIsHost: true, description: "Agenda" });
	const own = seatEntityEvent(ev("own", NOW + 1), true);
	const merged = mergeEntityCalendar([page("p1", [mine])], META, [own]);
	const out = projectEntityPage(merged, { authenticated: true, handle: "ines" });
	assertEquals(out.events.map((e) => [e.id, e.projectId ?? null]), [["m", "p1"], ["own", null]]);
	assertEquals(out.events[0].description, "Agenda");
});

Deno.test("projectEntityPage: a guest is cut to the public fields, the project still named", () => {
	const merged = mergeEntityCalendar([page("p1", [ev("m", NOW, { viewerIsHost: true })])], META);
	const out = projectEntityPage(merged, { authenticated: false, handle: null });
	assertEquals(out.events[0].projectId, "p1");
	assertEquals(out.events[0].viewerIsHost, undefined);
});
// #endregion
