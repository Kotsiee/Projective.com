import { assertEquals } from "@std/assert";
import { itemsLine, publishedLabel, stepIndex, tileLabel } from "./work-grid.ts";
import { test } from "@projective/testing";

/** work-grid_test — the words Selected work's grid and inspector say about a piece (Decision #688). */

test("itemsLine — a mixed piece counts its items, then each kind", () => {
	assertEquals(
		itemsLine([{ kind: "video" }, { kind: "image" }, { kind: "model" }, { kind: "image" }]),
		["4 items", "1 video", "1 3D model", "2 pictures"],
	);
});

test("itemsLine — one item is just its kind", () => {
	assertEquals(itemsLine([{ kind: "model" }]), ["1 3D model"]);
	assertEquals(itemsLine([]), []);
});

test("publishedLabel — a readable date, none for nothing or junk", () => {
	assertEquals(publishedLabel("2026-11-02T10:00:00Z", "en-GB"), "2 Nov 2026");
	assertEquals(publishedLabel(undefined), null);
	assertEquals(publishedLabel("not a date"), null);
});

test("stepIndex — wraps both ways", () => {
	assertEquals(stepIndex(0, 3, -1), 2);
	assertEquals(stepIndex(2, 3, 1), 0);
	assertEquals(stepIndex(0, 0, 1), 0);
});

test("tileLabel — title, client, category and a count", () => {
	assertEquals(
		tileLabel({ title: "Lantern", client: "Helia", category: "Brand", items: [{} as never, {} as never] }),
		"Lantern, for Helia, Brand, 2 items",
	);
	assertEquals(tileLabel({ title: "Solo", category: "Work", items: [{} as never] }), "Solo, Work");
});
