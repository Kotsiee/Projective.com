/// <reference lib="dom" />
/**
 * The `stageStart` Dev axis over a stage's opening (PM-D7b, Decision #608): each value replaces the
 * server's answer as its hint says, and `auto` hands the server's back untouched.
 */
import { assertEquals, assertStrictEquals } from "@std/assert";
import { applyStageStart, withStageStarts } from "./stage-opening.ts";
import { test } from "@projective/testing";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const WAITING = { waitingFor: "Design", opensAt: null };
const OPEN = { waitingFor: null, opensAt: null };

test("applyStageStart: auto keeps the server's opening; open clears it", () => {
	assertStrictEquals(applyStageStart(WAITING, "auto", NOW), WAITING);
	assertStrictEquals(applyStageStart(WAITING, undefined, NOW), WAITING);
	assertEquals(applyStageStart(WAITING, "open", NOW), OPEN);
});

test("applyStageStart: waiting and opening_scheduled name the real predecessor, else a stand-in", () => {
	assertEquals(applyStageStart(WAITING, "waiting", NOW), WAITING);
	assertEquals(applyStageStart(OPEN, "waiting", NOW), {
		waitingFor: "the stage before it",
		opensAt: null,
	});
	assertEquals(applyStageStart(WAITING, "opening_scheduled", NOW), {
		waitingFor: "Design",
		opensAt: "2026-12-02T12:00:00.000Z",
	});
});

test("withStageStarts: auto returns the same list; an override lays itself over every stage", () => {
	const stages = [{ id: "a", ...OPEN }, { id: "b", ...WAITING }];
	assertStrictEquals(withStageStarts(stages, "auto", NOW), stages);
	assertStrictEquals(withStageStarts(stages, undefined, NOW), stages);
	assertEquals(withStageStarts(stages, "open", NOW), [{ id: "a", ...OPEN }, { id: "b", ...OPEN }]);
	assertEquals(withStageStarts(stages, "waiting", NOW).map((s) => s.waitingFor), [
		"the stage before it",
		"Design",
	]);
});
