import { assertEquals } from "@std/assert";
import { busyUntilOf, standingComponentsOf } from "./wallet-standing.ts";
import { test } from "@projective/testing";

/** The seeded dials (00005001, Decision #767): the two efficiency terms at 0, history 5. */
const SEEDED = new Map<string, number>([
	["standing_weight_completion", 25],
	["standing_weight_on_time", 35],
	["standing_weight_reviews", 20],
	["standing_weight_dispute_free", 15],
	["standing_weight_tenure", 5],
	["standing_weight_estimate_accuracy", 0],
	["standing_weight_load_resilience", 0],
	["standing_min_delivery_history", 5],
]);

test("wallet standing — every term, in scoring order, at its dial's weight", () => {
	const parts = standingComponentsOf(null, SEEDED);
	assertEquals(parts.map((p) => [p.key, p.weight]), [
		["completion", 25],
		["on_time", 35],
		["reviews", 20],
		["dispute_free", 15],
		["tenure", 5],
		["estimate_accuracy", 0],
		["load_resilience", 0],
	]);
	// No row: nothing scored, and the efficiency terms read the baseline.
	assertEquals(parts.filter((p) => p.baseline).map((p) => p.key), [
		"on_time",
		"estimate_accuracy",
		"load_resilience",
	]);
	assertEquals(parts.every((p) => p.scored === 0), true);
});

test("wallet standing — points scale back to a 0–100 score, and a measured term is not at the baseline", () => {
	const parts = standingComponentsOf({
		components: {
			completion: "25.00",
			on_time: 29.17,
			reviews: 19.4,
			estimate_accuracy: 0,
			load_resilience: 0,
		},
		delivery_samples: 7,
		on_time_samples: 6,
		estimate_accuracy: "0.6667",
		load_resilience: null,
	}, SEEDED);
	const by = new Map(parts.map((p) => [p.key, p]));
	assertEquals(by.get("completion")?.scored, 100);
	assertEquals(by.get("on_time")?.scored, 83.3);
	assertEquals(by.get("reviews")?.scored, 97);
	assertEquals(by.get("on_time")?.baseline, false);
	assertEquals(by.get("estimate_accuracy")?.baseline, false);
	assertEquals(by.get("load_resilience")?.baseline, true);
	assertEquals(by.get("estimate_accuracy")?.scored, 0, "a term that weighs nothing scores nothing");
});

test("wallet standing — a raised dial is a share of the new total (#597 flag (c))", () => {
	const raised = new Map(SEEDED);
	raised.set("standing_weight_estimate_accuracy", 25);
	raised.set("standing_weight_load_resilience", 25);
	// reliability_inputs.sql region 5: 150 weight points, on time 0.8333 → 19.44 points.
	const parts = standingComponentsOf({
		components: { on_time: 19.44, estimate_accuracy: 11.11, load_resilience: 7.02 },
		delivery_samples: 7,
		on_time_samples: 6,
		estimate_accuracy: 0.6667,
		load_resilience: 0.4211,
	}, raised);
	const by = new Map(parts.map((p) => [p.key, p]));
	assertEquals(by.get("on_time")?.scored, 83.3);
	assertEquals(by.get("load_resilience")?.scored, 42.1);
	assertEquals(by.get("load_resilience")?.weight, 25);
});

test("wallet standing — a term with nothing to score is empty; a bad record is not (#767)", () => {
	const empty = (row: Parameters<typeof standingComponentsOf>[0]) =>
		standingComponentsOf(row, SEEDED).filter((p) => p.empty).map((p) => p.key);
	assertEquals(empty(null), ["completion", "reviews", "dispute_free"]);
	const row = {
		components: { completion: 25, reviews: 18, dispute_free: 0 },
		delivery_samples: 3,
		on_time_samples: 3,
		estimate_accuracy: null,
		load_resilience: null,
		client_rating_avg: "4.50",
		dispute_rate: "1.0000",
	};
	assertEquals(empty(row), [], "every escrow disputed is a record, and reads 0%");
	assertEquals(empty({ ...row, dispute_rate: "0.0000" }), ["dispute_free"], "no escrow yet");
});

test("wallet standing — only a person has a date their work in hand finishes (#769)", () => {
	const held = { busy_until: "2026-12-19T09:00:00Z" };
	assertEquals(busyUntilOf("freelancer", held), "2026-12-19T09:00:00Z");
	assertEquals(busyUntilOf("freelancer", { busy_until: null }), null, "nothing in hand");
	assertEquals(busyUntilOf("freelancer", null), null, "a new seller has no row");
	assertEquals(busyUntilOf("team", held), null, "a team's members each hold their own work");
});

test("wallet standing — below the minimum history every efficiency term is at the baseline", () => {
	const parts = standingComponentsOf({
		components: { on_time: 17.5 },
		delivery_samples: 3,
		on_time_samples: 3,
		estimate_accuracy: 1,
		load_resilience: 1,
	}, SEEDED);
	assertEquals(parts.filter((p) => p.baseline).length, 3);
	assertEquals(parts.find((p) => p.key === "on_time")?.scored, 50);
});
