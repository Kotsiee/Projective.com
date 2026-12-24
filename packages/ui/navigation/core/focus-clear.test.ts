/** Keyboard focus stays out from under the phone's pinned bars (DESIGN_SYSTEM.md §D.3). */
import { assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import { FOCUS_GAP_PX, scrollToClear } from "./focus-clear.ts";

const VIEW = 780;
const topBar = { top: 0, bottom: 48 };
const bottomBar = { top: 732, bottom: 780 };

test("focus-clear: from under the top bar the page moves down by what is hidden, and a little air", () => {
	assertEquals(scrollToClear({ top: 0, bottom: 20 }, topBar, VIEW), -48 - FOCUS_GAP_PX);
	assertEquals(scrollToClear({ top: 40, bottom: 60 }, topBar, VIEW), -8 - FOCUS_GAP_PX);
});

test("focus-clear: from under the bottom bar the page moves up by what is hidden", () => {
	assertEquals(scrollToClear({ top: 740, bottom: 780 }, bottomBar, VIEW), 48 + FOCUS_GAP_PX);
});

test("focus-clear: a control already clear is left where it is", () => {
	assertEquals(scrollToClear({ top: 100, bottom: 140 }, topBar, VIEW), 0);
	assertEquals(scrollToClear({ top: 600, bottom: 640 }, bottomBar, VIEW), 0);
});

test("focus-clear: a region taller than half the screen is never chased", () => {
	assertEquals(scrollToClear({ top: 0, bottom: 500 }, topBar, VIEW), 0);
});
