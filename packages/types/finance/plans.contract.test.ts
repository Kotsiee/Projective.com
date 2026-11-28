import { assert, assertEquals } from "@std/assert";
import {
	HELD_PLAN_STATES,
	holdsPlan,
	subscriptionGraceDaysFrom,
	SubscriptionState,
} from "./plans.ts";
import {
	parsePublicPlanCatalogue,
	PublicPlanEntitlementRowSchema,
	PublicPlanEntitlementSchema,
	PublicPlanRowSchema,
	PublicPlanSchema,
} from "./plan-catalogue.ts";

/**
 * plans.contract — the plan ladder's agreements with the database (SBP S1; Decision #252 (m), ruling
 * S6; Decision #472; SUBSCRIPTIONS_AUDIT L13–L15):
 *
 * - one held-state rule: {@link HELD_PLAN_STATES} is `finance.fn_active_plan`'s state list
 *   (`00001220`), and {@link holdsPlan} applies its window, with the grace read from the seeded
 *   `subscription_grace_days` (`00005001`) — the cases `supabase/probes/plan_held_states.sql` runs;
 * - one catalogue shape: `finance.get_public_plan_catalogue()` builds exactly the keys
 *   `PublicPlanRowSchema` parses, and the mapper fills every key of `PublicPlanSchema`;
 * - one door: the catalogue is granted to anon and authenticated, and anon holds no table read;
 * - the business plan gates are seeded off for UAT (#472).
 */

// #region Sources
const MIGRATIONS = new URL("../../../supabase/migrations/", import.meta.url);

function migration(name: string): string {
	return Deno.readTextFileSync(new URL(name, MIGRATIONS)).replaceAll("\r\n", "\n");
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
const DAY = 86_400_000;
// #endregion

// #region Held states
Deno.test("plans contract: HELD_PLAN_STATES is fn_active_plan's state list", () => {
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

Deno.test("plans contract: fn_active_plan grants the grace to past_due only, from the platform param", () => {
	const body = functionBody(BILLING, "finance.fn_active_plan");
	assert(/WHEN s\.state = 'past_due'/.test(body), "the grace is past_due's");
	assert(body.includes("pp.key = 'subscription_grace_days'"), "the grace is the platform param");
	const seeded = /\('subscription_grace_days',\s*'(\d+)'::jsonb/.exec(PARAMS);
	assert(seeded, "00005001 seeds subscription_grace_days");
	assertEquals(Number(seeded[1]), 7);
});

Deno.test("plans contract: holdsPlan answers the probe's cases", () => {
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

Deno.test("plans contract: a missing, negative or malformed grace reads as no grace", () => {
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
/** The keys a `jsonb_build_object(…)` call names, in order. */
function builtKeys(sql: string): string[] {
	return [...sql.matchAll(/'([a-z_]+)', [a-z]\.[a-z_]+|'(entitlements)', COALESCE/g)].map((m) =>
		m[1] ?? m[2]
	);
}

Deno.test("plans contract: the catalogue RPC builds exactly the keys the row schemas parse", () => {
	const body = functionBody(BILLING, "finance.get_public_plan_catalogue");
	const split = body.indexOf("'entitlements', COALESCE");
	assert(split > 0, "the catalogue nests each plan's entitlements");
	const planKeys = builtKeys(body.slice(0, split + "'entitlements', COALESCE".length));
	const entitlementKeys = builtKeys(body.slice(split + "'entitlements', COALESCE".length));
	assertEquals([...planKeys].sort(), Object.keys(PublicPlanRowSchema.shape).sort());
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

Deno.test("plans contract: the mapper fills every key of the camelCase catalogue", () => {
	const camel = (key: string) => key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
	assertEquals(
		Object.keys(PublicPlanRowSchema.shape).map(camel).sort(),
		Object.keys(PublicPlanSchema.shape).sort(),
	);
	assertEquals(
		Object.keys(PublicPlanEntitlementRowSchema.shape).map(camel).sort(),
		Object.keys(PublicPlanEntitlementSchema.shape).sort(),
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
		pricing_note: null,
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
	assertEquals(catalogue[0].entitlements[0].entitlementKey, "weekly_proposals");
	assertEquals(parsePublicPlanCatalogue({ plans: [] }), null);
	assertEquals(parsePublicPlanCatalogue([{ code: "individual_pro" }]), null);
});

Deno.test("plans contract: the catalogue is anon's door, and anon holds no plan table read", () => {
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
Deno.test("plans contract: business_plan_gates_enforced is seeded off for UAT", () => {
	const seeded = /\('business_plan_gates_enforced',\s*'(true|false)'::jsonb/.exec(PARAMS);
	assert(seeded, "00005001 seeds business_plan_gates_enforced");
	assertEquals(seeded[1], "false");
});
// #endregion
