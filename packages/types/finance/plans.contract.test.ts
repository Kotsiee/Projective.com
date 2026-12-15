import { assert, assertEquals } from "@std/assert";
import {
	HELD_PLAN_STATES,
	holdsPlan,
	NEXT_PLAN,
	nextPlanFor,
	PlanCode,
	PlanPriceInterval,
	subscriptionGraceDaysFrom,
	SubscriptionState,
} from "./plans.ts";
import { ProposalAllowanceRowSchema } from "./allowance.ts";
import { PLAN_STORAGE_MIB } from "../files/quota.ts";
import {
	parsePublicPlanCatalogue,
	PublicPlanEntitlementRowSchema,
	PublicPlanEntitlementSchema,
	PublicPlanPriceRowSchema,
	PublicPlanPriceSchema,
	PublicPlanRowSchema,
	PublicPlanSchema,
} from "./plan-catalogue.ts";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";

/**
 * plans.contract — the plan ladder's agreements with the database (SBP S1; Decision #252 (m), ruling
 * S6; Decision #472; audits/subscriptions.md L13–L15):
 *
 * - one held-state rule: {@link HELD_PLAN_STATES} is `finance.fn_active_plan`'s state list
 *   (`00001220`), and {@link holdsPlan} applies its window, with the grace read from the seeded
 *   `subscription_grace_days` (`00005001`) — the cases `supabase/probes/plan_held_states.sql` runs;
 * - one catalogue shape: `finance.get_public_plan_catalogue()` builds exactly the keys
 *   `PublicPlanRowSchema` parses — each plan's active `prices[]` included (SBP S2) — and the mapper
 *   fills every key of `PublicPlanSchema`;
 * - one plan list: the seed's plan codes are `PlanCode`, and a price row is monthly or annual (SBP S2);
 * - one door: the catalogue is granted to anon and authenticated, and anon holds no table read;
 * - the business plan gates are seeded off for UAT (#472).
 */

// #region Sources
const MIGRATIONS = new URL("../../../supabase/migrations/", import.meta.url);

function migration(name: string): string {
	return readFileSync(new URL(name, MIGRATIONS), "utf8").replaceAll("\r\n", "\n");
}

/** The body of one `CREATE OR REPLACE FUNCTION` in a migration, up to its closing `$$;`. */
function functionBody(sql: string, name: string): string {
	const start = sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
	assert(start >= 0, `${name} is defined`);
	const open = sql.indexOf("AS $$", start);
	const close = sql.indexOf("$$;", open + 5);
	assert(open > start && close > open, `${name} has a $$ body`);
	return sql.slice(open + 5, close);
}

const BILLING = migration("00001220_functions_finance_billing_entitlements.sql");
const PARAMS = migration("00005001_seed_platform_params.sql");
const PLAN_SEED = migration("00005030_seed_billing_plans_entitlements.sql");
const FINANCE_TABLES = migration("00000017_tables_finance.sql");
const DAY = 86_400_000;
// #endregion

