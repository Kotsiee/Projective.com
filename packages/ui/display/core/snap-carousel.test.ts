import { assertAlmostEquals, assertEquals } from "@std/assert";
import {
	clampSlide,
	glideDurationMs,
	glidePosition,
	keyStep,
	MAX_VELOCITY,
	MIN_FLING_VELOCITY,
	releaseVelocity,
	restSlide,
	scrollForSlide,
	slideAtScroll,
	stepSlide,
	wrapSlide,
} from "./snap-carousel.ts";
import { test } from "@projective/testing";

test("clampSlide and wrapSlide keep an index in range and tolerate an empty set", () => {
	assertEquals(clampSlide(-2, 3), 0);
	assertEquals(clampSlide(9, 3), 2);
	assertEquals(clampSlide(1.7, 3), 1);
	assertEquals(clampSlide(4, 0), 0);
	assertEquals(wrapSlide(3, 3), 0);
	assertEquals(wrapSlide(-1, 3), 2);
	assertEquals(wrapSlide(7, 3), 1);
	assertEquals(wrapSlide(0, 0), 0);
});

test("stepSlide wraps past either end when looping, and holds at the ends when not", () => {
	assertEquals(stepSlide(2, 1, 3, true), 0);
	assertEquals(stepSlide(0, -1, 3, true), 2);
	assertEquals(stepSlide(2, 1, 3, false), 2);
	assertEquals(stepSlide(0, -1, 3, false), 0);
	assertEquals(stepSlide(1, 1, 3, false), 2);
	// A stale index past a shrunken set is clamped before it steps.
	assertEquals(stepSlide(9, -1, 3, true), 1);
});

test("slideAtScroll and scrollForSlide agree in both writing directions", () => {
	assertEquals(slideAtScroll(0, 800, 4), 0);
	assertEquals(slideAtScroll(1210, 800, 4), 2);
	assertEquals(slideAtScroll(-1210, 800, 4), 2);
	assertEquals(slideAtScroll(99999, 800, 4), 3);
	assertEquals(slideAtScroll(400, 0, 4), 0);
	assertEquals(scrollForSlide(2, 800, false), 1600);
	assertEquals(scrollForSlide(2, 800, true), -1600);
	assertEquals(scrollForSlide(0, 800, true), 0);
	for (const rtl of [false, true]) {
		for (let i = 0; i < 4; i++) assertEquals(slideAtScroll(scrollForSlide(i, 640, rtl), 640, 4), i);
	}
});

test("keyStep follows the reading direction and ignores every other key", () => {
	assertEquals(keyStep("ArrowRight", false), 1);
	assertEquals(keyStep("ArrowLeft", false), -1);
	assertEquals(keyStep("ArrowRight", true), -1);
	assertEquals(keyStep("ArrowLeft", true), 1);
	assertEquals(keyStep("ArrowDown", false), 0);
	assertEquals(keyStep("Enter", false), 0);
});

test("releaseVelocity reads the recent slope, zero for a held pointer, capped", () => {
	assertEquals(releaseVelocity([{ t: 0, x: 0 }], 10), 0);
	assertEquals(releaseVelocity([{ t: 0, x: 0 }, { t: 50, x: 50 }], 55), 1);
	// Held still for longer than the idle window before letting go: no throw.
	assertEquals(releaseVelocity([{ t: 0, x: 0 }, { t: 50, x: 50 }], 200), 0);
	// Samples outside the window do not count.
	assertEquals(releaseVelocity([{ t: 0, x: 900 }, { t: 150, x: 0 }, { t: 200, x: -50 }], 205), -1);
	assertEquals(releaseVelocity([{ t: 0, x: 0 }, { t: 1, x: 500 }], 2), MAX_VELOCITY);
});

test("restSlide: a flick commits to exactly the next slide, a slow release to the nearest", () => {
	const base = { width: 800, count: 4, rtl: false };
	// A slow release rests on the nearest slide either side.
	assertEquals(restSlide({ ...base, position: 300, velocity: 0 }), 0);
	assertEquals(restSlide({ ...base, position: 500, velocity: 0 }), 1);
	// A flick 40px into the drag commits forward, and backward.
	assertEquals(restSlide({ ...base, position: 40, velocity: MIN_FLING_VELOCITY }), 1);
	assertEquals(restSlide({ ...base, position: 760, velocity: -0.5 }), 0);
	// The hardest throw still moves ONE slide from where the track is.
	assertEquals(restSlide({ ...base, position: 840, velocity: 6 }), 2);
	// Never past either end.
	assertEquals(restSlide({ ...base, position: 2420, velocity: 3 }), 3);
	assertEquals(restSlide({ ...base, position: -20, velocity: -3 }), 0);
	// Under RTL the scroll runs negative and the throw is mirrored.
	assertEquals(restSlide({ ...base, rtl: true, position: -40, velocity: -0.5 }), 1);
	assertEquals(restSlide({ ...base, rtl: true, position: -760, velocity: 0.5 }), 0);
	assertEquals(restSlide({ ...base, rtl: true, position: -500, velocity: 0 }), 1);
	assertEquals(restSlide({ ...base, count: 0, position: 40, velocity: 1 }), 0);
});

test("glidePosition approaches its target without passing it, in elapsed time", () => {
	assertEquals(glidePosition(0, 800, 0), 0);
	const a = glidePosition(0, 800, 100);
	const b = glidePosition(0, 800, 400);
	assertEquals(a > 0 && a < b && b < 800, true);
	assertAlmostEquals(glidePosition(0, 800, 10_000), 800, 1e-6);
	assertEquals(glideDurationMs(0.5), 0);
	assertEquals(glideDurationMs(800) > glideDurationMs(100), true);
	assertEquals(Math.abs(800 - glidePosition(0, 800, glideDurationMs(800))) <= 1.0001, true);
	// A snap, not a kinetic scroll: even a wide slide lands (and counts as arrived) inside a second.
	assertEquals(glideDurationMs(1600) < 1000, true);
	assertEquals(glidePosition(0, 800, 330) > 0.95 * 800, true);
});
