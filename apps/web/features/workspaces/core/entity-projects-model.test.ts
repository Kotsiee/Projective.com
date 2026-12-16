import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import type { MenuItem } from "@ui/types/mod.ts";
import type { MoneyView, ProposalAllowanceStatus } from "@projective/types/finance";
import type {
	EntityProject,
	EntityProjectsRead,
	EntityProjectStage,
	WorkspaceCapability,
} from "@projective/types/workspace";
import {
	allowanceCompact,
	counterpartyText,
	emptyProjectViews,
	filterProjects,
	mayCreateProject,
	parseProjectsQuery,
	peekModel,
	projectMenu,
	projectOfSearch,
	projectSearch,
	projectsEmpty,
	projectsInView,
	projectsQuerySearch,
	sortOptions,
	sortProjects,
	stageProgress,
	statusOptions,
	statusTagOf,
} from "./entity-projects-model.ts";
import {
	PROJECTS_ACTIVE,
	PROJECTS_COMMISSIONED,
	PROJECTS_DRAFTS,
	PROJECTS_PROPOSALS,
} from "./sub-views.ts";
import { test } from "@projective/testing";

/**
 * The console's Projects module for both kinds (Decision #724): which projects a view holds, the
 * toolbar's search · status · sort and their address, a sort that never ranks a missing fact above a
 * real one, the row menu (Open board only where a board exists), the peek's money only for a Finance
 * holder, one CTA per empty view, and the header band's compact allowance meter.
 */

// #region Fixtures
function money(minor: number, currency = "GBP"): MoneyView {
	return { minor, currency, display: `${currency} ${(minor / 100).toFixed(2)}`, origin: null };
}

function stage(overrides: Partial<EntityProjectStage> = {}): EntityProjectStage {
	return {
		slug: "stg-a1",
		name: "Discovery",
		status: "in_progress",
		blocked: false,
		ours: true,
		dueLabel: null,
		tickets: 2,
		held: money(50_000),
		...overrides,
	};
}

function project(overrides: Partial<EntityProject> = {}): EntityProject {
	return {
		slug: "prj-alpha",
		title: "Alpha rebrand",
		status: "active",
		format: "pipeline",
		personal: false,
		lastActivityAt: "2026-12-01T10:00:00.000Z",
		lastActivityLabel: "1 Dec",
		dueAt: "2026-12-20T00:00:00.000Z",
		dueLabel: "20 Dec",
		stagesDone: 1,
		stagesTotal: 3,
		tickets: 3,
		held: money(50_000),
		value: money(150_000),
		stages: [stage()],
		assignees: [{ handle: "ana", name: "Ana Reyes", avatar: "", tickets: 2, ticketsTotal: 4 }],
		counterparties: [{ kind: "business", name: "Atlas Labs", avatar: "" }],
		...overrides,
	};
}

function read(
	projects: EntityProject[],
	overrides: Partial<EntityProjectsRead> = {},
): EntityProjectsRead {
	return { seesMoney: true, seesDrafts: true, projects, ...overrides };
}

/** Every label in a menu, submenus included. */
function labels(items: readonly MenuItem[]): string[] {
	return items.flatMap((item) => [item.label ?? "", ...labels(item.items ?? [])]).filter(Boolean);
}

const slugs = (rows: readonly EntityProject[]) => rows.map((p) => p.slug);
// #endregion

// #region Address
test("address: ?project= names a project by its opaque slug, and nothing else", () => {
	assertStrictEquals(projectOfSearch("?project=prj-alpha"), "prj-alpha");
	assertStrictEquals(projectOfSearch("?project=0c5b-4c11"), null);
	assertStrictEquals(projectOfSearch("?project=PRJ-ALPHA"), null);
	assertStrictEquals(projectOfSearch(""), null);
	// Writing it keeps every other parameter; clearing it drops only it.
	assertEquals(
		projectSearch("?view=drafts&q=ux", "prj-alpha"),
		"?view=drafts&q=ux&project=prj-alpha",
	);
	assertEquals(projectSearch("?view=drafts&project=prj-alpha", null), "?view=drafts");
	assertEquals(projectSearch("?project=prj-alpha", null), "");
});
// #endregion

