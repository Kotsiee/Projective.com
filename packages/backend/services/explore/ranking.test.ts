import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import {
	bestMatchScore,
	byScore,
	DISCOVERY_BOOST,
	discoveryTurn,
	earnsDiscoveryBoost,
	earnsStarterBoost,
	FALLBACK_PRIOR_MEAN,
	NO_WEIGHTS,
	PENALTY_CAP,
	priorMeanOf,
	RANKING_WEIGHT_KEYS,
	type RankingWeights,
	type RankSignals,
	resolveWeights,
	scoreItem,
} from "./ranking.ts";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";

/**
 * The discovery score's contract with PRODUCT_SPEC §Reputation & Discovery: a cold-start prior, the
 * newcomer Discovery Boost, delivery efficiency, Standing's multiplier and the trust
 * penalty — each pinned as a behaviour a reader of the spec would recognise, against the seeded
 * coefficients rather than numbers invented for the test.
 */

// #region Fixtures
const SEED = new URL(
	"../../../../supabase/migrations/00005050_seed_reference_data.sql",
	import.meta.url,
);

/** The `search.search_weights` rows exactly as the reference seed writes them. */
function seededRows(): Array<{ key: string; weight: number; is_active: boolean }> {
	const sql = readFileSync(SEED, "utf8");
	const block = sql.slice(sql.indexOf("INSERT INTO search.search_weights"));
	const rows = [
		...block.slice(0, block.indexOf(";")).matchAll(
			/\(\s*'([a-z_]+)',\s*'[^']*',\s*'[^']*',\s*'[a-z]+',\s*([\d.]+)\s*\)/g,
		),
	];
	return rows.map((m) => ({ key: m[1], weight: Number(m[2]), is_active: true }));
}

const WEIGHTS: RankingWeights = resolveWeights(seededRows()).weights;
const PRIOR = 4.5;

const ORG_TABLES = new URL(
	"../../../../supabase/migrations/00000011_tables_org.sql",
	import.meta.url,
);

/**
 * The efficiency composite a subject holds before Standing has measured it: the column default on
 * `org.entity_standing.reliability_efficiency`, the empty platform's baseline (Decision #587).
 */
function emptyPlatformBaseline(): number {
	const sql = readFileSync(ORG_TABLES, "utf8");
	const match = sql.match(/reliability_efficiency numeric\(5, 4\) NOT NULL DEFAULT ([\d.]+)/);
	if (!match) throw new Error("org.entity_standing.reliability_efficiency has no default");
	return Number(match[1]);
}

/** The seeded weight rows with one coefficient changed — the live tuning `search.fn_set_weight` does. */
function rowsWith(key: string, change: { weight?: number; is_active?: boolean }) {
	return seededRows().map((row) => row.key === key ? { ...row, ...change } : row);
}

/** A clean, long-standing second-rung seller with no reviews. */
function seller(extra: Partial<RankSignals> = {}): RankSignals {
	return { talent: true, standingLevel: 2, penalty: 0, tenureDays: 400, ...extra };
}

const total = (signals: RankSignals, weights = WEIGHTS) =>
	scoreItem(signals, { weights, priorMean: PRIOR }).total;
// #endregion

test("every coefficient the score reads is seeded, so a reset database reports none missing", () => {
	const { missing } = resolveWeights(seededRows());
	assertEquals(missing, []);
	for (const key of RANKING_WEIGHT_KEYS) assert(WEIGHTS[key] > 0, `${key} seeds a positive weight`);
});

test("an inactive, negative or absent weight scores as switched off; absent keys are reported", () => {
	const { weights, missing } = resolveWeights([
		{ key: "review_sentiment", weight: "1.75", is_active: true },
		{ key: "review_count", weight: 1, is_active: false },
		{ key: "deadline_fit", weight: -2, is_active: true },
	]);
	assertEquals(weights.review_sentiment, 1.75);
	assertEquals(weights.review_count, 0);
	assertEquals(weights.deadline_fit, 0);
	assertEquals(missing, [
		"reliability_efficiency",
		"discovery_boost",
		"starter_boost",
		"penalty",
		"interest_history",
		"text_relevance",
		"client_trust",
		"context_affinity",
	]);
	assertEquals(total(seller({ rating: { value: 5, count: 40 } }), NO_WEIGHTS), 0);
});

