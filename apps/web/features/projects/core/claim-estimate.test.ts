import { assert, assertEquals } from "@std/assert";
import { claimEstimateRefusal } from "@projective/types/projects";
import { estimateDayLabel, estimateFromDay, firstEstimateDay } from "./claim-estimate.ts";
import { test } from "@projective/testing";

test("claim estimate — the first day offered is tomorrow, at its start", () => {
	const now = new Date(2026, 10, 30, 22, 15);
	const first = firstEstimateDay(now);
	assertEquals([first.getFullYear(), first.getMonth(), first.getDate(), first.getHours()], [
		2026,
		11,
		1,
		0,
	]);
});

test("claim estimate — a picked day stands for its last moment, so it falls after a claim made today", () => {
	const now = new Date(2026, 10, 30, 23, 30);
	const estimate = estimateFromDay(firstEstimateDay(now));
	const at = new Date(estimate);
	assertEquals([at.getDate(), at.getHours(), at.getMinutes()], [1, 23, 59]);
	assertEquals(claimEstimateRefusal(estimate, now.getTime()), null);
});

test("claim estimate — the door's refusal: none is fine, one not after the claim is refused", () => {
	const now = Date.parse("2026-11-30T12:00:00Z");
	assertEquals(claimEstimateRefusal(undefined, now), null);
	assert(claimEstimateRefusal("2026-11-30T12:00:00Z", now));
	assert(claimEstimateRefusal("2026-11-29T12:00:00Z", now));
	assertEquals(claimEstimateRefusal("2026-11-30T12:00:01Z", now), null);
	assert(claimEstimateRefusal("not a date", now));
});

test("claim estimate — the meta row reads the day, and nothing for no estimate", () => {
	assertEquals(estimateDayLabel(null), null);
	assertEquals(estimateDayLabel(undefined), null);
	assertEquals(estimateDayLabel("nonsense"), null);
	assertEquals(estimateDayLabel(new Date(2026, 11, 12, 23, 59).toISOString()), "12 Dec 2026");
});