// #region Views and gates
test("views: Commissioned holds everything but drafts, Drafts only drafts, Active everything", () => {
	const rows = [project(), project({ slug: "prj-draft", status: "draft" })];
	assertEquals(slugs(projectsInView(rows, PROJECTS_COMMISSIONED)), ["prj-alpha"]);
	assertEquals(slugs(projectsInView(rows, PROJECTS_DRAFTS)), ["prj-draft"]);
	assertEquals(slugs(projectsInView(rows, PROJECTS_ACTIVE)), ["prj-alpha", "prj-draft"]);
	assertEquals(slugs(projectsInView(rows, null)), ["prj-alpha", "prj-draft"]);
});

test("views: the rig's empty views — a team's Active, a business's views, drafts only when read", () => {
	assertEquals(emptyProjectViews("team", read([])), [PROJECTS_ACTIVE]);
	assertEquals(emptyProjectViews("team", read([project()])), []);
	// Proposals is read in the browser, so it is never called empty here.
	assert(!emptyProjectViews("team", read([])).includes(PROJECTS_PROPOSALS));
	assertEquals(emptyProjectViews("business", read([])), [PROJECTS_COMMISSIONED, PROJECTS_DRAFTS]);
	assertEquals(emptyProjectViews("business", read([project()])), [PROJECTS_DRAFTS]);
	assertEquals(emptyProjectViews("business", read([], { seesDrafts: false })), [
		PROJECTS_COMMISSIONED,
	]);
	assertEquals(emptyProjectViews("business", null), [], "no read, no claim");
});

test("create: a business, published, and a manage_projects holder — the create_project checks", () => {
	const can: WorkspaceCapability[] = ["manage_projects"];
	assert(mayCreateProject("business", can, "active"));
	assert(!mayCreateProject("business", can, "draft"), "an unpublished business");
	assert(!mayCreateProject("business", can, "archived"));
	assert(!mayCreateProject("business", [], "active"), "without manage_projects");
	assert(!mayCreateProject("team", can, "active"), "a team creates nothing here");
});
// #endregion

// #region The toolbar
test("toolbar: the address reads back, and anything unrecognised reads as the default", () => {
	assertEquals(parseProjectsQuery("", true), { q: "", status: "", sort: "activity", dir: "desc" });
	assertEquals(
		parseProjectsQuery("?q=brand&status=on_hold&sort=due&dir=desc", true),
		{ q: "brand", status: "on_hold", sort: "due", dir: "desc" },
	);
	// Each sort's natural direction when none is given: due soonest first, value largest first.
	assertEquals(parseProjectsQuery("?sort=due", true).dir, "asc");
	assertEquals(parseProjectsQuery("?sort=value", true).dir, "desc");
	assertEquals(parseProjectsQuery("?status=lost&sort=size&dir=up", true), {
		q: "",
		status: "",
		sort: "activity",
		dir: "desc",
	});
	// Value is the Finance holder's: an address cannot hand it to anyone else.
	assertStrictEquals(parseProjectsQuery("?sort=value", false).sort, "activity");
	assertEquals(sortOptions(false).map((o) => o.value), ["activity", "due"]);
	assertEquals(sortOptions(true).map((o) => o.value), ["activity", "due", "value"]);
});

