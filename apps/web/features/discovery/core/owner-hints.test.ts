import { assertEquals } from "@std/assert";
import { simulatedScore } from "./score-model.ts";
import { ownerBlockPoints } from "./owner-hints.ts";
import { test } from "@projective/testing";

/** The empty blocks' hints (Decision #687): exact points only, by the anchor that opens the editor. */

test("open profile parts hint by anchor; the first service hints Services", () => {
	const gated = simulatedScore("gated", "freelancer", "ren")!;
	assertEquals(ownerBlockPoints(gated), { skills: 2, availability: 2, services: 5 });
});

test("the headline and the story are separate blocks, each hinting its own part", () => {
	const gated = simulatedScore("gated", "freelancer", "ren")!;
	const fresh = {
		...gated,
		checklist: gated.checklist.map((i) => ({
			...i,
			parts: i.parts.map((p) => ({ ...p, done: false })),
		})),
	};
	assertEquals(ownerBlockPoints(fresh), {
		photo: 2,
		headline: 2,
		story: 2,
		skills: 2,
		availability: 2,
		services: 5,
	});
});

test("nothing open, or no score, hints nothing", () => {
	assertEquals(ownerBlockPoints(simulatedScore("established", "freelancer", "ren")!), {});
	assertEquals(ownerBlockPoints(null), {});
});
