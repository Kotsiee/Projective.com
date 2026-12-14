import { assertEquals } from "jsr:@std/assert@^1";
import { COVER_RATIO_MAX, COVER_RATIO_MIN, stageFitFor } from "./media-fit.ts";
import { test } from "@projective/testing";

/**
 * The stage's fit rule, pinned at its edges. A wrong answer here is silent: a cropped headline looks
 * like a design choice until somebody reads the poster it was cut from.
 */

test("stageFitFor — standard landscape fills the stage", () => {
	assertEquals(stageFitFor(1600, 1000), "cover"); // 16:10, the stage's own ratio
	assertEquals(stageFitFor(1920, 1080), "cover"); // 16:9
	assertEquals(stageFitFor(1500, 1000), "cover"); // 3:2
});

test("stageFitFor — the band's edges are inclusive", () => {
	assertEquals(stageFitFor(COVER_RATIO_MIN * 1000, 1000), "cover");
	assertEquals(stageFitFor(COVER_RATIO_MAX * 1000, 1000), "cover");
	assertEquals(stageFitFor(1349, 1000), "contain");
	assertEquals(stageFitFor(1951, 1000), "contain");
});

test("stageFitFor — square, portrait and very wide pictures keep every edge", () => {
	assertEquals(stageFitFor(1000, 1000), "contain"); // 1:1 mark
	assertEquals(stageFitFor(800, 1000), "contain"); // 4:5 poster
	assertEquals(stageFitFor(1200, 900), "contain"); // 4:3 — would lose a fifth of its height
	assertEquals(stageFitFor(831, 369), "contain"); // a 2.25:1 banner
});

test("stageFitFor — an unmeasured or broken picture never crops", () => {
	assertEquals(stageFitFor(0, 0), "contain");
	assertEquals(stageFitFor(1200, 0), "contain");
	assertEquals(stageFitFor(Number.NaN, 800), "contain");
	assertEquals(stageFitFor(Number.POSITIVE_INFINITY, 800), "contain");
});
