import { assertEquals } from "@std/assert";
import type { CalendarEvent } from "@projective/types/scheduling";
import {
	effectiveAuthoring,
	entityKindOf,
	entityRowActions,
	entriesOnDay,
	entryLinkOf,
	entryStatusOf,
	groupByProject,
	kindGroupsOnPage,
	OWN_GROUP,
	projectHrefOf,
	projectsOnPage,
} from "./entity-agenda.ts";

const H = 3_600_000;

function entry(id: string, more: Partial<CalendarEvent> = {}): CalendarEvent {
	return { id, title: id, kind: "sync", start: 10 * H, end: 11 * H, ...more };
}

const SCOPE = {
	name: "Atelier Nova",
	projects: [{ id: "prj-a", title: "Monarch" }, { id: "prj-b", title: "Halcyon" }],
};

Deno.test("entityKindOf: deadlines, milestones and points in time are dates; spans are sessions", () => {
	assertEquals(entityKindOf(entry("d", { kind: "deadline" })), "dates");
	assertEquals(entityKindOf(entry("m", { kind: "milestone" })), "dates");
	assertEquals(entityKindOf(entry("r", { kind: "general", end: 10 * H })), "dates");
	assertEquals(entityKindOf(entry("s", { kind: "session" })), "sessions");
	assertEquals(entityKindOf(entry("g", { kind: "general" })), "sessions");
});

Deno.test("kindGroupsOnPage offers only the kinds present, dates first", () => {
	assertEquals(kindGroupsOnPage([entry("s")]), ["sessions"]);
	assertEquals(kindGroupsOnPage([entry("s"), entry("d", { kind: "deadline" })]), [
		"dates",
		"sessions",
	]);
});

Deno.test("groupByProject leads with the entity's own entries and keeps row order", () => {
	const rows = [
		entry("1", { projectId: "prj-b" }),
		entry("2"),
		entry("3", { projectId: "prj-a" }),
		entry("4", { projectId: "prj-b" }),
	];
	const groups = groupByProject(rows, SCOPE);
	assertEquals(groups.map((g) => [g.key, g.label, g.rows.map((r) => r.id)]), [
		[OWN_GROUP, "Atelier Nova", ["2"]],
		["prj-b", "Halcyon", ["1", "4"]],
		["prj-a", "Monarch", ["3"]],
	]);
});

Deno.test("projectsOnPage lists what is on the page, own first, then the scope's order", () => {
	const events = [
		entry("1", { projectId: "prj-b" }),
		entry("2", { projectId: "prj-x" }),
		entry("3"),
	];
	assertEquals(projectsOnPage(events, SCOPE), [
		{ value: OWN_GROUP, label: "Atelier Nova" },
		{ value: "prj-b", label: "Halcyon" },
		{ value: "prj-x", label: "Project" },
	]);
});

Deno.test("entryStatusOf: overdue deadlines, tentative dates, cancelled anything; sessions say nothing", () => {
	const now = 12 * H;
	assertEquals(entryStatusOf(entry("d", { kind: "deadline", start: 11 * H, end: 11 * H }), now), {
		label: "Overdue",
		severity: "danger",
	});
	assertEquals(
		entryStatusOf(entry("d", { kind: "deadline", start: 13 * H, end: 13 * H }), now),
		null,
	);
	assertEquals(
		entryStatusOf(
			entry("m", { kind: "milestone", start: 13 * H, end: 13 * H, status: "tentative" }),
			now,
		),
		{ label: "Tentative", severity: "warning" },
	);
	assertEquals(entryStatusOf(entry("s", { status: "cancelled" }), now)?.label, "Cancelled");
	assertEquals(entryStatusOf(entry("s", { start: 1 * H, end: 2 * H }), now), null);
});

Deno.test("entityRowActions: authoring rows only on the entity's own entries its manager hosts", () => {
	const own = entry("o", { viewerIsMember: true, viewerIsHost: true });
	assertEquals(entityRowActions(own, true), ["view", "edit", "copy", "delete"]);
	assertEquals(entityRowActions(own, false), ["view", "copy"]);
	assertEquals(entityRowActions(entry("p", { projectId: "prj-a", viewerIsHost: true }), true), [
		"view",
		"project",
		"copy",
	]);
	assertEquals(entityRowActions(entry("m", { viewerIsMember: true }), true), ["view", "copy"]);
});

Deno.test("effectiveAuthoring: the dev axis overrides the real capability both ways", () => {
	assertEquals(effectiveAuthoring(false, "manager"), true);
	assertEquals(effectiveAuthoring(true, "member"), false);
	assertEquals(effectiveAuthoring(true, "auto"), true);
	assertEquals(effectiveAuthoring(false, undefined), false);
});

Deno.test("projectHrefOf and entryLinkOf build the addresses the menu opens and copies", () => {
	assertEquals(projectHrefOf({ projectId: "prj-a" }), "/projects/prj-a");
	assertEquals(projectHrefOf({}), null);
	assertEquals(entryLinkOf("/teams/nova/calendar", "abc"), "/teams/nova/calendar?event=abc");
});

Deno.test("entriesOnDay keeps spans touching the day and points inside it, in start order", () => {
	const day = [24 * H, 48 * H] as const;
	const rows = [
		entry("late", { start: 30 * H, end: 31 * H }),
		entry("over", { start: 20 * H, end: 26 * H }),
		entry("point", { start: 25 * H, end: 25 * H }),
		entry("before", { start: 10 * H, end: 24 * H }),
		entry("after", { start: 48 * H, end: 49 * H }),
	];
	assertEquals(entriesOnDay(rows, day[0], day[1]).map((e) => e.id), ["over", "point", "late"]);
});
