import { assertEquals } from "@std/assert";
import { MIN_SPAN_MS, spanFromEnd, spanFromStart } from "./entry-span.ts";
import { test } from "@projective/testing";

const MIN = 60_000;
const T = Date.UTC(2026, 11, 9, 10, 0);
const HOUR = { start: T, end: T + 60 * MIN };

test("spanFromStart — moving the start carries the end and keeps the length", () => {
	assertEquals(spanFromStart(HOUR, T + 3 * 60 * MIN), {
		start: T + 3 * 60 * MIN,
		end: T + 4 * 60 * MIN,
	});
	assertEquals(spanFromStart(HOUR, T - 30 * MIN), { start: T - 30 * MIN, end: T + 30 * MIN });
});

test("spanFromStart — a start at or past an end it cannot carry pushes the end 5 minutes on", () => {
	const empty = { start: T, end: T };
	assertEquals(spanFromStart(empty, T + 10 * MIN), { start: T + 10 * MIN, end: T + 15 * MIN });
	const backwards = { start: T, end: T - 20 * MIN };
	assertEquals(spanFromStart(backwards, T), { start: T, end: T + MIN_SPAN_MS });
	const short = { start: T, end: T + 2 * MIN };
	assertEquals(spanFromStart(short, T + MIN), { start: T + MIN, end: T + 6 * MIN });
});

test("spanFromEnd — an end after the start only changes the length", () => {
	assertEquals(spanFromEnd(HOUR, T + 90 * MIN), { start: T, end: T + 90 * MIN });
	assertEquals(spanFromEnd(HOUR, T + 5 * MIN), { start: T, end: T + 5 * MIN });
});

test("spanFromEnd — an end within 5 minutes of the start, or before it, pulls the start", () => {
	assertEquals(spanFromEnd(HOUR, T + 2 * MIN), { start: T - 3 * MIN, end: T + 2 * MIN });
	assertEquals(spanFromEnd(HOUR, T), { start: T - 5 * MIN, end: T });
	assertEquals(spanFromEnd(HOUR, T - 2 * 60 * MIN), {
		start: T - 2 * 60 * MIN - 5 * MIN,
		end: T - 2 * 60 * MIN,
	});
});

test("the clamp never leaves an Event shorter than five minutes", () => {
	for (const at of [T - 600 * MIN, T - MIN, T, T + MIN, T + 600 * MIN]) {
		const fromEnd = spanFromEnd(HOUR, at);
		const fromStart = spanFromStart({ start: T, end: T }, at);
		assertEquals(fromEnd.end - fromEnd.start >= MIN_SPAN_MS, true);
		assertEquals(fromStart.end - fromStart.start >= MIN_SPAN_MS, true);
	}
});
