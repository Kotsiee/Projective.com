import { assert, assertFalse } from "@std/assert";
import { abandonsPress, isDismissPress, PRESS_SLOP } from "./backdrop-press.ts";
import { test } from "@projective/testing";

const at = (x: number, y: number) => ({ x, y });

test("a press that starts and ends on the scrim dismisses", () => {
	assert(isDismissPress(at(10, 10), at(10, 10), true));
	assert(isDismissPress(at(10, 10), at(10 + PRESS_SLOP, 10), true));
});

test("a press is given up when it is dragged off the scrim, and not when a finger lifts", () => {
	assert(abandonsPress(1));
	// A touch pointer leaves the element on release, with no button down, and its click comes after.
	assertFalse(abandonsPress(0));
});

test("a press that began inside the dialog never dismisses", () => {
	assertFalse(isDismissPress(null, at(10, 10), true));
});

test("a click whose target is a descendant of the surface never dismisses", () => {
	assertFalse(isDismissPress(at(10, 10), at(10, 10), false));
});

test("a drag released back over the scrim never dismisses", () => {
	assertFalse(isDismissPress(at(10, 10), at(10 + PRESS_SLOP + 1, 10), true));
	assertFalse(isDismissPress(at(10, 10), at(200, 300), true));
});
