import { assert, assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import type { HomeReliability } from "@projective/types/home";
import {
	isUnscored,
	nextRungLine,
	penaltyLine,
	reliabilityBars,
	ringView,
} from "./home-reliability.ts";

/** The words of the header's Reliability Index ring and its breakdown (Decision #767). */

const TERMS: HomeReliability["terms"] = [
	{ key: "completion", label: "Completion", score: 95, weight: 25, baseline: false },
	{ key: "on_time", label: "On-time delivery", score: 73.1, weight: 35, baseline: false },
	{ key: "reviews", label: "Review scores", score: 88, weight: 20, baseline: false },
	{ key: "dispute_free", label: "Dispute-free work", score: 100, weight: 15, baseline: false },
	{ key: "tenure", label: "Tenure", score: 40, weight: 5, baseline: false },
];

function reliability(over: Partial<HomeReliability> = {}): HomeReliability {
	return {
		score: 81.9,
		label: "Trusted",
		stagesCompleted: 60,
		terms: TERMS,
		penaltyPoints: 0,
		nextLabel: "Expert",
		scoreToNext: 0.1,
		stagesToNext: 0,
		...over,
	};
}

const baseline = (terms: HomeReliability["terms"]) =>
	terms.map((t) => (t.key === "on_time" ? { ...t, baseline: true } : t));

test("the ring rounds down, so a score short of a rung never reads as having reached it", () => {
	const ring = ringView(reliability());
	assertEquals([ring.percent, ring.figure], [81, "81%"]);
	assert(ring.label.includes("81%"));
	assertEquals(nextRungLine(reliability()), "1 more point to Expert");
});

test("a seller with nothing of their own to score reads New, not the platform's typical figures", () => {
	const fresh = reliability({ score: 17.5, stagesCompleted: 0, terms: baseline(TERMS) });
	assert(isUnscored(fresh));
	assertEquals([ringView(fresh).percent, ringView(fresh).figure], [0, "New"]);
	assertEquals(
		isUnscored(reliability({ stagesCompleted: 0 })),
		false,
		"measured overdue work shows the number",
	);
	assertEquals(isUnscored(reliability({ stagesCompleted: 1, terms: baseline(TERMS) })), false);
});

test("the bars: each term's share of the index, and a starting figure says it is one", () => {
	const bars = reliabilityBars(baseline(TERMS));
	assertEquals(bars.map((b) => [b.label, b.percent, b.facts[0]]), [
		["Completion", 95, "Counts for 25%"],
		["On-time delivery", 73, "Counts for 35%"],
		["Review scores", 88, "Counts for 20%"],
		["Dispute-free work", 100, "Counts for 15%"],
		["Tenure", 40, "Counts for 5%"],
	]);
	assertEquals(bars[1].facts[1], "Starting figure until you have 5 deliveries");
	assertEquals(bars[0].facts.length, 1);
	// The dials are weights, not percentages: at 150 in all, 25 counts for 17%.
	const heavier = TERMS.map((t) => (t.key === "on_time" ? { ...t, weight: 85 } : t));
	assertEquals(reliabilityBars(heavier)[0].facts[0], "Counts for 17%");
});

test("a part with nothing to score yet says so, and never reads as a 0% record", () => {
	const bars = reliabilityBars([
		{ key: "reviews", label: "Review scores", score: 0, weight: 20, baseline: false, empty: true },
		{ key: "dispute_free", label: "Dispute-free work", score: 0, weight: 15, baseline: false },
	]);
	assertEquals(bars.map((b) => b.figure), ["None yet", "0%"]);
	assertEquals(bars[0].facts[1], "Adds points from your first client review");
	assertEquals(bars[1].facts.length, 1);
});

test("what the next rung needs, and a penalty, each only when there is something to say", () => {
	assertEquals(
		nextRungLine(reliability({ scoreToNext: 1.6, stagesToNext: 11 })),
		"2 more points and 11 more stages to Expert",
	);
	assertEquals(nextRungLine(reliability({ nextLabel: null })), null);
	assertEquals(nextRungLine(reliability({ scoreToNext: 0 })), null);
	assertEquals(penaltyLine(reliability()), null);
	assertEquals(
		penaltyLine(reliability({ penaltyPoints: 12 })),
		"A penalty is taking 12 points off",
	);
	assertEquals(penaltyLine(reliability({ penaltyPoints: 1 })), "A penalty is taking 1 point off");
});
