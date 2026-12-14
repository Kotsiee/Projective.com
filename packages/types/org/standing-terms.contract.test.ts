/**
 * The Reliability Index's TS mirrors against the SQL they restate (PM-WP5b; Decisions #597 (C), #609):
 * the terms `org.fn_recompute_standing` scores and the keys it writes, each weight dial and the value
 * `00005001` seeds, the minimum history and the baseline, and the point and composite arithmetic. A
 * change on either side fails here.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { readRepoFile } from "../core/table-contract.ts";
import {
	EFFICIENCY_TERMS,
	efficiencyComposite,
	efficiencyTermMeasured,
	STANDING_EFFICIENCY_BASELINE,
	STANDING_MIN_DELIVERY_HISTORY,
	STANDING_TERMS,
	StandingTermKey,
	standingTermPoints,
} from "./standing.ts";
import { test } from "@projective/testing";

const FNS = readRepoFile("supabase/migrations/00001030_functions_org_standing.sql").replaceAll(
	"\r\n",
	"\n",
);
const PARAMS = readRepoFile("supabase/migrations/00005001_seed_platform_params.sql").replaceAll(
	"\r\n",
	"\n",
);

/** `org.fn_recompute_standing`'s body. */
function recompute(): string {
	const at = FNS.indexOf("CREATE OR REPLACE FUNCTION org.fn_recompute_standing(");
	assert(at >= 0, "org.fn_recompute_standing is defined");
	return FNS.slice(at, FNS.indexOf("$$;", FNS.indexOf("AS $$", at)));
}

/** A seeded dial's value, as text. */
function seeded(key: string): string | null {
	return PARAMS.match(new RegExp(`\\('${key}', '([^']+)'::jsonb`))?.[1] ?? null;
}

test("standing terms — the recompute writes exactly the terms' keys, and the penalty", () => {
	const body = recompute();
	const block = body.slice(
		body.indexOf("v_components := pg_catalog.jsonb_build_object("),
		body.indexOf("v_score :="),
	);
	const keys = [...block.matchAll(/^\s+'([a-z_]+)',\s+(?:pg_catalog\.round|CASE)/gm)].map((m) =>
		m[1]
	);
	assertEquals(keys, [...StandingTermKey.options, "penalty"]);
	assertEquals(STANDING_TERMS.map((t) => t.key), StandingTermKey.options);
});

test("standing terms — every weight is a dial the recompute reads, seeded at its default", () => {
	const body = recompute();
	for (const term of STANDING_TERMS) {
		assert(
			body.includes(`org.fn_standing_dial('${term.dial}', ${term.defaultWeight})`),
			`${term.dial} is read with its default`,
		);
		assertEquals(seeded(term.dial), String(term.defaultWeight), `${term.dial} is seeded`);
	}
	assertEquals(STANDING_TERMS.reduce((s, t) => s + t.defaultWeight, 0), 100);
	assertEquals(
		STANDING_TERMS.filter((t) => t.defaultWeight === 0).map((t) => t.key),
		["estimate_accuracy", "load_resilience"],
	);
});

test("standing terms — the minimum history and the baseline are the seeded dials", () => {
	assertEquals(seeded("standing_min_delivery_history"), String(STANDING_MIN_DELIVERY_HISTORY));
	assertEquals(seeded("standing_efficiency_baseline"), String(STANDING_EFFICIENCY_BASELINE));
	assert(
		FNS.includes(
			`org.fn_standing_dial('standing_min_delivery_history', ${STANDING_MIN_DELIVERY_HISTORY})`,
		),
	);
	assert(
		FNS.includes(
			`org.fn_standing_dial('standing_efficiency_baseline', ${STANDING_EFFICIENCY_BASELINE})`,
		),
	);
});

test("standing terms — a term is measured from the minimum history, on its own evidence", () => {
	const record = {
		deliverySamples: 5,
		onTimeSamples: 3,
		estimateAccuracy: 0.8,
		loadResilience: null,
	};
	assert(efficiencyTermMeasured(record, "on_time"));
	assert(efficiencyTermMeasured(record, "estimate_accuracy"));
	assertFalse(efficiencyTermMeasured(record, "load_resilience"));
	assertFalse(efficiencyTermMeasured({ ...record, deliverySamples: 4 }, "on_time"));
	assertFalse(efficiencyTermMeasured({ ...record, onTimeSamples: 0 }, "on_time"));
	assert(efficiencyTermMeasured({ ...record, deliverySamples: 2 }, "on_time", 2));
	assertEquals([...EFFICIENCY_TERMS], ["on_time", "estimate_accuracy", "load_resilience"]);
});

test("standing terms — points are the weight's share of the total (#597 flag (c)), as the probe proves", () => {
	assertEquals(standingTermPoints(25, 100, 0.6667), 16.67);
	// reliability_inputs.sql region 5: the two new weights raised to 25, 150 weight points in all.
	assertEquals(standingTermPoints(25, 150, 0.6667), 11.11);
	assertEquals(standingTermPoints(25, 150, 0.4211), 7.02);
	assertEquals(standingTermPoints(0, 100, 1), 0);
	assertEquals(standingTermPoints(25, 0, 1), 0);
});

test("standing terms — the composite weighs the efficiency terms, and is on time alone at 0", () => {
	const figures = { on_time: 0.6667, estimate_accuracy: 0.6667, load_resilience: 0.4211 };
	assertEquals(
		efficiencyComposite({ on_time: 25, estimate_accuracy: 0, load_resilience: 0 }, figures),
		0.6667,
	);
	assertEquals(
		efficiencyComposite({ on_time: 25, estimate_accuracy: 25, load_resilience: 25 }, figures),
		0.5848,
	);
	assertEquals(
		efficiencyComposite({ on_time: 0, estimate_accuracy: 0, load_resilience: 0 }, figures),
		0.6667,
	);
});
