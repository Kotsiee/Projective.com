import { assertEquals } from "@std/assert";
import { revealOffset, tabPage, tabsOverflow } from "./tab-scroller.ts";
import { test } from "@projective/testing";

test("tabsOverflow — tabs that fit, or miss by a rounded pixel, need no chevrons", () => {
	assertEquals(tabsOverflow(300, 400), false);
	assertEquals(tabsOverflow(401, 400), false);
	assertEquals(tabsOverflow(402, 400), true);
});

test("tabsOverflow — a scroller not laid out yet never overflows", () => {
	assertEquals(tabsOverflow(300, 0), false);
});

test("tabPage — three quarters of the visible tabs", () => {
	assertEquals(tabPage(400), 300);
	assertEquals(tabPage(0), 0);
});

test("revealOffset — moves only for a tab cut at an edge", () => {
	const track = { left: 100, right: 300 };
	assertEquals(revealOffset(track, { left: 120, right: 200 }), 0);
	assertEquals(revealOffset(track, { left: 60, right: 140 }), -40);
	assertEquals(revealOffset(track, { left: 260, right: 350 }), 50);
});

test("revealOffset — a tab wider than the track lands on its leading edge", () => {
	assertEquals(revealOffset({ left: 100, right: 200 }, { left: 130, right: 400 }), 30);
});
