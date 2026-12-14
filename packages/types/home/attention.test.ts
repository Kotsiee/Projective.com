import { assertEquals } from "@std/assert";
import { DUE_SOON_MS, rankAttention, urgencyOf } from "./attention.ts";
import type { HomeAttentionItem } from "./view-model.ts";
import { test } from "@projective/testing";

/** The queue's one urgency rule and its order: overdue, due soon, open; nearest deadline first. */

const NOW = Date.parse("2026-11-30T12:00:00.000Z");
const at = (ms: number) => new Date(NOW + ms).toISOString();
const HOUR = 3_600_000;

function item(
	id: string,
	dueAt: string | null,
	since: string | null = null,
): Omit<HomeAttentionItem, "urgency"> {
	return {
		id,
		kind: "ticket_in_progress",
		side: "seller",
		title: id,
		context: [],
		href: "/projects",
		dueAt,
		since,
		amount: null,
	};
}

// #region Urgency
test("a deadline passed is overdue — the instant itself included", () => {
	assertEquals(urgencyOf(at(-1), NOW), "overdue");
	assertEquals(urgencyOf(at(0), NOW), "overdue");
});

test("a deadline inside a day is due soon, the day's edge included; beyond it is open", () => {
	assertEquals(urgencyOf(at(1), NOW), "due_soon");
	assertEquals(urgencyOf(at(DUE_SOON_MS), NOW), "due_soon");
	assertEquals(urgencyOf(at(DUE_SOON_MS + 1), NOW), "open");
});

test("no deadline, or one that does not parse, is open", () => {
	assertEquals(urgencyOf(null, NOW), "open");
	assertEquals(urgencyOf("not a date", NOW), "open");
});
// #endregion

// #region Order
test("the queue reads overdue, then due soon, then open, nearest deadline first in each", () => {
	const ranked = rankAttention([
		item("open-far", at(72 * HOUR)),
		item("soon-late", at(20 * HOUR)),
		item("overdue-recent", at(-HOUR)),
		item("soon-early", at(2 * HOUR)),
		item("overdue-old", at(-48 * HOUR)),
		item("open-none", null),
	], NOW);
	assertEquals(ranked.map((i) => i.id), [
		"overdue-old",
		"overdue-recent",
		"soon-early",
		"soon-late",
		"open-far",
		"open-none",
	]);
	assertEquals(ranked.map((i) => i.urgency), [
		"overdue",
		"overdue",
		"due_soon",
		"due_soon",
		"open",
		"open",
	]);
});

test("without deadlines the longest-waiting comes first, then the id decides", () => {
	const ranked = rankAttention([
		item("b", null, at(-HOUR)),
		item("c", null, null),
		item("a", null, at(-HOUR)),
		item("d", null, at(-3 * HOUR)),
	], NOW);
	assertEquals(ranked.map((i) => i.id), ["d", "a", "b", "c"]);
});

test("an id seen twice is kept once — the first", () => {
	const ranked = rankAttention([item("x", at(HOUR)), { ...item("x", null), title: "second" }], NOW);
	assertEquals(ranked.length, 1);
	assertEquals(ranked[0].title, "x");
});

test("ranking leaves its input untouched", () => {
	const input = [item("b", at(2 * HOUR)), item("a", at(HOUR))];
	rankAttention(input, NOW);
	assertEquals(input.map((i) => i.id), ["b", "a"]);
});
// #endregion
