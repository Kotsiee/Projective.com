import { assert, assertEquals } from "@std/assert";
import {
	DISCOVERY_FACTORS,
	DISCOVERY_JOURNEY,
	DISCOVERY_RAIL_MIN_SCORE_DEFAULT,
	DISCOVERY_SCORE_MAX,
	DISCOVERY_SETUP_POINTS,
	DISCOVERY_STEP_STAGES,
	DISCOVERY_TIER_FLOOR,
	DiscoveryChecklistItemSchema,
	discoveryJourneyPhase,
	discoverySetupComplete,
	DiscoveryStage,
	discoveryStageComplete,
	discoveryStageOf,
	discoveryStageUnlocked,
	discoveryStepRequired,
	discoveryTierOf,
	FREELANCER_PROFILE_PARTS,
	FREELANCER_SETUP_STEPS,
	FREELANCER_STEP_GROUPS,
	growthActions,
	TEAM_PROFILE_PARTS,
	TEAM_SETUP_STEPS,
} from "./discovery-score.ts";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";

/**
 * The Discovery Score's contract (Decisions #670, #675): every step, factor, signal, weight and tier
 * cut-off in `discovery-score.ts` is the SQL's (00001400), the phases sum to 40 and 60, and the
 * engine reads no plan, entitlement, subscription, promotion, billing or wallet — the score is earned
 * only (zero pay-to-win). A drift on either side fails here.
 */

// #region The SQL
const SQL = readFileSync(
	new URL("../../../supabase/migrations/00001400_functions_search.sql", import.meta.url),
	"utf8",
).replace(/\r\n/g, "\n");

/** The Discovery Score region, comments stripped (they may name what the code must never read). */
const REGION = (() => {
	const start = SQL.indexOf("-- #region Discovery Score");
	const end = SQL.indexOf("-- #endregion", start);
	assert(start >= 0 && end > start, "00001400 holds the Discovery Score region");
	return SQL.slice(start, end).replace(/--[^\n]*/g, "");
})();

/** One function's body. */
function body(fn: string): string {
	const start = REGION.indexOf(`CREATE OR REPLACE FUNCTION search.${fn}(`);
	assert(start >= 0, `search.${fn} is defined`);
	return REGION.slice(start, REGION.indexOf("\n$$;", start));
}

/** A function's steps, in order: `[id, points]`. */
function steps(fn: string): [string, number][] {
	return [
		...body(fn).matchAll(/fn_discovery_step\('([a-z_]+)', '(?:[^']|'')+',[\s\S]*?END,\s*(\d+),/g),
	]
		.map((m) => [m[1], Number(m[2])]);
}

