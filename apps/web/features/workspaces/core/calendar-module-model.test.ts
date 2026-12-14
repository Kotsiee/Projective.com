import { assertEquals } from "@std/assert";
import type { TeamEngagement, WorkspaceProject } from "@projective/types/workspace";
import {
	entityAgendaPage,
	entityCalendarProjectIds,
	entityCalendarScope,
	entityCalendarView,
	entityEventTarget,
} from "./calendar-module-model.ts";
import { test } from "@projective/testing";

/** The Calendar module's pure decisions (Decision #308). */

function project(id: string): WorkspaceProject {
	return {
		id,
		title: id,
		href: `/projects/${id}`,
		counterparty: "Client",
		counterpartyAvatar: "",
		state: "active",
		statusLabel: "Active",
		progress: 0,
		due: null,
	};
}

function engagement(projectSlug: string): TeamEngagement {
	return {
		projectSlug,
		title: projectSlug,
		stageSlug: "stg-one",
		stageTitle: "One",
		assignmentStatus: "accepted",
		projectStatus: "active",
		assignees: [],
		stageWi: 0,
		stageCap: null,
	};
}

test("the calendar reads the detail's projects, then a team's engagement projects, each once", () => {
	assertEquals(
		entityCalendarProjectIds({
			projects: [project("prj-a"), project("prj-b")],
			engagements: [engagement("prj-b"), engagement("prj-c")],
		}),
		["prj-a", "prj-b", "prj-c"],
	);
});

test("a business's calendar reads its commissions", () => {
	assertEquals(entityCalendarProjectIds({ projects: [project("prj-z")], engagements: [] }), [
		"prj-z",
	]);
});

test("an entity with no projects reads none and says so", () => {
	assertEquals(entityCalendarProjectIds({ projects: [], engagements: [] }), []);
	const view = entityCalendarView({ kind: "team", name: "Atelier Nova", projectCount: 0 });
	assertEquals(view.emptyNote, "This team has no projects yet, so nothing is scheduled.");
});

test("the note counts the projects the union was read across, in the entity's own words", () => {
	assertEquals(
		entityCalendarView({ kind: "team", name: "Atelier Nova", projectCount: 1 }).note,
		"Meetings, stage due dates and ticket deadlines across the 1 project Atelier Nova is delivering, with Atelier Nova's own events and reminders.",
	);
	assertEquals(
		entityCalendarView({ kind: "business", name: "Helia", projectCount: 3 }).note,
		"Meetings, stage due dates and ticket deadlines across the 3 projects Helia has commissioned, with Helia's own events and reminders.",
	);
});

test("a calendar manager is told how to add the entity's own entries", () => {
	assertEquals(
		entityCalendarView({ kind: "team", name: "Atelier Nova", projectCount: 0 }).authorNote,
		"Double-click a time to add an event or reminder only Atelier Nova's members see.",
	);
});

test("the scope names the entity's projects once and reads manage_calendar", () => {
	const scope = entityCalendarScope(
		{
			kind: "team",
			handle: "atelier-nova",
			name: "Atelier Nova",
			projects: [project("prj-a")],
			engagements: [
				{ ...engagement("prj-a"), title: "Duplicate" },
				{ ...engagement("prj-b"), title: "Brand refresh" },
			],
			viewerCapabilities: ["manage_calendar"],
		},
		"/teams/atelier-nova/calendar",
	);
	assertEquals(scope.projects.map((p) => p.id), ["prj-a", "prj-b"]);
	assertEquals(scope.projects[1].title, "Brand refresh");
	assertEquals(scope.canAuthor, true);
	assertEquals(scope.path, "/teams/atelier-nova/calendar");
	assertEquals(
		entityCalendarScope({ ...scope, projects: [], engagements: [], viewerCapabilities: [] }, "/x")
			.canAuthor,
		false,
	);
});

test("a write on an entity event is addressed to its own project", () => {
	assertEquals(entityEventTarget({ projectId: "prj-a" }), {
		scope: "project",
		projectId: "prj-a",
		channelId: null,
	});
	assertEquals(entityEventTarget({}), null);
});

test("the chrome reads the union as an agenda with no availability, booking or routines", () => {
	const events = [{ id: "e1", title: "Sync", kind: "sync" as const, start: 1, end: 2 }];
	const page = entityAgendaPage({
		scope: "entity",
		projectId: "atelier-nova",
		channelId: null,
		title: "Atelier Nova",
		timezone: "Europe/London",
		viewerIsClient: false,
		canCreate: false,
		events,
		now: 1_000,
	});
	assertEquals(page, {
		scope: "entity",
		title: "Atelier Nova",
		subtitle: null,
		timezone: "Europe/London",
		ownerHandle: null,
		viewerCanBook: false,
		availability: { rules: [], blackouts: [] },
		events,
		now: 1_000,
	});
});