test("the cold-start prior: an unreviewed newcomer starts at the corpus mean, not at zero", () => {
	const unreviewed = scoreItem(seller(), { weights: WEIGHTS, priorMean: PRIOR });
	assertAlmostEquals(unreviewed.sentiment, WEIGHTS.review_sentiment * PRIOR / 5);
	const poorlyRated = scoreItem(seller({ rating: { value: 2, count: 20 } }), {
		weights: WEIGHTS,
		priorMean: PRIOR,
	});
	assert(unreviewed.sentiment > poorlyRated.sentiment);
});

test("the cold-start prior: one five-star review does not outrank fifty 4.9s", () => {
	const one = seller({ rating: { value: 5, count: 1 } });
	const fifty = seller({ rating: { value: 4.9, count: 50 } });
	assert(total(fifty) > total(one));
});

test("review volume saturates — five hundred reviews add no more than fifty", () => {
	const fifty = scoreItem(seller({ rating: { value: 4.8, count: 50 } }), {
		weights: WEIGHTS,
		priorMean: PRIOR,
	});
	const many = scoreItem(seller({ rating: { value: 4.8, count: 500 } }), {
		weights: WEIGHTS,
		priorMean: PRIOR,
	});
	assertAlmostEquals(fifty.volume, many.volume);
	assertAlmostEquals(fifty.volume, WEIGHTS.review_count);
});

test("the Fighting Chance: a newcomer with a clean record can outrank a veteran who delivers late", () => {
	const newcomer = seller({
		tenureDays: 12,
		standingLevel: 1,
		efficiency: emptyPlatformBaseline(),
	});
	const veteran = seller({
		rating: { value: 4.9, count: 60 },
		standingLevel: 3,
		standingWeightBp: 11_000,
		efficiency: 0.1,
	});
	assert(earnsDiscoveryBoost(newcomer));
	assert(total(newcomer) > total(veteran));
});

test("the Discovery Boost needs both: newer or first-rung, and clean", () => {
	const fresh = { tenureDays: 30, standingLevel: 2 };
	assert(earnsDiscoveryBoost(seller(fresh)));
	assert(
		earnsDiscoveryBoost(seller({ tenureDays: 900, standingLevel: 1 })),
		"first rung, long tenure",
	);
	assert(
		earnsDiscoveryBoost(seller({ ...fresh, rating: { value: 5, count: 1 } })),
		"short but clean",
	);
	assert(
		!earnsDiscoveryBoost(seller({ tenureDays: 400, standingLevel: 3 })),
		"neither new nor first-rung",
	);
	assert(!earnsDiscoveryBoost(seller({ ...fresh, penalty: 1 })), "an active penalty");
	assert(
		!earnsDiscoveryBoost(
			seller({ ...fresh, rating: { value: DISCOVERY_BOOST.cleanRating - 0.5, count: 3 } }),
		),
		"a rating under the clean bar",
	);
	assert(
		!earnsDiscoveryBoost({ penalty: 0, tenureDays: 1, standingLevel: 1 }),
		"a buyer's or a product's item never boosts",
	);
});

// #region Starter boost and turns (Decision #772)
/** A clean first-rung seller who joined this month, with no reviews. */
const newcomer = (extra: Partial<RankSignals> = {}) =>
	seller({ tenureDays: 12, standingLevel: 1, ...extra });

test("the starter boost: a newcomer with a verified portfolio gets it, an empty or unverified one only the base boost", () => {
	const score = (signals: RankSignals) =>
		scoreItem(signals, { weights: WEIGHTS, priorMean: PRIOR });
	const verified = score(newcomer({ verifiedPortfolio: true }));
	const unverified = score(newcomer({ verifiedPortfolio: false }));
	assertEquals(WEIGHTS.starter_boost, 0.75);
	assertAlmostEquals(verified.starter, 0.75);
	assertEquals(unverified.starter, 0);
	assertEquals(score(newcomer()).starter, 0, "an owner nobody vouched for reads as unverified");
	assertEquals(verified.boost, WEIGHTS.discovery_boost, "the base boost is untouched");
	assertEquals(unverified.boost, WEIGHTS.discovery_boost, "and stays with the unverified");
	assertAlmostEquals(verified.total - unverified.total, 0.75);
});