test("toolbar: writing the address drops each default and keeps ?view= and ?project=", () => {
	const base = "?view=drafts&project=prj-alpha";
	assertEquals(
		projectsQuerySearch(base, { q: "", status: "", sort: "activity", dir: "desc" }),
		base,
	);
	assertEquals(
		projectsQuerySearch(base, { q: "  brand ", status: "active", sort: "due", dir: "asc" }),
		`${base}&q=brand&status=active&sort=due`,
	);
	assertEquals(
		projectsQuerySearch("", { q: "", status: "", sort: "due", dir: "desc" }),
		"?sort=due&dir=desc",
	);
	assertEquals(
		projectsQuerySearch("?q=old&sort=due", { q: "", status: "", sort: "activity", dir: "desc" }),
		"",
	);
});

test("toolbar: the status filter lists what the view holds, in lifecycle order, or nothing", () => {
	assertEquals(statusOptions([project()]), [], "one status is no filter");
	assertEquals(
		statusOptions([project({ status: "completed" }), project(), project({ status: "on_hold" })]),
		[
			{ value: "", label: "All statuses" },
			{ value: "active", label: "Active" },
			{ value: "on_hold", label: "On hold" },
			{ value: "completed", label: "Completed" },
		],
	);
});

test("toolbar: search matches the title, a counterparty or a person, every term; status narrows", () => {
	const rows = [
		project(),
		project({
			slug: "prj-beta",
			title: "Beta app",
			status: "on_hold",
			counterparties: [{ kind: "team", name: "North Loop", avatar: "" }],
			assignees: [{
				handle: "ben",
				name: "Ben Ito",
				avatar: "",
				tickets: 1,
				ticketsTotal: null,
			}],
		}),
	];
	assertEquals(slugs(filterProjects(rows, { q: "atlas", status: "" })), ["prj-alpha"]);
	assertEquals(slugs(filterProjects(rows, { q: "@ben", status: "" })), ["prj-beta"]);
	assertEquals(slugs(filterProjects(rows, { q: "BETA loop", status: "" })), ["prj-beta"]);
	assertEquals(slugs(filterProjects(rows, { q: "beta atlas", status: "" })), []);
	assertEquals(slugs(filterProjects(rows, { q: "", status: "on_hold" })), ["prj-beta"]);
	assertEquals(slugs(filterProjects(rows, { q: "  ", status: "" })), ["prj-alpha", "prj-beta"]);
});
// #endregion

// #region The sort
test("sort: last activity, newest first by default; ties fall to the title", () => {
	const rows = [
		project({ slug: "prj-old", title: "Old", lastActivityAt: "2026-11-01T00:00:00.000Z" }),
		project({ slug: "prj-new", title: "New", lastActivityAt: "2026-12-05T00:00:00.000Z" }),
		project({ slug: "prj-b", title: "B", lastActivityAt: "2026-11-15T00:00:00.000Z" }),
		project({ slug: "prj-a", title: "A", lastActivityAt: "2026-11-15T00:00:00.000Z" }),
	];
	assertEquals(slugs(sortProjects(rows, "activity", "desc")), [
		"prj-new",
		"prj-a",
		"prj-b",
		"prj-old",
	]);
	assertEquals(slugs(sortProjects(rows, "activity", "asc")), [
		"prj-old",
		"prj-a",
		"prj-b",
		"prj-new",
	]);
});

test("sort: a project with no due date sorts last in EITHER direction", () => {
	const rows = [
		project({ slug: "prj-none", dueAt: null }),
		project({ slug: "prj-late", dueAt: "2027-01-10T00:00:00.000Z" }),
		project({ slug: "prj-soon", dueAt: "2026-12-12T00:00:00.000Z" }),
	];
	assertEquals(slugs(sortProjects(rows, "due", "asc")), ["prj-soon", "prj-late", "prj-none"]);
	assertEquals(slugs(sortProjects(rows, "due", "desc")), ["prj-late", "prj-soon", "prj-none"]);
});