/** Every signal and factor the region defines: `[id, points]`, per function body. */
function signals(text: string): [string, number][] {
	return [...text.matchAll(/fn_discovery_signal\('([a-z_]+)', '(?:[^']|'')+', (\d+),/g)]
		.map((m) => [m[1], Number(m[2])]);
}

function factors(text: string): [string, number][] {
	return [...text.matchAll(/fn_discovery_factor\('([a-z]+)', '(?:[^']|'')+', (\d+),/g)]
		.map((m) => [m[1], Number(m[2])]);
}
// #endregion

// #region Weights
test("the setup steps are the SQL's, in order, and each subject's sum to 40", () => {
	assertEquals(
		steps("fn_compute_freelancer_discovery_score"),
		FREELANCER_SETUP_STEPS.map((s) => [s.id, s.points]),
	);
	assertEquals(
		steps("fn_compute_team_discovery_score"),
		TEAM_SETUP_STEPS.map((s) => [s.id, s.points]),
	);
	for (const list of [FREELANCER_SETUP_STEPS, TEAM_SETUP_STEPS]) {
		assertEquals(list.reduce((sum, s) => sum + s.points, 0), DISCOVERY_SETUP_POINTS);
	}
});

test("the growth factors and their signals are the SQL's, and sum to 60", () => {
	const shared = [
		body("fn_discovery_catalog_factor"),
		body("fn_discovery_ratings_factor"),
		body("fn_discovery_standing_factor"),
	].join("\n");
	for (const fn of ["fn_compute_freelancer_discovery_score", "fn_compute_team_discovery_score"]) {
		const text = shared + "\n" + body(fn);
		assertEquals(factors(text), DISCOVERY_FACTORS.map((f) => [f.id, f.points]), fn);
		assertEquals(
			signals(text),
			DISCOVERY_FACTORS.flatMap((f) => f.signals.map((s) => [s.id, s.points])),
			fn,
		);
	}
	for (const f of DISCOVERY_FACTORS) {
		assertEquals(f.signals.reduce((sum, s) => sum + s.points, 0), f.points, f.id);
	}
	assertEquals(
		DISCOVERY_FACTORS.reduce((sum, f) => sum + f.points, 0),
		DISCOVERY_SCORE_MAX - DISCOVERY_SETUP_POINTS,
	);
});

test("the profile step's parts are the SQL's, in order, and sum to the step (Decision #687)", () => {
	const parts = [
		...body("fn_compute_freelancer_discovery_score").matchAll(
			/fn_discovery_part\('([a-z_]+)', '(?:[^']|'')+', (\d+),/g,
		),
	].map((m) => [m[1], Number(m[2])]);
	assertEquals(parts, FREELANCER_PROFILE_PARTS.map((p) => [p.id, p.points]));
	const profile = FREELANCER_SETUP_STEPS.find((s) => s.id === "setup_profile")!;
	assertEquals(FREELANCER_PROFILE_PARTS.reduce((sum, p) => sum + p.points, 0), profile.points);
	assert(body("fn_discovery_step").includes("'parts'"), "a step carries its parts");
});

test("a team's profile step's parts are the SQL's, in order, and sum to the step (Decision #719)", () => {
	const parts = [
		...body("fn_compute_team_discovery_score").matchAll(
			/fn_discovery_part\('([a-z_]+)', '(?:[^']|'')+', (\d+),/g,
		),
	].map((m) => [m[1], Number(m[2])]);
	assertEquals(parts, TEAM_PROFILE_PARTS.map((p) => [p.id, p.points]));
	const profile = TEAM_SETUP_STEPS.find((s) => s.id === "setup_team_profile")!;
	assertEquals(TEAM_PROFILE_PARTS.reduce((sum, p) => sum + p.points, 0), profile.points);
});

test("a step from an older cached document parses with no parts", () => {
	const item = DiscoveryChecklistItemSchema.parse({
		id: "setup_account",
		title: "Verify email & account details",
		subtitle: "",
		points: 5,
		earned: 5,
		completed: true,
		href: "/settings/account",
		unlocks: null,
	});
	assertEquals(item.parts, []);
	assertEquals(item.group, null, "and in no group of alternatives");
});

/** Each step call of a function and the group its last argument names, or `null`. */
function stepGroups(fn: string): Record<string, string | null> {
	return Object.fromEntries(
		body(fn).split("search.fn_discovery_step(").slice(1).map((call) => {
			const id = call.match(/^'([a-z_]+)'/)?.[1] ?? "";
			// The call ends at the next step or the array's close; its group is the literal after the parts.
			const group = call.match(/'\[\]'::jsonb,\s*'([a-z_]+)'[,)]/)?.[1] ?? null;
			return [id, group];
		}),
	);
}

/** Each step call of a function and the journey phase it names (`p_stage => '…'`), or `null`. */
function stepStages(fn: string): [string, string | null][] {
	return body(fn).split("search.fn_discovery_step(").slice(1).map((call) => [
		call.match(/^'([a-z_]+)'/)?.[1] ?? "",
		call.match(/p_stage => '([a-z_]+)'/)?.[1] ?? null,
	]);
}

test("every step names its journey phase, the SQL's as the types' (Decision #690)", () => {
	for (const fn of ["fn_compute_freelancer_discovery_score", "fn_compute_team_discovery_score"]) {
		for (const [id, stage] of stepStages(fn)) {
			assert(stage !== null, `${fn}: ${id} names no stage`);
			assertEquals(stage, DISCOVERY_STEP_STAGES[id], `${fn}: ${id}`);
			assert(DiscoveryStage.options.includes(stage as DiscoveryStage), `${id}: ${stage}`);
		}
	}
	assertEquals(
		Object.keys(DISCOVERY_STEP_STAGES).sort(),
		[...FREELANCER_SETUP_STEPS, ...TEAM_SETUP_STEPS].map((s) => s.id).sort(),
		"the table names every step and nothing else",
	);
	assert(body("fn_discovery_step").includes("'stage', p_stage"), "a step carries its stage");
	// The steps run in journey order: no step of a later phase before one of an earlier phase.
	const order = DiscoveryStage.options;
	for (const list of [FREELANCER_SETUP_STEPS, TEAM_SETUP_STEPS]) {
		const ranks = list.map((s) => order.indexOf(DISCOVERY_STEP_STAGES[s.id]));
		assertEquals(ranks, [...ranks].sort((a, b) => a - b));
	}
});

