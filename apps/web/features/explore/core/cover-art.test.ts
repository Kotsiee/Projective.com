import { assert, assertEquals } from "@std/assert";
import { coverArt, coverPatternId } from "./cover-art.ts";
import { test } from "@projective/testing";

test("cover art is deterministic for a handle, and normalises case and the leading @", () => {
	assertEquals(coverArt("@Maya"), coverArt("maya"));
	assertEquals(coverArt("  maya "), coverArt("maya"));
	assertEquals(coverArt("studio-north"), coverArt("studio-north"));
});

test("every knob stays inside its documented range", () => {
	for (let i = 0; i < 500; i++) {
		const art = coverArt(`seller-${i}`);
		assert(art.angle >= 0 && art.angle < 360 && art.angle % 15 === 0, `angle ${art.angle}`);
		assert(art.mix >= 14 && art.mix <= 26, `mix ${art.mix}`);
		assert(art.scale >= 0.55 && art.scale <= 1.0 + 1e-9, `scale ${art.scale}`);
		assert(art.rotate >= 0 && art.rotate <= 42 && art.rotate % 3 === 0, `rotate ${art.rotate}`);
		assert(Number.isInteger(art.x) && art.x >= 0 && art.x < 128, `x ${art.x}`);
		assert(Number.isInteger(art.y) && art.y >= 0 && art.y < 128, `y ${art.y}`);
	}
});

test("a rail of new sellers does not repeat in step", () => {
	const covers = ["maya", "theo", "ines", "studio-north", "kite-collective", "orla"].map((h) =>
		JSON.stringify(coverArt(h))
	);
	assertEquals(new Set(covers).size, covers.length);
});

test("the pattern id is a safe document id", () => {
	assertEquals(coverPatternId("prf-9f2c"), "ex-cover-prf-9f2c");
	assertEquals(coverPatternId("a b/c#d"), "ex-cover-a-b-c-d");
});
