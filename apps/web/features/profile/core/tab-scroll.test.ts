import { assertEquals } from "@std/assert";
import { tabSwitchLanding } from "./tab-scroll.ts";
import { test } from "@projective/testing";

/**
 * The in-place tab switch's landing rule (Decision #689), pinned at a fixed geometry: a tab bar whose
 * natural top is at 1004 and pins at 104, so it is exactly pinned at scrollY 900. Each case is a
 * claim about where a reader ends up after pressing a tab — the failure mode is a page that jumps
 * somewhere the reader did not ask to go.
 */

const barTop = 1004;
const pinned = 104;

test("above the bar, the reader stays exactly where they are", () => {
	assertEquals(tabSwitchLanding({ scrollY: 0, barTop, pinned, maxScroll: 5000 }), null);
	assertEquals(tabSwitchLanding({ scrollY: 640, barTop, pinned, maxScroll: 5000 }), null);
});

test("with the bar exactly on its line, nothing moves", () => {
	assertEquals(tabSwitchLanding({ scrollY: 900, barTop, pinned, maxScroll: 5000 }), null);
	assertEquals(tabSwitchLanding({ scrollY: 900.4, barTop, pinned, maxScroll: 5000 }), null);
});

test("inside the old section, the reader lands at the top of the new one", () => {
	assertEquals(tabSwitchLanding({ scrollY: 2504, barTop, pinned, maxScroll: 5000 }), 900);
});

test("a new section shorter than the screen lands as close to its top as the page allows", () => {
	assertEquals(tabSwitchLanding({ scrollY: 2504, barTop, pinned, maxScroll: 700 }), 700);
});

test("a bar pinned above the page's top never asks for a negative scroll", () => {
	assertEquals(tabSwitchLanding({ scrollY: 300, barTop: 50, pinned, maxScroll: 5000 }), 0);
});