test("sort: value compares within a currency, groups currencies, and puts withheld value last", () => {
	const rows = [
		project({ slug: "prj-none", value: null }),
		project({ slug: "prj-usd", value: money(900_000, "USD") }),
		project({ slug: "prj-gbp-s", value: money(10_000) }),
		project({ slug: "prj-gbp-l", value: money(500_000) }),
	];
	assertEquals(
		slugs(sortProjects(rows, "value", "desc")),
		["prj-gbp-l", "prj-gbp-s", "prj-usd", "prj-none"],
	);
	assertEquals(
		slugs(sortProjects(rows, "value", "asc")),
		["prj-gbp-s", "prj-gbp-l", "prj-usd", "prj-none"],
	);
});

test("sort: never reorders the read in place", () => {
	const rows = [project({ slug: "prj-b", title: "B" }), project({ slug: "prj-a", title: "A" })];
	sortProjects(rows, "activity", "desc");
	assertEquals(slugs(rows), ["prj-b", "prj-a"]);
});
// #endregion

// #region Row facts and the menu
test("row: the stage burn reads 'n/m' with its words, and a stageless project says so", () => {
	assertEquals(stageProgress(project()), {
		done: 1,
		total: 3,
		figure: "1/3",
		label: "1 of 3 stages delivered",
		percent: 33,
	});
	assertEquals(stageProgress({ stagesDone: 0, stagesTotal: 0 }).figure, "No stages");
	assertEquals(stageProgress({ stagesDone: 0, stagesTotal: 0 }).percent, 0);
	assertEquals(stageProgress({ stagesDone: 9, stagesTotal: 2 }).figure, "2/2", "clamped");
	assertEquals(stageProgress({ stagesDone: 1, stagesTotal: 1 }).label, "1 of 1 stage delivered");
});

test("row: the counterparty and the lifecycle tag", () => {
	assertStrictEquals(counterpartyText(project()), "Atlas Labs");
	assertStrictEquals(counterpartyText(project({ counterparties: [] })), null);
	assertStrictEquals(
		counterpartyText(project({
			counterparties: [
				{ kind: "team", name: "North Loop", avatar: "" },
				{ kind: "team", name: "Atelier Nova", avatar: "" },
				{ kind: "person", name: "Ana Reyes", avatar: "" },
			],
		})),
		"North Loop +2",
	);
	assertEquals(statusTagOf({ status: "active", personal: false }), {
		label: "Active",
		severity: "success",
	});
	assertEquals(statusTagOf({ status: "on_hold", personal: false }).severity, "warning");
	assertEquals(statusTagOf({ status: "draft", personal: true }).label, "Personal");
	assertEquals(statusTagOf({ status: "draft", personal: false }).label, "Draft");
});

test("menu: Open board only for a pipeline; Open overview and Copy link always", () => {
	const pipeline = labels(projectMenu(project()));
	assert(pipeline.includes("Open board"), pipeline.join(", "));
	assert(pipeline.includes("Open overview"));
	assert(pipeline.includes("Copy link"));
	for (const format of ["one_off", "session"] as const) {
		const other = labels(projectMenu(project({ format })));
		assert(!other.includes("Open board"), `${format}: the board 303s back to the project`);
		assert(other.includes("Open overview") && other.includes("Copy link"), format);
	}
});
// #endregion

// #region The peek
test("peek: money only for a Finance holder — no section, no per-stage figure, otherwise", () => {
	const shown = peekModel(project(), "team", true);
	assertEquals(shown.escrow?.total?.minor, 50_000);
	assertEquals(shown.escrow?.note, "Held across 1 stage");
	assertEquals(shown.stages[0].held?.minor, 50_000);
	const hidden = peekModel(project(), "team", false);
	assertStrictEquals(hidden.escrow, null);
	assert(hidden.stages.every((s) => s.held === null));
	// Nothing held is said in words, never as a zero.
	const none = peekModel(
		project({ held: money(0), stages: [stage({ held: null })] }),
		"business",
		true,
	);
	assertStrictEquals(none.escrow?.total, null);
	assertEquals(none.escrow?.note, "Nothing is held in escrow right now");
});