test("an older cached step with no stage reads its phase from the table (Decision #690)", () => {
	const item = DiscoveryChecklistItemSchema.parse({
		id: "setup_first_service",
		title: "Publish a service",
		subtitle: "",
		points: 5,
		earned: 0,
		completed: false,
		href: "/catalogue?create=service",
		unlocks: null,
	});
	assertEquals(item.stage, null);
	assertEquals(discoveryStageOf(item), "go_live");
	assertEquals(discoveryStageOf({ id: "setup_unknown", stage: null }), "trust");
});

test("the journey — Go live waits for Profile & trust; the phase is the first one open", () => {
	const step = (id: string, completed: boolean, group: string | null = null) => ({
		id,
		completed,
		group,
		stage: DISCOVERY_STEP_STAGES[id],
	});
	const trustOpen = [
		step("setup_account", true),
		step("setup_profile", false),
		step("setup_identity", true),
		step("setup_payout", true),
		step("setup_first_service", true, "first_offer"),
		step("setup_first_product", false, "first_offer"),
		step("setup_first_proposal", false, "first_offer"),
	];
	assertEquals(discoveryStageComplete("account", trustOpen), true);
	assertEquals(discoveryStageComplete("trust", trustOpen), false);
	assertEquals(
		discoveryStageUnlocked("go_live", trustOpen),
		false,
		"an early service stays hidden",
	);
	assertEquals(discoveryStageUnlocked("trust", trustOpen), true);
	assertEquals(discoveryJourneyPhase(trustOpen, "setup"), "trust");

	const trustDone = trustOpen.map((s) => s.id === "setup_profile" ? { ...s, completed: true } : s);
	assertEquals(discoveryStageUnlocked("go_live", trustDone), true);
	assertEquals(discoveryStageComplete("go_live", trustDone), true, "any one first offer");
	assertEquals(discoveryJourneyPhase(trustDone, "growth"), "growth");

	const accountOpen = trustOpen.map((s) =>
		s.id === "setup_account" ? { ...s, completed: false } : s
	);
	assertEquals(discoveryJourneyPhase(accountOpen, "setup"), "account");
	assertEquals(
		discoveryStageUnlocked("trust", accountOpen),
		true,
		"Phase 2 never waits on Phase 1",
	);

	const team = [
		step("setup_team_profile", true),
		step("setup_roster", true),
		step("setup_team_payout", true),
		step("setup_team_publish", false),
		step("setup_first_offer", false),
	];
	assertEquals(discoveryStageComplete("account", team), true, "a team has no Account step");
	assertEquals(discoveryJourneyPhase(team, "setup"), "go_live");
	assertEquals(DISCOVERY_JOURNEY.map((p) => p.n), [1, 2, 3, 4]);
});

test("the first offers are alternatives in the SQL as in the types (Decision #689)", () => {
	const sql = stepGroups("fn_compute_freelancer_discovery_score");
	const grouped = Object.fromEntries(Object.entries(sql).filter(([, g]) => g !== null));
	assertEquals(grouped, FREELANCER_STEP_GROUPS);
	assertEquals(
		Object.values(stepGroups("fn_compute_team_discovery_score")).filter((g) => g !== null),
		[],
		"a team's steps are all required",
	);
	assert(body("fn_discovery_step").includes("'group', p_group"), "a step carries its group");
	assert(
		body("fn_discovery_doc").includes("GROUP BY COALESCE(c ->> 'group', 'step:' || (c ->> 'id'))"),
		"setup is complete per group, not per step",
	);
});

test("discoverySetupComplete — every ungrouped step, and any one step of each group", () => {
	const step = (id: string, completed: boolean, group: string | null = null) => ({
		id,
		completed,
		group,
	});
	const base = [step("a", true), step("b", true)];
	const offers = (service: boolean, product: boolean, proposal: boolean) => [
		step("service", service, "first_offer"),
		step("product", product, "first_offer"),
		step("proposal", proposal, "first_offer"),
	];
	assertEquals(discoverySetupComplete([...base, ...offers(false, false, false)]), false);
	assertEquals(discoverySetupComplete([...base, ...offers(false, true, false)]), true);
	assertEquals(discoverySetupComplete([...base, ...offers(true, true, true)]), true);
	assertEquals(discoverySetupComplete([step("a", false), ...offers(true, true, true)]), false);
	assertEquals(discoverySetupComplete([]), false);
	const list = [...base, ...offers(true, false, false)];
	assertEquals(
		discoveryStepRequired(list[3], list),
		false,
		"an alternative of a done set is extra",
	);
	assertEquals(discoveryStepRequired(step("c", false), list), true);
	assertEquals(discoveryStepRequired(list[2], list), false, "a done step is not required");
	const open = [...base, ...offers(false, false, false)];
	assertEquals(
		discoveryStepRequired(open[2], open),
		true,
		"an open set still needs one of its steps",
	);
});

