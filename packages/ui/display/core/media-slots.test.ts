import { assertEquals } from "@std/assert";
import {
	denseCells,
	emptyIndices,
	filledIndices,
	moveCells,
	nextSlotTarget,
} from "./media-slots.ts";
import { test } from "@projective/testing";

// #region Reading
test("filled and empty indices read a sparse row", () => {
	const cells = ["a", null, "c", null, "e"];
	assertEquals(filledIndices(cells), [0, 2, 4]);
	assertEquals(emptyIndices(cells), [1, 3]);
});

test("denseCells puts the items first and pads with empties", () => {
	assertEquals(denseCells(["a", "b"], 5), ["a", "b", null, null, null]);
	assertEquals(denseCells([], 3), [null, null, null]);
});
// #endregion

// #region moveCells
test("a dense move is an insert: slot 3 dragged onto slot 1 becomes the cover", () => {
	assertEquals(moveCells(["a", "b", "c", null, null], 2, 0), ["c", "a", "b", null, null]);
	assertEquals(moveCells(["a", "b", "c", null, null], 0, 2), ["b", "c", "a", null, null]);
});

test("a sparse move keeps every gap a gap", () => {
	// Slots 1, 3 and 6 filled: the item in 6 moves to 1's place, the rest step along the filled run.
	const cells = ["a", null, "c", null, null, "f"];
	assertEquals(moveCells(cells, 5, 0), ["f", null, "a", null, null, "c"]);
	assertEquals(moveCells(cells, 0, 2), ["c", null, "a", null, null, "f"]);
});

test("a move onto an empty slot, onto itself or out of range changes nothing", () => {
	const cells = ["a", null, "c"];
	assertEquals(moveCells(cells, 0, 1), cells);
	assertEquals(moveCells(cells, 2, 2), cells);
	assertEquals(moveCells(cells, 0, 9), cells);
	assertEquals(moveCells(cells, -1, 0), cells);
});

test("moveCells never mutates its input", () => {
	const cells = ["a", "b", "c"];
	moveCells(cells, 2, 0);
	assertEquals(cells, ["a", "b", "c"]);
});
// #endregion

// #region nextSlotTarget
test("the keyboard steps through the filled run in reading order and clamps at the ends", () => {
	const filled = [0, 2, 4];
	assertEquals(nextSlotTarget(filled, 2, "ArrowRight"), 4);
	assertEquals(nextSlotTarget(filled, 2, "ArrowDown"), 4);
	assertEquals(nextSlotTarget(filled, 2, "ArrowLeft"), 0);
	assertEquals(nextSlotTarget(filled, 2, "ArrowUp"), 0);
	assertEquals(nextSlotTarget(filled, 4, "ArrowRight"), 4);
	assertEquals(nextSlotTarget(filled, 0, "ArrowLeft"), 0);
	assertEquals(nextSlotTarget(filled, 2, "Home"), 0);
	assertEquals(nextSlotTarget(filled, 0, "End"), 4);
});

test("any other key, or an unfilled start, answers null", () => {
	assertEquals(nextSlotTarget([0, 1], 0, "a"), null);
	assertEquals(nextSlotTarget([0, 1], 3, "ArrowRight"), null);
	assertEquals(nextSlotTarget([], 0, "ArrowRight"), null);
});
// #endregion
