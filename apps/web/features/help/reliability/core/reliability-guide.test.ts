import { assert, assertEquals } from "@std/assert";
import { STANDING_TERMS } from "@projective/types/org";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";
import { RELIABILITY_LADDER, reliabilityGuide } from "./reliability-guide.ts";

/**
 * `/help/reliability-index`'s model (Decision #767): every figure the page quotes is one the index uses.
 */

const LEVELS = readFileSync(
	new URL(
		"../../../../../../supabase/migrations/00005020_seed_standing_levels.sql",
		import.meta.url,
	),
	"utf8",
);

test("reliability guide — every term that weighs anything, heaviest first, and the shares make 100%", () => {
	const { terms } = reliabilityGuide();
	assertEquals(terms.map((t) => [t.key, t.share]), [
		["on_time", "35%"],
		["completion", "25%"],
		["reviews", "20%"],
		["dispute_free", "15%"],
		["tenure", "5%"],
	]);
	assertEquals(terms.length, STANDING_TERMS.filter((t) => t.defaultWeight > 0).length);
	assert(terms.every((t) => t.body.length > 0), "each term says what it measures");
});

test("reliability guide — the lateness examples are the curve's own figures", () => {
	const { examples, average } = reliabilityGuide();
	assertEquals(examples.map((e) => e.credit), ["100%", "50%", "73%", "27%", "85%", "44%", "15%"]);
	assertEquals(average, "85%");
});

test("reliability guide — how old work fades is the curve's own figures", () => {
	const { recency } = reliabilityGuide();
	assertEquals(recency.map((r) => r.credit), ["100%", "71%", "50%", "25%"]);
});

test("reliability guide — the ladder is the seeded one", () => {
	const seeded = [
		...LEVELS.matchAll(/\((\d),\s*'l\d_\w+',\s*'(\w+)',\s*([\d.]+),\s*(\d+),/g),
	].map((m) => ({
		level: Number(m[1]),
		label: m[2],
		minScore: Number(m[3]),
		minStages: Number(m[4]),
	}));
	assertEquals([...RELIABILITY_LADDER], seeded);
});