test("peek: stages say done in words, another provider's stage is named, the tickets are counted", () => {
	const model = peekModel(
		project({
			stages: [
				stage({ slug: "stg-a1", status: "completed", tickets: 0 }),
				stage({ slug: "stg-b2", blocked: true, dueLabel: "20 Dec", tickets: 2 }),
				stage({ slug: "stg-c3", ours: false, tickets: null, held: null }),
			],
		}),
		"team",
		true,
	);
	assertEquals(model.stages.map((s) => s.done), [true, false, false]);
	assertEquals(model.stages[1].facts, [
		"Blocked",
		{ text: "Due 20 Dec", tabular: true },
		{ text: "2 tickets in hand", tabular: true },
	]);
	assertEquals(model.stages[2].facts, ["Another provider's stage"]);
	assertEquals(model.href, "/projects/prj-alpha");
});

test("peek: a person's tickets here, and overall only when they hold more elsewhere", () => {
	const [ana] = peekModel(project(), "team", false).people;
	assertEquals([ana.here, ana.overall], ["2 tickets here", "4 tickets in hand overall"]);
	const [cy] = peekModel(
		project({ assignees: [{ handle: "cy", name: "Cy", avatar: "", tickets: 1, ticketsTotal: 1 }] }),
		"team",
		false,
	).people;
	assertEquals([cy.here, cy.overall], ["1 ticket here", null]);
	const [outside] = peekModel(
		project({
			assignees: [{ handle: "di", name: "Di", avatar: "", tickets: 1, ticketsTotal: null }],
		}),
		"business",
		false,
	).people;
	assertStrictEquals(outside.overall, null);
});

test("peek: whoever holds the most tickets here comes first, ties by name", () => {
	const person = (name: string, tickets: number) => ({
		handle: name.toLowerCase(),
		name,
		avatar: "",
		tickets,
		ticketsTotal: 20 - tickets,
	});
	const { people } = peekModel(
		project({ assignees: [person("Di", 1), person("Cy", 4), person("Ben", 1), person("Ana", 2)] }),
		"team",
		false,
	);
	assertEquals(people.map((p) => p.name), ["Cy", "Ana", "Ben", "Di"]);
});
// #endregion

// #region Empty states and the allowance meta
test("empty: a team's Active points at Explore; a business offers Create only to whoever may", () => {
	const team = projectsEmpty("team", PROJECTS_ACTIVE, "Atelier Nova", false);
	assertEquals(team.action, {
		kind: "link",
		label: "Browse open projects",
		href: "/explore?category=projects",
	});
	const may = projectsEmpty("business", PROJECTS_COMMISSIONED, "Atlas Labs", true);
	assertEquals(may.action, { kind: "create", label: "Create a project" });
	const mayNot = projectsEmpty("business", PROJECTS_COMMISSIONED, "Atlas Labs", false);
	assertStrictEquals(mayNot.action, null);
	assert(/Someone who manages projects/.test(mayNot.description));
	assertEquals(projectsEmpty("business", PROJECTS_DRAFTS, "Atlas Labs", true).title, "No drafts");
	for (const empty of [team, may, mayNot]) {
		assert(empty.description.length <= 160, "the sentence stays one sentence at 40ch");
	}
});

test("allowance meta: weekly left of granted, then the buffer — tabular; none without a read", () => {
	const status = {
		weeklyGranted: 50,
		weeklyRemaining: 38,
		bufferUnits: 12,
		bufferCap: 12,
	} as ProposalAllowanceStatus;
	assertEquals(allowanceCompact(status), [
		{ text: "38/50 weekly", tabular: true },
		{ text: "12/12 ready", tabular: true },
	]);
	assertEquals(allowanceCompact({ ...status, bufferCap: 0 }), [{
		text: "38/50 weekly",
		tabular: true,
	}]);
	assertEquals(allowanceCompact(null), []);
});
// #endregion
