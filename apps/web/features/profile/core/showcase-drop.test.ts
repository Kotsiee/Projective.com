import { assertEquals } from "@std/assert";
import { planShowcaseDrop } from "./showcase-drop.ts";
import { test } from "@projective/testing";

const file = (name: string, type: string) => new File([new Uint8Array(4)], name, { type });
const png = (n: string) => file(`${n}.png`, "image/png");
const mp4 = (n: string) => file(`${n}.mp4`, "video/mp4");
const plan = (files: File[], target: number | null, filled: number[]) => {
	const { drops, refused } = planShowcaseDrop(files, target, filled);
	return { at: drops.map((d) => [d.position, d.file.name]), refused };
};

test("the slot under the pointer fills first, then the empty slots in order", () => {
	assertEquals(plan([png("a"), png("b"), png("c")], 4, [1, 2, 4]), {
		at: [[4, "a.png"], [3, "b.png"], [5, "c.png"]],
		refused: null,
	});
});

test("a drop on the grid's gaps fills the empty slots in order", () => {
	assertEquals(plan([png("a"), mp4("b")], null, [2]).at, [[1, "a.png"], [3, "b.mp4"]]);
});

test("a video never lands on slot 1; it moves on to the next slot that may hold it", () => {
	assertEquals(plan([mp4("v"), png("p")], 1, []).at, [[2, "v.mp4"], [1, "p.png"]]);
	assertEquals(plan([mp4("v")], 1, [2, 3, 4, 5, 6]), {
		at: [],
		refused: "Slot 1 is your thumbnail, so it takes a picture.",
	});
});

test("a full showcase replaces only the target; the rest, and non-media, are named", () => {
	assertEquals(
		plan([png("a"), png("b"), file("c.pdf", "application/pdf")], 3, [1, 2, 3, 4, 5, 6]),
		{
			at: [[3, "a.png"]],
			refused: "Your showcase takes pictures and videos only. Your showcase holds 6; 1 didn't fit.",
		},
	);
	assertEquals(
		plan([file("m.glb", "")], null, []).refused,
		"Your showcase takes pictures and videos only.",
	);
});