test("the starter boost fades by an equal step with each review and is gone at the dial's count", () => {
	const at = (count: number) =>
		scoreItem(newcomer({ verifiedPortfolio: true, rating: { value: 5, count } }), {
			weights: WEIGHTS,
			priorMean: PRIOR,
		}).starter;
	assertAlmostEquals(at(1), 0.75 * 0.8);
	assertAlmostEquals(at(4), 0.75 * 0.2);
	assertEquals(at(5), 0);
	assertEquals(at(40), 0);
});

test("a verified portfolio buys nothing without the Discovery Boost: not a settled, a penalised or a poorly rated seller", () => {
	const verifiedPortfolio = true;
	assert(earnsStarterBoost(newcomer({ verifiedPortfolio })));
	assert(!earnsStarterBoost(seller({ verifiedPortfolio, tenureDays: 400, standingLevel: 3 })));
	assert(!earnsStarterBoost(newcomer({ verifiedPortfolio, penalty: 1 })));
	assert(!earnsStarterBoost(newcomer({ verifiedPortfolio, rating: { value: 3, count: 1 } })));
	assert(
		!earnsStarterBoost(newcomer({ verifiedPortfolio, talent: false })),
		"not a listing to buy",
	);
});

test("the verification dial: switched off, every newcomer who earns the Discovery Boost gets the starter", () => {
	const open = { requiresVerified: false, fadeReviews: 5 };
	assert(earnsStarterBoost(newcomer(), open));
	assert(!earnsStarterBoost(seller({ tenureDays: 400, standingLevel: 3 }), open));
	assertAlmostEquals(
		scoreItem(newcomer(), { weights: WEIGHTS, priorMean: PRIOR, starter: open }).starter,
		0.75,
	);
	assertAlmostEquals(
		scoreItem(newcomer({ verifiedPortfolio: true, rating: { value: 5, count: 5 } }), {
			weights: WEIGHTS,
			priorMean: PRIOR,
			starter: { requiresVerified: true, fadeReviews: 10 },
		}).starter,
		0.375,
		1e-9,
		"the fade dial",
	);
});

test("turns move only a verified newcomer's starter boost, and nobody else's score", () => {
	const score = (signals: RankSignals) => total(signals);
	const low = score(newcomer({ verifiedPortfolio: true, turn: 0 }));
	const high = score(newcomer({ verifiedPortfolio: true, turn: 2 }));
	assertAlmostEquals(high - low, 2 * WEIGHTS.starter_boost);
	assertAlmostEquals(low, score(newcomer()), 1e-9, "the worst turn is the base boost alone");
	for (
		const signals of [
			newcomer(),
			seller({ verifiedPortfolio: true, tenureDays: 400, standingLevel: 3 }),
		]
	) assertEquals(score({ ...signals, turn: 0 }), score({ ...signals, turn: 2 }));
});

