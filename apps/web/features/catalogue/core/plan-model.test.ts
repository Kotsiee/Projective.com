import { assertEquals } from "@std/assert";
import { normaliseSessionPlan } from "@projective/types/catalogue";
import {
	parseSessionPlan,
	SESSION_ATTACHMENTS_MAX,
	SESSION_PLAN_MAX,
} from "@projective/types/explore";
import { weeklyTemplatesProblem } from "@projective/types/projects";
import {
	canAddSession,
	hasPlan,
	NEW_FILE_POLICY,
	planFileOf,
	planRows,
	planSummary,
	templateRows,
	type TimedOffer,
	withFilePolicy,
	withFileRemoved,
	withFilesAttached,
	withSessionAdded,
	withSessionEntry,
	withSessionMoved,
	withSessionRemoved,
	withTemplateMoved,
	withTemplateRemoved,
	withVariableLengths,
} from "./plan-model.ts";

const OFFER: TimedOffer = {
	archetype: "session",
	minutes: 60,
	count: 3,
	meetingProvider: null,
	plan: [{ title: "Discovery", description: "" }, { title: "", description: "Build it." }],
	rolling: false,
};

Deno.test("rows follow the count, blank where nothing is written", () => {
	assertEquals(planRows(OFFER).map((r) => r.title || r.description || "·"), [
		"Discovery",
		"Build it.",
		"·",
	]);
});

Deno.test("adding a sitting appends a blank row up to the cap", () => {
	const added = withSessionAdded(OFFER);
	assertEquals([added.count, added.plan.length], [4, 3]);
	const full = { ...OFFER, count: SESSION_PLAN_MAX };
	assertEquals(canAddSession(full), false);
	assertEquals(withSessionAdded(full), full);
});

Deno.test("removing a sitting moves the later ones up and keeps the last", () => {
	const removed = withSessionRemoved(OFFER, 0);
	assertEquals(removed.count, 2);
	assertEquals(removed.plan[0].description, "Build it.");
	const one = { ...OFFER, count: 1 };
	assertEquals(withSessionRemoved(one, 0), one);
});

Deno.test("a moved sitting carries its title and description, never a neighbour's", () => {
	const moved = withSessionMoved(OFFER, 0, 2);
	assertEquals(moved.plan.map((r) => r.title || r.description), ["Build it.", "", "Discovery"]);
	assertEquals(normaliseSessionPlan(moved).length, 3);
	assertEquals(withSessionMoved(OFFER, 0, 5), OFFER);
});

Deno.test("writing a sitting changes that row alone", () => {
	const written = withSessionEntry(OFFER, 2, { title: "Review" });
	assertEquals(written.plan.map((r) => r.title), ["Discovery", "", "Review"]);
});

Deno.test("the summary counts sittings and how many are planned", () => {
	assertEquals(planSummary(OFFER), ["3 sessions", "2 planned"]);
	assertEquals(planSummary({ count: 1, plan: [] }), ["1 session", "Not planned yet"]);
	assertEquals(planSummary({ count: 1, plan: [{ title: "Intro", description: "" }] }), [
		"1 session",
		"Each one planned",
	]);
});

Deno.test("an ongoing one-to-one listing has no plan; a group session always does", () => {
	assertEquals(hasPlan(OFFER), true);
	assertEquals(hasPlan({ ...OFFER, rolling: true }), false);
	assertEquals(
		hasPlan({
			archetype: "cohort",
			minutes: 60,
			count: 4,
			meetingProvider: null,
			plan: [],
			maxSeatsPerCohort: 10,
			continuousEnrollment: false,
		}),
		true,
	);
});

Deno.test("templateRows: a sitting without a template gets the day after the one before, at its time", () => {
	assertEquals(templateRows([], 2), [{ weekday: 1, startMinute: 1080 }, {
		weekday: 2,
		startMinute: 1080,
	}]);
	assertEquals(templateRows([{ weekday: 7, startMinute: 370 }], 2), [
		{ weekday: 7, startMinute: 370 },
		{ weekday: 1, startMinute: 370 },
	]);
	assertEquals(templateRows([{ weekday: 4, startMinute: 0 }, { weekday: 1, startMinute: 0 }], 1), [
		{ weekday: 4, startMinute: 0 },
	]);
});

Deno.test("withTemplateMoved / withTemplateRemoved: a time moves and leaves with its session", () => {
	const week = [{ weekday: 4, startMinute: 370 }, { weekday: 1, startMinute: 370 }, {
		weekday: 3,
		startMinute: 370,
	}];
	assertEquals(withTemplateMoved(week, 3, 0, 2).map((t) => t.weekday), [1, 3, 4]);
	assertEquals(withTemplateRemoved(week, 3, 1).map((t) => t.weekday), [4, 3]);
});

