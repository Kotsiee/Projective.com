import { assertEquals } from "@std/assert";
import type { EntityView, ProjectStage, ProjectViewExtra } from "@projective/types/explore";
import { test } from "@projective/testing";
import { projectDetailRows, projectLaneRows, stageSeatWords } from "./project-view-model.ts";

/**
 * The seats a project page states (Decision #777): from the capacity each stage's client set, never a
 * figure for a stage that takes any number of people or takes no applications.
 */

// #region Fixtures
const FREE = { min: 0, max: 0, label: "" };

function stage(index: number, over: Partial<ProjectStage> = {}): ProjectStage {
	return {
		id: `stg-${index}`,
		index,
		name: `Stage ${index}`,
		description: "",
		status: "upcoming",
		seatKind: "seats",
		openSeats: 0,
		seatsTotal: 0,
		seatsFilled: 0,
		roles: [],
		price: FREE,
		skills: [],
		...over,
	};
}

const limited = (index: number, openSeats: number, seatsTotal: number) =>
	stage(index, { openSeats, seatsTotal, seatsFilled: seatsTotal - openSeats });
const unlimited = (index: number) => stage(index, { unlimitedSeats: true });

/** A project over `stages`, its totals summed as the live view sums them. */
function project(stages: ProjectStage[], classification: "pipeline" | "one-off" = "pipeline") {
	return {
		classification,
		classificationLabel: classification === "pipeline" ? "Pipeline" : "One-Off",
		stages,
		finance: {
			ticketPrice: FREE,
			unlimitedSeats: stages.some((s) => s.unlimitedSeats),
			openSeats: stages.reduce((n, s) => n + s.openSeats, 0),
			totalSeats: stages.reduce((n, s) => n + s.seatsTotal, 0),
		},
	} as unknown as ProjectViewExtra;
}

const VIEW = { item: { type: "projects", org: "" } } as unknown as EntityView;

/** What the lane, and the details ledger, print for "Open seats". */
function openSeats(p: ProjectViewExtra) {
	const lane = projectLaneRows(p).find((r) => r.label === "Open seats");
	const details = projectDetailRows(VIEW, p).find((r) => r.label === "Open seats");
	return [lane?.value, lane?.note, details?.value];
}
// #endregion

test("a stage says how many people it takes, and nothing once it takes none (#777)", () => {
	assertEquals(stageSeatWords(unlimited(1)), "Open to any number of people");
	assertEquals(stageSeatWords(limited(1, 1, 3)), "1 of 3 seats open");
	assertEquals(stageSeatWords(limited(1, 0, 2)), "0 of 2 seats open");
	assertEquals(stageSeatWords(limited(1, 1, 1)), "1 of 1 seat open");
	assertEquals(stageSeatWords(stage(1)), null);
});

test("the ledgers count only stages taking people on (#777)", () => {
	// Loop: four stages without a limit, nobody on any of them.
	assertEquals(openSeats(project([1, 2, 3, 4].map(unlimited))), [
		"Any number",
		"across 4 stages",
		"Any number",
	]);
	// Meridian: its first stage is settled, so it is not one of the stages with room.
	assertEquals(openSeats(project([stage(1), unlimited(2), unlimited(3)])), [
		"Any number",
		"across 2 stages",
		"Any number",
	]);
	assertEquals(openSeats(project([limited(1, 0, 2), limited(2, 3, 3), stage(3)])), [
		"3 of 5",
		"across 2 stages",
		"3 of 5 open",
	]);
	// One stage without a limit answers for the project; a full stage beside it has no room to count.
	assertEquals(openSeats(project([limited(1, 0, 2), unlimited(2)])), [
		"Any number",
		"on 1 stage",
		"Any number",
	]);
	assertEquals(openSeats(project([stage(1), stage(2)])), ["None", undefined, "None"]);
	assertEquals(openSeats(project([limited(1, 1, 1)], "one-off")), [
		"1 of 1",
		undefined,
		"1 of 1 open",
	]);
});
