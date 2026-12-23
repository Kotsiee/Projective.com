import { assertEquals, assertStrictEquals } from "@std/assert";
import {
	appendLine,
	keyLines,
	type LineListItem,
	lineListKey,
	moveLine,
	pruneLine,
	removeLine,
	renameLine,
} from "./line-list-model.ts";
import { test } from "@projective/testing";

// #region Fixtures
/** Lines whose id is their first letter, so an expectation reads as the text it holds. */
const list = (...texts: string[]): LineListItem[] =>
	texts.map((text, i) => ({ id: `l${i}`, text }));

const texts = (lines: readonly LineListItem[]) => lines.map((l) => l.text);
const newId = () => "new";
// #endregion

// #region Edits
test("append trims, and refuses a blank line or a full list", () => {
	assertEquals(appendLine(list("a"), "  b ", "x"), [...list("a"), { id: "x", text: "b" }]);
	const lines = list("a", "b");
	assertStrictEquals(appendLine(lines, "   ", "x"), lines);
	assertStrictEquals(appendLine(lines, "c", "x", 2), lines);
});

test("rename, remove and move address a line by id", () => {
	const lines = list("a", "b", "c");
	assertEquals(texts(renameLine(lines, "l1", "B")), ["a", "B", "c"]);
	assertEquals(texts(removeLine(lines, "l0")), ["b", "c"]);
	assertEquals(texts(moveLine(lines, "l0", "l2")), ["b", "c", "a"]);
	assertEquals(texts(moveLine(lines, "l2", "l0")), ["c", "a", "b"]);
	assertStrictEquals(moveLine(lines, "l1", "l1"), lines);
	assertStrictEquals(moveLine(lines, "gone", "l1"), lines);
});

test("leaving a line removes it only when it is blank", () => {
	const lines = list("a", " ", "c");
	assertEquals(texts(pruneLine(lines, "l1")), ["a", "c"]);
	assertStrictEquals(pruneLine(lines, "l0"), lines);
	assertStrictEquals(pruneLine(lines, "gone"), lines);
});
// #endregion

// #region Keys
test("Enter opens a line below, and carries on in the composer after the last one", () => {
	const lines = list("a", "b");
	const middle = lineListKey(lines, "l0", "Enter", newId);
	assertEquals(texts(middle!.lines), ["a", "", "b"]);
	assertEquals(middle!.focus, { line: "new" });

	const last = lineListKey(lines, "l1", "Enter", newId);
	assertStrictEquals(last!.lines, lines);
	assertEquals(last!.focus, "composer");
});

test("Enter in a blank line removes it, and a full list opens no line", () => {
	const blank = lineListKey(list("a", "", "b"), "l1", "Enter", newId);
	assertEquals(texts(blank!.lines), ["a", "b"]);
	assertEquals(blank!.focus, "composer");

	const full = list("a", "b");
	assertStrictEquals(lineListKey(full, "l0", "Enter", newId, 2)!.lines, full);
});

test("Backspace removes an empty line and steps back, and is a plain delete otherwise", () => {
	const lines = list("a", "", "c");
	const step = lineListKey(lines, "l1", "Backspace", newId);
	assertEquals(texts(step!.lines), ["a", "c"]);
	assertEquals(step!.focus, { line: "l0" });

	assertEquals(lineListKey(list("", "b"), "l0", "Backspace", newId)!.focus, { line: "l1" });
	assertEquals(lineListKey(list(""), "l0", "Backspace", newId)!.focus, "composer");
	assertEquals(lineListKey(lines, "l0", "Backspace", newId), null);
	assertEquals(
		lineListKey(list(" "), "l0", "Backspace", newId),
		null,
		"a space is still a character",
	);
	assertEquals(lineListKey(lines, "l0", "a", newId), null);
});
// #endregion

// #region Plain strings
test("keyed strings keep their ids through an outside edit", () => {
	let n = 0;
	const id = () => `id${n++}`;
	const first = keyLines([], ["a", "b"], id);
	assertEquals(first.map((l) => l.id), ["id0", "id1"]);
	assertStrictEquals(keyLines(first, ["a", "b"], id), first, "nothing changed, nothing re-renders");
	const renamed = keyLines(first, ["a", "B", "c"], id);
	assertEquals(renamed.map((l) => l.id), ["id0", "id1", "id2"]);
	assertEquals(texts(renamed), ["a", "B", "c"]);
});
// #endregion
