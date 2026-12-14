/**
 * A waiting stage's surfaces (PM-D7b, Decision #608): the line the header and the Timeline say, the day
 * it prints, and the claim gate that closes while the stage waits. The opening TIME is decided in SQL
 * (`projects.fn_stage_opens_at`, proven by `supabase/probes/stage_dependency_engine.sql`), so nothing
 * here computes one: these pin only what the DTO's two fields turn into.
 */
import { assertEquals, assertFalse } from "@std/assert";
import {
	isSelfClaimable,
	openingDayLabel,
	STAGE_WAITING_PREFIX,
	stageOpeningLine,
} from "./board.ts";
import { test } from "@projective/testing";

// #region stageOpeningLine
test("stageOpeningLine: a known opening says its day, a wait names the stage, an open stage says nothing", () => {
	const day = (iso: string) => `day(${iso})`;
	assertEquals(
		stageOpeningLine({ waitingFor: "Design", opensAt: "2026-12-03T09:00:00Z" }, day),
		"Opens day(2026-12-03T09:00:00Z)",
	);
	assertEquals(
		stageOpeningLine({ waitingFor: "Design", opensAt: null }, day),
		"Starts when Design completes",
	);
	assertEquals(stageOpeningLine({ waitingFor: null, opensAt: null }, day), null);
});

test("the refusal prefix opens the database's sentence (projects.fn_stage_waiting_message)", () => {
	assertEquals(
		`${STAGE_WAITING_PREFIX}Design completes.`,
		"This stage starts when Design completes.",
	);
});
// #endregion

// #region openingDayLabel
test("openingDayLabel prints the UTC day, so the server's render and the island's agree", () => {
	assertEquals(openingDayLabel("2026-12-03T09:00:00Z"), "3 Dec");
	// Late on the 3rd in UTC is still the 3rd, whatever zone the test runs in.
	assertEquals(openingDayLabel("2026-12-03T23:30:00Z"), "3 Dec");
	assertEquals(openingDayLabel("not a date"), "");
});
// #endregion

// #region isSelfClaimable
const OPEN_TICKET = {
	status: "todo",
	claimed: false,
	hasDescription: true,
	stageId: "stage-b",
	personal: false,
} as const;

test("isSelfClaimable: a waiting stage takes no claim until it opens, whatever its mode", () => {
	assertEquals(
		isSelfClaimable(OPEN_TICKET, { assignmentMode: "open_pull", waitingFor: null }),
		true,
	);
	assertFalse(isSelfClaimable(OPEN_TICKET, { assignmentMode: "open_pull", waitingFor: "Design" }));
	assertFalse(
		isSelfClaimable({ ...OPEN_TICKET, pinnedToViewer: true }, {
			assignmentMode: "manual",
			waitingFor: "Design",
		}),
	);
	// A stage ref that predates the field reads as open.
	assertEquals(isSelfClaimable(OPEN_TICKET, { assignmentMode: "open_pull" }), true);
});
// #endregion