// #region Held states
test("plans contract: HELD_PLAN_STATES is fn_active_plan's state list", () => {
	const body = functionBody(BILLING, "finance.fn_active_plan");
	const match = /s\.state IN \(([^)]*)\)/.exec(body);
	assert(match, "fn_active_plan filters s.state IN (…)");
	const sqlStates = [...match[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
	assertEquals(sqlStates, [...HELD_PLAN_STATES]);
	for (const state of HELD_PLAN_STATES) assert(SubscriptionState.options.includes(state));
	assert(
		!(HELD_PLAN_STATES as readonly string[]).includes("paused"),
		"paused falls back (ruling S6)",
	);
});

test("plans contract: fn_active_plan grants the grace to past_due only, from the platform param", () => {
	const body = functionBody(BILLING, "finance.fn_active_plan");
	assert(/WHEN s\.state = 'past_due'/.test(body), "the grace is past_due's");
	assert(body.includes("pp.key = 'subscription_grace_days'"), "the grace is the platform param");
	const seeded = /\('subscription_grace_days',\s*'(\d+)'::jsonb/.exec(PARAMS);
	assert(seeded, "00005001 seeds subscription_grace_days");
	assertEquals(Number(seeded[1]), 7);
});

test("plans contract: holdsPlan answers the probe's cases", () => {
	const now = new Date("2026-11-27T12:00:00Z");
	const at = (offsetMs: number) => new Date(now.getTime() + offsetMs).toISOString();
	const cases: [string, string, string | null, number, boolean][] = [
		["active inside its period", "active", at(10 * DAY), 7, true],
		["active with no period end", "active", null, 7, true],
		["trialing inside its period", "trialing", at(10 * DAY), 7, true],
		["active past its period end", "active", at(-3_600_000), 7, false],
		["past_due before its period end", "past_due", at(2 * DAY), 7, true],
		["past_due 3 days after (inside the grace)", "past_due", at(-3 * DAY), 7, true],
		["past_due an hour before the grace ends", "past_due", at(-(7 * DAY - 3_600_000)), 7, true],
		["past_due 8 days after (outside the grace)", "past_due", at(-8 * DAY), 7, false],
		["paused inside its period", "paused", at(10 * DAY), 7, false],
		["cancelled", "cancelled", at(10 * DAY), 7, false],
		["expired", "expired", at(-DAY), 7, false],
		["grace 2: past_due 3 days after", "past_due", at(-3 * DAY), 2, false],
		["grace 2: past_due 1 day after", "past_due", at(-DAY), 2, true],
		["no grace: past_due an hour after", "past_due", at(-3_600_000), 0, false],
		["no grace: past_due before its period end", "past_due", at(DAY), 0, true],
	];
	for (const [label, state, currentPeriodEnd, graceDays, expected] of cases) {
		assertEquals(holdsPlan({ state, currentPeriodEnd }, now, graceDays), expected, label);
	}
});

test("plans contract: a missing, negative or malformed grace reads as no grace", () => {
	assertEquals(subscriptionGraceDaysFrom(7), 7);
	assertEquals(subscriptionGraceDaysFrom("7"), 7);
	assertEquals(subscriptionGraceDaysFrom(undefined), 0);
	assertEquals(subscriptionGraceDaysFrom(null), 0);
	assertEquals(subscriptionGraceDaysFrom(-3), 0);
	assertEquals(subscriptionGraceDaysFrom(2.5), 0);
	assertEquals(subscriptionGraceDaysFrom({ days: 7 }), 0);
});
// #endregion

// #region The public catalogue
/** The keys a `jsonb_build_object(…)` call names, in order (a one-letter alias, or a nested list). */
function builtKeys(sql: string): string[] {
	return [...sql.matchAll(/'([a-z_]+)', [a-z]\.[a-z_]+|'(entitlements|prices)', COALESCE/g)].map((
		m,
	) => m[1] ?? m[2]);
}

test("plans contract: the catalogue RPC builds exactly the keys the row schemas parse", () => {
	const body = functionBody(BILLING, "finance.get_public_plan_catalogue");
	const split = body.indexOf("'entitlements', COALESCE");
	const pricesAt = body.indexOf("'prices', COALESCE");
	assert(split > 0, "the catalogue nests each plan's entitlements");
	assert(pricesAt > 0 && pricesAt < split, "the catalogue nests each plan's prices");
	const planKeys = builtKeys(body.slice(0, split + "'entitlements', COALESCE".length));
	const priceSql = body.slice(pricesAt, split);
	const priceKeys = [...priceSql.matchAll(/'([a-z_]+)', pp\.[a-z_]+/g)].map((m) => m[1]);
	const entitlementKeys = builtKeys(body.slice(split + "'entitlements', COALESCE".length));
	assertEquals([...planKeys].sort(), Object.keys(PublicPlanRowSchema.shape).sort());
	assertEquals([...priceKeys].sort(), Object.keys(PublicPlanPriceRowSchema.shape).sort());
	assert(/WHERE pp\.plan_id = p\.id AND pp\.is_active/.test(priceSql), "active prices only");
	assert(/ORDER BY pp\.billing_interval/.test(priceSql), "monthly then annual");
	assert(!priceSql.includes("provider_price_ref"), "no Stripe Price in a public catalogue");
	assertEquals(
		[...entitlementKeys].sort(),
		Object.keys(PublicPlanEntitlementRowSchema.shape).sort(),
	);
	assert(
		!planKeys.includes("id") && !entitlementKeys.includes("plan_id"),
		"a catalogue carries no ids",
	);
	assert(/WHERE p\.is_public/.test(body), "public plans only");
	assert(/ORDER BY p\.audience, p\.sort_order/.test(body), "audience then sort_order");
	assert(
		/SECURITY DEFINER\s+SET search_path = ''/.test(
			BILLING.slice(BILLING.indexOf("finance.get_public_plan_catalogue()")),
		),
	);
});

test("plans contract: the mapper fills every key of the camelCase catalogue", () => {
	const camel = (key: string) => key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
	assertEquals(
		Object.keys(PublicPlanRowSchema.shape).map(camel).sort(),
		Object.keys(PublicPlanSchema.shape).sort(),
	);
	assertEquals(
		Object.keys(PublicPlanEntitlementRowSchema.shape).map(camel).sort(),
		Object.keys(PublicPlanEntitlementSchema.shape).sort(),
	);
	assertEquals(
		Object.keys(PublicPlanPriceRowSchema.shape).map(camel).sort(),
		Object.keys(PublicPlanPriceSchema.shape).sort(),
	);
	const catalogue = parsePublicPlanCatalogue([{
		code: "individual_pro",
		label: "Pro",
		audience: "individual",
		tier: "pro",
		price_cents: 1299,
		currency: "GBP",
		billing_interval: "monthly",
		is_custom_priced: false,
		per_seat_cents: null,
		included_seats: null,
		pricing_note: null,
		prices: [
			{ billing_interval: "monthly", price_cents: 1299, currency: "GBP" },
			{ billing_interval: "annual", price_cents: 9900, currency: "gbp " },
		],
		entitlements: [{
			entitlement_key: "weekly_proposals",
			kind: "limit",
			limit_value: 30,
			is_unlimited: false,
			flag_value: false,
			scaling: "standing_bonus",
			multiplier_bp: 10000,
		}],
	}]);
	assert(catalogue);
	assertEquals(PublicPlanSchema.array().parse(catalogue), catalogue);
	assertEquals(catalogue[0].priceCents, 1299);
	assertEquals(catalogue[0].includedSeats, null);
	assertEquals(catalogue[0].prices, [
		{ billingInterval: "monthly", priceCents: 1299, currency: "GBP" },
		{ billingInterval: "annual", priceCents: 9900, currency: "GBP" },
	]);
	assertEquals(catalogue[0].entitlements[0].entitlementKey, "weekly_proposals");
	assertEquals(parsePublicPlanCatalogue({ plans: [] }), null);
	assertEquals(parsePublicPlanCatalogue([{ code: "individual_pro" }]), null);
	assertEquals(
		parsePublicPlanCatalogue([{
			code: "team_agency",
			label: "Agency",
			audience: "team",
			tier: "enterprise",
			price_cents: 8900,
			currency: "GBP",
			billing_interval: "monthly",
			is_custom_priced: false,
			per_seat_cents: 600,
			included_seats: 15,
			pricing_note: null,
			prices: [{ billing_interval: "custom", price_cents: null, currency: "GBP" }],
			entitlements: [],
		}]),
		null,
		"a custom interval is a contract, never a price row",
	);
});

test("plans contract: the seeded plans are PlanCode, and a price row is monthly or annual", () => {
	const insert = PLAN_SEED.slice(
		PLAN_SEED.indexOf("INSERT INTO finance.plans"),
		PLAN_SEED.indexOf("ON CONFLICT (code) DO NOTHING;"),
	);
	const seeded = [...insert.matchAll(/^\s*\('([a-z_]+)',/gm)].map((m) => m[1]);
	assertEquals([...seeded].sort(), [...PlanCode.options].sort());
	const check = /CONSTRAINT ck_plan_prices_interval CHECK \(billing_interval IN \(([^)]*)\)\)/.exec(
		FINANCE_TABLES,
	);
	assert(check, "00000017 declares ck_plan_prices_interval");
	assertEquals([...check[1].matchAll(/'([a-z]+)'/g)].map((m) => m[1]), [
		...PlanPriceInterval.options,
	]);
});

test("plans contract: the catalogue is anon's door, and anon holds no plan table read", () => {
	const grants = migration("00002510_permissions_function_grants.sql");
	assert(
		grants.includes("REVOKE ALL ON FUNCTION finance.get_public_plan_catalogue () FROM PUBLIC;"),
	);
	assert(
		grants.includes(
			"EXECUTE ON FUNCTION finance.get_public_plan_catalogue () TO anon, authenticated;",
		),
	);
	const tables = migration("00002520_permissions_table_grants.sql");
	assert(
		!/ON TABLE finance\.(plans|plan_entitlements) TO [^;]*\banon\b/.test(tables),
		"no anon table grant",
	);
});
// #endregion

// #region Business plan gates (#472)
test("plans contract: business_plan_gates_enforced is seeded on now that /pricing sells the plan", () => {
	const seeded = /\('business_plan_gates_enforced',\s*'(true|false)'::jsonb/.exec(PARAMS);
	assert(seeded, "00005001 seeds business_plan_gates_enforced");
	assertEquals(seeded[1], "true");
});
// #endregion

// #region The upgrade an offer links to (SBP S5)
/** The seeded plans as `(code, audience, sort_order)`, read from `00005030`'s plan insert. */
function seededLadder(): { code: string; audience: string; sortOrder: number }[] {
	const insert = PLAN_SEED.slice(
		PLAN_SEED.indexOf("INSERT INTO finance.plans"),
		PLAN_SEED.indexOf("ON CONFLICT (code) DO NOTHING;"),
	);
	return [
		...insert.matchAll(/^\s*\('([a-z_]+)',\s*'[^']*',\s*'([a-z]+)',\s*'[a-z]+',.*,\s*(\d+),\s*$/gm),
	].map((m) => ({ code: m[1], audience: m[2], sortOrder: Number(m[3]) }));
}

test("plans contract: the allowance read names its upgrade by code, the key its row parses", () => {
	const body = functionBody(BILLING, "finance.get_proposal_allowance");
	const built = [...body.matchAll(/'([a-z_]+)',\s/g)].map((m) => m[1]);
	for (const key of Object.keys(ProposalAllowanceRowSchema.shape)) {
		assert(built.includes(key), `get_proposal_allowance builds ${key}`);
	}
	assert(built.includes("upgrade_plan_code"), "the offer carries the plan's code");
	assert(
		/SELECT p\.code, p\.label, e\.limit_value INTO v_up_code, v_up_label, v_up_weekly/.test(body),
		"the code and the label come from the same catalogue row",
	);
});

test("plans contract: NEXT_PLAN is each audience's seeded ladder, in sort_order", () => {
	const ladder = seededLadder();
	assertEquals(ladder.map((plan) => plan.code).sort(), [...PlanCode.options].sort());
	for (const plan of ladder) {
		const above = ladder
			.filter((other) => other.audience === plan.audience && other.sortOrder > plan.sortOrder)
			.sort((a, b) => a.sortOrder - b.sortOrder)[0];
		assertEquals(NEXT_PLAN[plan.code as PlanCode], above?.code ?? null, plan.code);
	}
});

test("plans contract: nextPlanFor climbs one rung and stops at the top", () => {
	assertEquals(nextPlanFor("individual_free"), "individual_pro");
	assertEquals(nextPlanFor("team_free"), "team_pro");
	assertEquals(nextPlanFor("team_pro"), "team_agency");
	assertEquals(nextPlanFor("business_free"), "business_pro");
	assertEquals(nextPlanFor("individual_pro"), null);
	assertEquals(nextPlanFor("business_pro"), null, "a business never becomes an enterprise by plan");
	assertEquals(nextPlanFor("free"), null, "a code the catalogue does not know has no next plan");
	for (const code of PlanCode.options) {
		const next = NEXT_PLAN[code];
		if (!next) continue;
		const from = PLAN_STORAGE_MIB[code];
		const to = PLAN_STORAGE_MIB[next];
		assert(from !== null && (to === null || to > from), `${next} stores more than ${code}`);
	}
});
// #endregion
