import { assertEquals, assertStringIncludes } from "jsr:@std/assert@^1";
import { protectionFor, sessionScheduleRow, sessionShapeRow } from "./lane-terms.ts";
import { test } from "@projective/testing";

/**
 * The purchase card's booking-shape and protection rows. Each is a claim a buyer acts on, so the
 * claims are pinned rather than eyeballed.
 */

test("sessionShapeRow — a block states its count and length once", () => {
	assertEquals(sessionShapeRow({ sessionCount: 6, sessionMinutes: 45 }), {
		label: "Sessions",
		value: "6 × 45 min",
	});
});

test("sessionShapeRow — a single sitting and an ongoing listing", () => {
	assertEquals(sessionShapeRow({ sessionMinutes: 60 }), { label: "Session", value: "60 min" });
	assertEquals(sessionShapeRow({ sessionCount: 1, sessionMinutes: 30 }), {
		label: "Session",
		value: "30 min",
	});
	assertEquals(sessionShapeRow({ sessionMinutes: 45, sessionRolling: true }), {
		label: "Sessions",
		value: "45 min each",
	});
});

test("sessionShapeRow — no length, no row (the caller falls back to the summary)", () => {
	assertEquals(sessionShapeRow(undefined), null);
	assertEquals(sessionShapeRow({ sessionCount: 6 }), null);
});

test("sessionScheduleRow — a block, an ongoing listing, and a single sitting", () => {
	assertEquals(
		sessionScheduleRow({ sessionCount: 6, sessionMinutes: 45 })?.value,
		"Session 1 when you book",
	);
	assertEquals(
		sessionScheduleRow({ sessionMinutes: 45, sessionRolling: true })?.value,
		"One at a time",
	);
	assertEquals(sessionScheduleRow({ sessionCount: 1, sessionMinutes: 60 }), null);
	assertEquals(sessionScheduleRow(undefined), null);
});

test("protectionFor — Fair Exit is a stage mechanism, never a session's", () => {
	assertStringIncludes(protectionFor("pipeline")!.value, "Fair Exit");
	for (const archetype of ["session", "cohort"] as const) {
		const p = protectionFor(archetype)!;
		assertEquals(p.value, "Held in escrow");
		assertEquals(`${p.value} ${p.note} ${p.sentence}`.includes("Fair Exit"), false);
		assertEquals(`${p.note} ${p.sentence}`.includes("accept"), false);
	}
});

test("protectionFor — a sitting is refundable against itself, a seat against the first", () => {
	assertStringIncludes(protectionFor("session", 24)!.note, "24h before each session");
	assertStringIncludes(protectionFor("cohort", 24)!.note, "24h before the first session");
	assertStringIncludes(protectionFor("session", 36)!.sentence, "36h");
});

test("protectionFor — formats that do not escrow make no claim", () => {
	assertEquals(protectionFor("one_off"), null);
	assertEquals(protectionFor("product"), null);
});