Deno.test("weeklyTemplatesProblem: overlaps are refused around the week, separate times pass", () => {
	const at = (weekday: number, startMinute: number) => ({ weekday, startMinute });
	assertEquals(weeklyTemplatesProblem([at(1, 600), at(3, 600)], [60, 60]), null);
	assertEquals(weeklyTemplatesProblem([at(1, 600), at(1, 660)], [60, 60]), null);
	assertEquals(typeof weeklyTemplatesProblem([at(1, 600), at(1, 630)], [60, 60]), "string");
	assertEquals(typeof weeklyTemplatesProblem([at(7, 1410), at(1, 0)], [60, 60]), "string");
	assertEquals(typeof weeklyTemplatesProblem([at(2, 540), at(2, 540)], [30, 30]), "string");
});

Deno.test("variable lengths start each sitting at the listing's length and price the listing per hour (SC10)", () => {
	const on = withVariableLengths(OFFER, true);
	assertEquals(on.pricingUnit, "per_hour");
	assertEquals(on.plan.map((r) => r.durationMinutes), [60, 60, 60]);
	const off = withVariableLengths(withSessionEntry(on, 1, { durationMinutes: 90 }), false);
	assertEquals(off.plan.some((r) => r.durationMinutes !== undefined), false);
	assertEquals(off.pricingUnit, "per_hour");
	assertEquals(withVariableLengths({ ...OFFER, minutes: 10 }, true).plan[0].durationMinutes, 15);
});

// #region Session files (MARKETPLACE SC12, Decision #638)
const FILE_A = { fileId: "11111111-1111-4111-8111-111111111111", name: "Workbook.pdf" };
const FILE_B = { fileId: "22222222-2222-4222-8222-222222222222", name: "Slides.key" };

Deno.test("attaching files adds each once, held until the session starts", () => {
	const once = withFilesAttached(OFFER, 1, [FILE_A, FILE_A, FILE_B]);
	assertEquals(once.plan[1].attachments, [
		{ ...FILE_A, revealPolicy: NEW_FILE_POLICY },
		{ ...FILE_B, revealPolicy: NEW_FILE_POLICY },
	]);
	assertEquals(NEW_FILE_POLICY, "at_session_start");
	assertEquals(withFilesAttached(once, 1, [FILE_A]).plan[1].attachments?.length, 2);
	assertEquals(withFilesAttached(OFFER, 5, [FILE_A]), OFFER);
});

Deno.test("a sitting holds at most eight files", () => {
	const many = Array.from({ length: 12 }, (_, i) => ({
		fileId: `00000000-0000-4000-8000-0000000000${String(i).padStart(2, "0")}`,
		name: `f${i}.pdf`,
	}));
	assertEquals(
		withFilesAttached(OFFER, 0, many).plan[0].attachments?.length,
		SESSION_ATTACHMENTS_MAX,
	);
});

Deno.test("a file's policy changes and a file is removed on its own sitting only", () => {
	const both = withFilesAttached(withFilesAttached(OFFER, 0, [FILE_A]), 2, [FILE_A]);
	const manual = withFilePolicy(both, 0, FILE_A.fileId, "manual");
	assertEquals(manual.plan[0].attachments?.[0].revealPolicy, "manual");
	assertEquals(manual.plan[2].attachments?.[0].revealPolicy, NEW_FILE_POLICY);
	const removed = withFileRemoved(manual, 0, FILE_A.fileId);
	assertEquals([removed.plan[0].attachments, removed.plan[2].attachments?.length], [[], 1]);
});

Deno.test("files travel with their sitting when it moves", () => {
	const moved = withSessionMoved(withFilesAttached(OFFER, 0, [FILE_A]), 0, 2);
	assertEquals(moved.plan[2].attachments?.[0].fileId, FILE_A.fileId);
	assertEquals(moved.plan[0].attachments, undefined);
});

Deno.test("a sitting with only a file is kept when the plan is saved", () => {
	const filesOnly = withFilesAttached({ ...OFFER, plan: [] }, 2, [FILE_A]);
	assertEquals(normaliseSessionPlan(filesOnly).length, 3);
	assertEquals(normaliseSessionPlan({ ...OFFER, plan: [] }).length, 0);
});

Deno.test("a picked file names its library id and keeps its extension", () => {
	assertEquals(
		planFileOf({ id: "q1", assetId: FILE_A.fileId, name: "Workbook", ext: "pdf" }),
		FILE_A,
	);
	assertEquals(planFileOf({ id: FILE_B.fileId, name: "Slides.key", ext: ".key" }), FILE_B);
	assertEquals(planFileOf({ id: "upload-queue-7", name: "Draft", ext: "txt" }), null);
	assertEquals(
		planFileOf({ id: FILE_A.fileId, name: "Profile banner", ext: "PROFILE BANN" }),
		{ fileId: FILE_A.fileId, name: "Profile banner" },
	);
});

Deno.test("a stored file the editor would refuse never blanks its sitting's text", () => {
	const plan = parseSessionPlan([
		{
			title: "Kick-off",
			description: "",
			attachments: [{ ...FILE_A, revealPolicy: "whenever" }, { ...FILE_B, revealPolicy: "manual" }],
		},
		{ title: "Review", attachments: "nonsense" },
	]);
	assertEquals(plan[0].title, "Kick-off");
	assertEquals(plan[0].attachments, [{ ...FILE_B, revealPolicy: "manual" }]);
	assertEquals([plan[1].title, plan[1].attachments], ["Review", undefined]);
});
// #endregion
