/** The reader every fold-aware script shares: what it says of a split screen, and of a browser that is silent. */
import { assertEquals, assertStrictEquals } from "@std/assert";
import { test } from "@projective/testing";
import {
	foldAxisOf,
	keepOffFold,
	segmentAround,
	type SegmentRect,
	viewportSegments,
} from "./viewport-segments.ts";

const rect = (left: number, top: number, right: number, bottom: number): SegmentRect => ({
	left,
	top,
	right,
	bottom,
});

const BOOK = [rect(0, 0, 380, 820), rect(400, 0, 780, 820)];
const LAPTOP = [rect(0, 0, 820, 390), rect(0, 390, 820, 780)];

test("segments: a browser without the API, or with nothing to say, is read as silent", () => {
	assertEquals(viewportSegments({}), []);
	assertEquals(viewportSegments({ viewport: null }), []);
	assertEquals(viewportSegments({ viewport: {} }), []);
	assertEquals(viewportSegments({ viewport: { segments: null } }), []);
	assertEquals(viewportSegments({ viewport: { segments: [] } }), []);
	assertEquals(viewportSegments(), []);
});

test("segments: an array-like list is read as it stands", () => {
	const frozen = { length: 2, 0: BOOK[0], 1: BOOK[1] };
	assertEquals(viewportSegments({ viewport: { segments: frozen } }), BOOK);
});

test("axis: beside is a fold down the screen, above is one across it, and three parts are neither", () => {
	assertEquals(foldAxisOf([]), "none");
	assertEquals(foldAxisOf([BOOK[0]]), "none");
	assertEquals(foldAxisOf(BOOK), "vertical");
	assertEquals(foldAxisOf(LAPTOP), "horizontal");
	assertEquals(foldAxisOf([...BOOK, rect(800, 0, 1180, 820)]), "none");
});

test("segment around: the one a control's centre is in, and the nearer one for a control on the hinge", () => {
	assertStrictEquals(segmentAround([], BOOK[0]), null);
	assertStrictEquals(segmentAround([rect(0, 0, 780, 820)], rect(10, 10, 20, 20)), null);
	assertStrictEquals(segmentAround(BOOK, rect(300, 10, 340, 50)), BOOK[0]);
	assertStrictEquals(segmentAround(BOOK, rect(700, 10, 740, 50)), BOOK[1]);
	assertStrictEquals(segmentAround(BOOK, rect(360, 10, 430, 50)), BOOK[1]);
	assertStrictEquals(segmentAround(LAPTOP, rect(700, 340, 740, 380)), LAPTOP[0]);
	assertStrictEquals(segmentAround(LAPTOP, rect(700, 400, 740, 440)), LAPTOP[1]);
});

test("keepOffFold: a box is moved wholly into the pane it is mostly over, and no further", () => {
	const book = [
		{ left: 0, top: 0, right: 400, bottom: 800 },
		{ left: 420, top: 0, right: 820, bottom: 800 },
	];
	const size = { width: 200, height: 300 };
	assertEquals(keepOffFold({ x: 250, y: 100 }, size, 8, undefined, book), { x: 192, y: 100 });
	assertEquals(keepOffFold({ x: 350, y: 700 }, size, 8, undefined, book), { x: 428, y: 492 });
	assertEquals(keepOffFold({ x: 500, y: 100 }, size, 8, undefined, book), { x: 500, y: 100 });
});

test("keepOffFold: a menu goes where the thing it belongs to is, and a flat screen moves nothing", () => {
	const stack = [
		{ left: 0, top: 0, right: 800, bottom: 400 },
		{ left: 0, top: 400, right: 800, bottom: 800 },
	];
	const size = { width: 200, height: 300 };
	const pressed = { left: 90, top: 380, right: 90, bottom: 380 };
	assertEquals(keepOffFold({ x: 90, y: 380 }, size, 8, pressed, stack), { x: 90, y: 92 });
	assertEquals(keepOffFold({ x: 90, y: 380 }, size, 8, pressed, []), { x: 90, y: 380 });
	assertEquals(keepOffFold({ x: 90, y: 380 }, size, 8, pressed, [stack[0]]), { x: 90, y: 380 });
});