test("a turn is the same for every reader until the next one, and averages the full starter boost", () => {
	const hour = 3_600_000;
	const owners = Array.from(
		{ length: 4_000 },
		(_, i) => `a0000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
	);
	const slot = 1_000 * 6 * hour;
	assertEquals(discoveryTurn(owners[0], slot, 6), discoveryTurn(owners[0], slot + 6 * hour - 1, 6));
	assert(discoveryTurn(owners[0], slot, 6) !== discoveryTurn(owners[0], slot + 6 * hour, 6));
	const draws = owners.map((id) => discoveryTurn(id, slot, 6));
	const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
	assert(draws.every((d) => d >= 0 && d <= 2));
	assertAlmostEquals(mean(draws), 1, 0.03);
	assertAlmostEquals(draws.filter((d) => d < 0.5).length, 1_000, 120, "evenly spread");
	assertAlmostEquals(
		mean(Array.from({ length: 4_000 }, (_, i) => discoveryTurn(owners[7], slot + i * 6 * hour, 6))),
		1,
		0.03,
		"one owner, over the turns of two years",
	);
	assertEquals(discoveryTurn(owners[0], slot, 0), 1, "no turns");
});
// #endregion

test("Standing scales the earned terms by its rung multiplier and never shields a penalty", () => {
	const base = { rating: { value: 4.7, count: 30 }, efficiency: 0.8, penalty: 6 };
	const l1 = scoreItem(seller({ ...base, standingWeightBp: 10_000 }), {
		weights: WEIGHTS,
		priorMean: PRIOR,
	});
	const l5 = scoreItem(seller({ ...base, standingWeightBp: 12_000 }), {
		weights: WEIGHTS,
		priorMean: PRIOR,
	});
	assertEquals(l5.standing, 1.2);
	assertAlmostEquals(l5.penalty, l1.penalty);
	const earned = l1.sentiment + l1.volume + l1.efficiency + l1.boost;
	assertAlmostEquals(l5.total - l1.total, 0.2 * earned);
	assertAlmostEquals(l5.efficiency, l1.efficiency);
});

test("delivery efficiency: two sellers equal in all but efficiency rank in efficiency order, and a seller with no history ranks between them (Decision #587)", () => {
	const baseline = emptyPlatformBaseline();
	const reliable = seller({ efficiency: 0.95 });
	const slipping = seller({ efficiency: 0.3 });
	const noHistory = seller({ efficiency: baseline });
	assert(baseline > 0.3 && baseline < 0.95, "the baseline sits mid-field");
	assert(total(reliable) > total(noHistory), "efficient outranks the baseline");
	assert(total(noHistory) > total(slipping), "the baseline outranks inefficient");
	assertAlmostEquals(
		total(reliable) - total(slipping),
		WEIGHTS.reliability_efficiency * (0.95 - 0.3),
	);
	assertEquals(WEIGHTS.reliability_efficiency, 1.75);
});

test("delivery efficiency is earned: scaled by Standing, clamped to 0–1, and absent where no seller promises delivery", () => {
	const l1 = scoreItem(seller({ efficiency: 0.6 }), { weights: WEIGHTS, priorMean: PRIOR });
	const l5 = scoreItem(seller({ efficiency: 0.6, standingWeightBp: 12_000 }), {
		weights: WEIGHTS,
		priorMean: PRIOR,
	});
	assertAlmostEquals(l1.efficiency, WEIGHTS.reliability_efficiency * 0.6);
	assertAlmostEquals(l5.total - l1.total, 0.2 * (l1.sentiment + l1.efficiency));
	const over = scoreItem(seller({ efficiency: 1.4 }), { weights: WEIGHTS, priorMean: PRIOR });
	const under = scoreItem(seller({ efficiency: -0.2 }), { weights: WEIGHTS, priorMean: PRIOR });
	assertAlmostEquals(over.efficiency, WEIGHTS.reliability_efficiency);
	assertEquals(under.efficiency, 0);
	const product = scoreItem({ penalty: 0, tenureDays: 400, standingLevel: 2 }, {
		weights: WEIGHTS,
		priorMean: PRIOR,
	});
	assertEquals(product.efficiency, 0);
});

test("a trust penalty still dominates: the widest efficiency gap at Elite is smaller than a full-strength penalty", () => {
	const elite = { standingLevel: 5, standingWeightBp: 12_000, rating: { value: 4.9, count: 40 } };
	const perfectButPenalised = seller({ ...elite, efficiency: 1, penalty: PENALTY_CAP });
	const worstButClean = seller({ ...elite, efficiency: 0 });
	assert(total(worstButClean) > total(perfectButPenalised));
	const widestGap = 1.2 * WEIGHTS.reliability_efficiency;
	assert(widestGap < WEIGHTS.penalty, `${widestGap} < ${WEIGHTS.penalty}`);
	const penalised = scoreItem(perfectButPenalised, { weights: WEIGHTS, priorMean: PRIOR });
	assertAlmostEquals(penalised.penalty, -WEIGHTS.penalty);
});

test("efficiency weighs heavily: a reliable seller with no reviews outranks a slipping one with fifty five-star reviews", () => {
	const reliable = seller({ efficiency: 0.95 });
	const acclaimed = seller({ rating: { value: 5, count: 50 }, efficiency: 0.1 });
	assert(total(reliable) > total(acclaimed));
});

test("changing the reliability_efficiency coefficient in the weights moves the order without a code change", () => {
	const efficient = seller({ rating: { value: 4.2, count: 10 }, efficiency: 0.95 });
	const acclaimed = seller({ rating: { value: 5, count: 10 }, efficiency: 0.3 });
	assert(total(efficient) > total(acclaimed), "seeded: efficiency 1.75 leads");

	const turnedDown = resolveWeights(rowsWith("reliability_efficiency", { weight: 0.1 })).weights;
	assert(total(acclaimed, turnedDown) > total(efficient, turnedDown), "at 0.10 reviews lead");

	const switchedOff = resolveWeights(rowsWith("reliability_efficiency", { is_active: false }));
	assertEquals(switchedOff.weights.reliability_efficiency, 0);
	assertEquals(switchedOff.missing, []);
	assertEquals(
		scoreItem(efficient, { weights: switchedOff.weights, priorMean: PRIOR }).efficiency,
		0,
	);
});

test("the trust penalty de-ranks in proportion to severity, capped at full strength", () => {
	const clean = total(seller({ rating: { value: 4.8, count: 25 } }));
	const half = total(seller({ rating: { value: 4.8, count: 25 }, penalty: PENALTY_CAP / 2 }));
	const full = total(seller({ rating: { value: 4.8, count: 25 }, penalty: PENALTY_CAP }));
	const beyond = total(seller({ rating: { value: 4.8, count: 25 }, penalty: PENALTY_CAP * 4 }));
	assertAlmostEquals(clean - half, WEIGHTS.penalty / 2);
	assertAlmostEquals(clean - full, WEIGHTS.penalty);
	assertAlmostEquals(full, beyond);
});

test("the prior mean is the review-weighted corpus mean, with a fallback when nothing is rated", () => {
	assertAlmostEquals(
		priorMeanOf([{ value: 5, count: 3 }, { value: 4, count: 1 }, undefined]),
		4.75,
	);
	assertEquals(priorMeanOf([undefined, { value: 2, count: 0 }]), FALLBACK_PRIOR_MEAN);
});

test("best match adds text_relevance × the lexical match (0–1) to the quality score", () => {
	assertAlmostEquals(bestMatchScore(2, 0.5, WEIGHTS), 2 + WEIGHTS.text_relevance * 0.5);
	assertAlmostEquals(bestMatchScore(2, 1.7, WEIGHTS), 2 + WEIGHTS.text_relevance);
	assertEquals(bestMatchScore(2, -1, WEIGHTS), 2);
	assertEquals(
		bestMatchScore(-1.5, 0.9, NO_WEIGHTS),
		-1.5,
		"switched off, it is the quality score",
	);
});

test("byScore orders best first, then newest, then by id — never a tie", () => {
	const scores = new Map([["a", 2], ["b", 3], ["c", 2], ["d", 2]]);
	const items = [
		{ id: "d", createdAt: "2026-09-01" },
		{ id: "c", createdAt: "2026-10-01" },
		{ id: "a", createdAt: "2026-10-01" },
		{ id: "b", createdAt: "2026-01-01" },
		{ id: "z", createdAt: "2026-12-01" },
	];
	assertEquals([...items].sort(byScore(scores)).map((it) => it.id), ["b", "a", "c", "d", "z"]);
});

test("a warned client's opening falls by client_trust, unscaled by Standing (Decision #486 (C))", () => {
	const brief: RankSignals = { rating: { value: 2.6, count: 5 }, penalty: 0, tenureDays: 400 };
	const clear = scoreItem(brief, { weights: WEIGHTS, priorMean: PRIOR });
	const warned = scoreItem({ ...brief, clientWarned: true }, {
		weights: WEIGHTS,
		priorMean: PRIOR,
	});
	assertEquals(WEIGHTS.client_trust, 2.5);
	assertEquals(clear.clientTrust, 0);
	assertEquals(warned.clientTrust, -2.5);
	assertAlmostEquals(warned.total, clear.total - 2.5, 1e-9);
	const off = scoreItem({ ...brief, clientWarned: true }, {
		weights: { ...WEIGHTS, client_trust: 0 },
		priorMean: PRIOR,
	});
	assertAlmostEquals(off.total, clear.total, 1e-9);
});
