import { assert, assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import { FIXTURE_PROFILES } from "../catalogue/catalogue-fixtures.ts";
import {
	assemble,
	type StaffingRoleRow,
	type StageRow,
	type TakenSeatRow,
} from "./live-catalog.ts";
import { composeViewPage } from "./live-view.ts";
import {
	currentStageOf,
	stageFiltersOf,
	type StageHiring,
	stageSeatsOf,
	stageStatus,
} from "./stage-position.ts";

// #region Fixtures
const STARTED = "2026-12-11T09:00:00+00:00";

/** A run in order, each stage as `[stored status, whether work on it has begun]`. */
function run(...stages: [status: string, started: boolean][]) {
	return stages.map(([status, started], i) => ({
		name: `Stage ${i + 1}`,
		status,
		started_at: started ? STARTED : null,
	}));
}
/** One public project over `stages`, assembled as the catalogue assembles it. */
function listedProject(
	stages: [string, boolean][],
	over: Partial<StageRow> = {},
	takenSeats: TakenSeatRow[] = [],
	roles: StaffingRoleRow[] = [],
) {
	const catalog = assemble({
		profiles: FIXTURE_PROFILES,
		listings: [],
		blueprints: [],
		products: [],
		articles: [],
		projects: [{
			id: "p1",
			slug: "prj-current0001",
			title: "A project",
			description_text: "A test brief.",
			owner_user_id: FIXTURE_PROFILES[0].entity_id,
			owner_team_id: null,
			client_business_id: null,
			budget_amount_cents: null,
			currency: "GBP",
			format: "pipeline",
			created_at: STARTED,
		} as never],
		stages: run(...stages).map((s, i) => ({
			...s,
			id: `s${i}`,
			project_id: "p1",
			slug: `stg-${i}`,
			description_text: null,
			sort_order: i,
			skills: null,
			unit_price_cents: 10_000,
			seat_count: 1,
			hire_trigger_active: true,
			...over,
		})),
		roles,
		seats: [],
		takenSeats,
		media: [],
		files: [],
		listingSkills: [],
		requiredSkills: [],
		skillRows: [],
	});
	const item = catalog.items.find((it) => it.id === "prj-current0001");
	assert(item?.type === "projects", "the project is listed");
	return { catalog, item };
}
// #endregion

test("a stage is in progress once work on it has begun, not once it is staffed or funded (#777)", () => {
	const started_at = "2026-12-11T09:00:00+00:00";
	const rows: [string, string | null, string][] = [
		["open", null, "upcoming"],
		// Staffed, and staffed then funded: nobody has started.
		["assigned", null, "upcoming"],
		["in_progress", null, "upcoming"],
		// The stored status stays `assigned` on a stage whose work began before it was funded.
		["assigned", started_at, "active"],
		["in_progress", started_at, "active"],
		["paid", started_at, "completed"],
		["paid", null, "completed"],
		["cancelled", started_at, "upcoming"],
	];
	for (const [status, started, expected] of rows) {
		assertEquals(stageStatus({ status, started_at: started }), expected, `${status} · ${started}`);
	}
});

test("the current stage is the one under way, else the next to come, and never a settled one (#777)", () => {
	const current = (...stages: [string, boolean][]) => currentStageOf(run(...stages))?.name;

	// Meridian and Atlas: the first stage is paid and the second under way.
	assertEquals(current(["paid", true], ["in_progress", true], ["assigned", false]), "Stage 2");
	// Nothing under way: the next one, staffed or not.
	assertEquals(current(["open", false], ["open", false]), "Stage 1");
	assertEquals(current(["paid", true], ["assigned", false], ["open", false]), "Stage 2");
	// Work under way further down the run comes before a stage still waiting above it.
	assertEquals(current(["open", false], ["assigned", true]), "Stage 2");
	assertEquals(current(["cancelled", true], ["open", false]), "Stage 2");
	// A run with nothing left in it is on no stage.
	assertEquals(current(["paid", true], ["paid", true]), undefined);
	assertEquals(current(["paid", true], ["cancelled", false]), undefined);
	assertEquals(currentStageOf([]), undefined);
});

test("the Stage filter reads whether a project is hiring and whether work has begun (#777)", () => {
	const of = (stages: Partial<StageHiring>[], taken: Record<string, number> = {}) =>
		stageFiltersOf(
			stages.map((s, i) => ({
				id: `s${i + 1}`,
				status: "open",
				started_at: null,
				hire_trigger_active: true,
				is_personal: false,
				capacity: "unlimited",
				seat_count: null,
				...s,
			})),
			taken,
		);
	const closed = { hire_trigger_active: false };
	const paid = { status: "paid", started_at: STARTED };

	// Nobody has started: planning, and hiring while a stage takes people on.
	assertEquals(of([{}, {}]), ["hiring", "planning"]);
	assertEquals(of([closed, closed]), ["planning"]);
	// Staffed is not started.
	assertEquals(of([{ ...closed, status: "assigned" }]), ["planning"]);
	// Under way, with a later stage still hiring or not.
	assertEquals(of([paid, { status: "in_progress", started_at: STARTED }]), [
		"hiring",
		"in-progress",
	]);
	assertEquals(of([paid, { ...closed, status: "in_progress", started_at: STARTED }]), [
		"in-progress",
	]);
	// Between two stages: work has begun, and none is under way.
	assertEquals(of([paid, closed]), []);
	assertEquals(of([paid, {}]), ["hiring"]);
	// A limited stage hires until its seats are taken; an unlimited one always has room.
	const two = { capacity: "limited", seat_count: 2 };
	assertEquals(of([two], { s1: 1 }), ["hiring", "planning"]);
	assertEquals(of([two], { s1: 2 }), ["planning"]);
	assertEquals(of([{}], { s1: 9 }), ["hiring", "planning"]);
	// The client side works a personal stage, so it hires nobody.
	assertEquals(of([{ is_personal: true }]), ["planning"]);
	// Nothing left to do, or nothing there.
	assertEquals(of([paid, paid]), []);
	assertEquals(of([{ status: "cancelled" }]), []);
	assertEquals(of([]), []);
});

test("a stage offers the seats its capacity leaves, and none once it takes no applications (#777)", () => {
	const seats = (over: Partial<StageHiring>, taken = 0) =>
		stageSeatsOf(
			{
				id: "s1",
				status: "open",
				started_at: null,
				hire_trigger_active: true,
				is_personal: false,
				capacity: "limited",
				seat_count: 3,
				...over,
			},
			{ s1: taken },
		);
	assertEquals(seats({}), { unlimited: false, open: 3, total: 3 });
	assertEquals(seats({ status: "in_progress" }, 1), { unlimited: false, open: 2, total: 3 });
	assertEquals(seats({}, 3), { unlimited: false, open: 0, total: 3 });
	// A limit lowered under the people already on it never goes below none.
	assertEquals(seats({ seat_count: 1 }, 2), { unlimited: false, open: 0, total: 1 });
	assertEquals(seats({ capacity: "unlimited", seat_count: null }, 9)?.unlimited, true);
	for (
		const closed of [{ status: "paid" }, { hire_trigger_active: false }, { is_personal: true }]
	) {
		assertEquals(seats(closed), null);
		assertEquals(seats({ ...closed, capacity: "unlimited", seat_count: null }), null);
	}
});

test("a project's card names the stage the project is on (#777)", () => {
	const listed = (...args: Parameters<typeof listedProject>) => listedProject(...args).item;
	const underWay = listed([["paid", true], ["in_progress", true], ["assigned", false]]);
	assertEquals(underWay.stage, "Stage 2");
	assertEquals(underWay.stageFilters, ["hiring", "in-progress"]);
	assertEquals(listed([["paid", true], ["paid", true]]).stage, "");

	// Only a seat someone holds now counts: a released one is free again.
	const one = { capacity: "limited", seat_count: 1 };
	const seat = (status: TakenSeatRow["status"]) => [{ project_stage_id: "s0", status }];
	assertEquals(listed([["assigned", false]], one, seat("assigned")).stageFilters, ["planning"]);
	assertEquals(listed([["assigned", false]], one, seat("released")).stageFilters, [
		"hiring",
		"planning",
	]);
});

test("the project page counts seats from capacity and the people on each stage (#777)", () => {
	const page = (...args: Parameters<typeof listedProject>) => {
		const { catalog, item } = listedProject(...args);
		const project = composeViewPage(catalog, item).project;
		assert(project, "the project has a page");
		return project;
	};
	const held = (id: string, status: TakenSeatRow["status"] = "accepted") => ({
		project_stage_id: id,
		status,
	});

	// A limit of three: the settled stage offers none, one seat is taken on the next, and one was given up.
	const limited = page(
		[["paid", true], ["in_progress", true], ["open", false]],
		{ capacity: "limited", seat_count: 3 },
		[held("s0"), held("s1"), held("s2", "released")],
	);
	assertEquals(limited.stages.map((s) => [s.openSeats, s.seatsTotal, s.seatsFilled]), [
		[0, 0, 0],
		[2, 3, 1],
		[3, 3, 0],
	]);
	assertEquals([limited.finance.openSeats, limited.finance.totalSeats], [5, 6]);
	assertEquals(limited.finance.unlimitedSeats, false);

	// No limit: no figure to print, and a finished stage does not claim to be open.
	const open = page([["paid", true], ["open", false]], { capacity: "unlimited", seat_count: null });
	assertEquals(open.stages.map((s) => s.unlimitedSeats ?? false), [false, true]);
	assertEquals([open.finance.unlimitedSeats, open.finance.totalSeats], [true, 0]);

	// A named role offers no more places than its stage has left.
	const role = {
		id: "r1",
		project_stage_id: "s0",
		role_title: "Designer",
		quantity: 3,
		budget_amount_cents: null,
		skills: null,
		allow_proposals: true,
	};
	const wanted = (over: Partial<StageRow>, taken: TakenSeatRow[] = []) =>
		page([["open", false]], over, taken, [role]).stages[0].roles[0].openSeats;
	assertEquals(wanted({ capacity: "unlimited", seat_count: null }), 3);
	assertEquals(wanted({ capacity: "limited", seat_count: 2 }, [held("s0")]), 1);
	assertEquals(wanted({ hire_trigger_active: false }), 0);
});