test("the tier cut-offs are fn_discovery_tier's", () => {
	const cuts = [...body("fn_discovery_tier").matchAll(/WHEN p_score >= (\d+) THEN '([a-z_]+)'/g)]
		.map((m) => [m[2], Number(m[1])]);
	assertEquals(
		cuts,
		[
			["top_tier", DISCOVERY_TIER_FLOOR.top_tier],
			["established", DISCOVERY_TIER_FLOOR.established],
			["emerging", DISCOVERY_TIER_FLOOR.emerging],
		],
	);
	assert(body("fn_discovery_tier").includes("ELSE 'foundation'"), "the lowest tier is foundation");
	assertEquals(discoveryTierOf(0), "foundation");
	assertEquals(discoveryTierOf(49), "foundation");
	assertEquals(discoveryTierOf(50), "emerging");
	assertEquals(discoveryTierOf(74), "emerging");
	assertEquals(discoveryTierOf(75), "established");
	assertEquals(discoveryTierOf(89), "established");
	assertEquals(discoveryTierOf(90), "top_tier");
	assertEquals(discoveryTierOf(100), "top_tier");
});

test("the rail bar's default is the seeded platform param and the Emerging floor", () => {
	const seed = readFileSync(
		new URL("../../../supabase/migrations/00005001_seed_platform_params.sql", import.meta.url),
		"utf8",
	);
	assert(
		/'discovery_rail_min_score',\s*'50'/.test(seed),
		"discovery_rail_min_score is seeded 50",
	);
	assertEquals(DISCOVERY_RAIL_MIN_SCORE_DEFAULT, DISCOVERY_TIER_FLOOR.emerging);
	assert(/\), 50\);/.test(body("fn_discovery_rail_min_score")), "the SQL fallback is the same bar");
	assert(
		DISCOVERY_RAIL_MIN_SCORE_DEFAULT > DISCOVERY_SETUP_POINTS,
		"setup alone does not reach the rails: the bar asks for growth points too",
	);
	// A freelancer finishing setup on the smallest first offer holds the least setup a growth-phase
	// seller can (Decision #689); the bar still asks the same 50 of them.
	const smallest = FREELANCER_SETUP_STEPS.filter((s) => !FREELANCER_STEP_GROUPS[s.id])
		.reduce((sum, s) => sum + s.points, 0) +
		Math.min(
			...FREELANCER_SETUP_STEPS.filter((s) => FREELANCER_STEP_GROUPS[s.id]).map((s) => s.points),
		);
	assertEquals(smallest, 31);
	assert(smallest < DISCOVERY_RAIL_MIN_SCORE_DEFAULT);
});
// #endregion

// #region Earned only
test("the engine reads no plan, entitlement, subscription, promotion, billing or wallet", () => {
	const forbidden =
		/\b(billing\.|subscriptions?\b|entitlements?\b|plan_|_plan\b|plans\b|promotions?\b|boosts?\b|finance\.wallets|wallet_)/i;
	const hit = REGION.match(forbidden);
	assertEquals(hit?.[0] ?? null, null, "the Discovery Score is earned only (Decision #675)");
});

test("growthActions — the open signals the owner can act on, the most points first", () => {
	const factorsDoc = DISCOVERY_FACTORS.map((f) => ({
		id: f.id,
		title: f.id,
		points: f.points,
		earned: 0,
		signals: f.signals.map((s) => ({
			id: s.id,
			title: s.id,
			points: s.points,
			earned: s.id === "catalog_listings" ? 6 : 0,
			href: s.id === "catalog_rated" || /^(ratings|standing)_/.test(s.id) ? null : "/x",
		})),
	}));
	const actions = growthActions(factorsDoc);
	assertEquals(actions.map((a) => [a.id, a.gain]), [
		["catalog_portfolio", 5],
		["catalog_media", 4],
		["search_skills", 3],
	]);
	assert(actions.every((a) => a.href === "/x"), "a signal with no href is never offered");
	assertEquals(growthActions(factorsDoc, 0), []);
});
// #endregion
