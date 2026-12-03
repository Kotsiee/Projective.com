import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import type { PublicPlan, PublicPlanEntitlement } from "./plan-catalogue.ts";
import { planHolderFor } from "./plans.ts";
import { EntitlementKey } from "./entitlements.ts";
import {
	describeEntitlements,
	describeLevers,
	describePerks,
	describeStats,
	HIGHLIGHT_ORDER,
	parsePricingQuery,
	planeOf,
	pricingCatalogueFor,
	PricingCatalogueSchema,
	pricingHref,
	PricingQuerySchema,
	toPricingCatalogue,
	toPricingPlan,
} from "./pricing.ts";

/**
 * The display catalogue's pure rules (SBP S3): how an entitlement reads, how a marketing URL parses,
 * the one link helper, and how the public catalogue becomes planes → audiences → plans with GBP
 * figures that are never converted.
 */

// #region Fixtures
function limit(
	entitlementKey: PublicPlanEntitlement["entitlementKey"],
	limitValue: number | null,
	extra: Partial<PublicPlanEntitlement> = {},
): PublicPlanEntitlement {
	return {
		entitlementKey,
		kind: "limit",
		limitValue,
		isUnlimited: false,
		flagValue: false,
		scaling: "none",
		multiplierBp: 10000,
		...extra,
	};
}

function flag(
	entitlementKey: PublicPlanEntitlement["entitlementKey"],
	flagValue: boolean,
): PublicPlanEntitlement {
	return {
		entitlementKey,
		kind: "flag",
		limitValue: null,
		isUnlimited: false,
		flagValue,
		scaling: "none",
		multiplierBp: 10000,
	};
}

function plan(overrides: Partial<PublicPlan> = {}): PublicPlan {
	return {
		code: "team_pro",
		label: "Pro Team",
		audience: "team",
		tier: "pro",
		priceCents: 2900,
		currency: "GBP",
		billingInterval: "monthly",
		isCustomPriced: false,
		perSeatCents: null,
		includedSeats: null,
		pricingNote: null,
		prices: [monthly(2900)],
		entitlements: [],
		...overrides,
	};
}

function monthly(priceCents: number | null): PublicPlan["prices"][number] {
	return { billingInterval: "monthly", priceCents, currency: "GBP" };
}

function annual(priceCents: number | null): PublicPlan["prices"][number] {
	return { billingInterval: "annual", priceCents, currency: "GBP" };
}
// #endregion

// #region describeEntitlements
Deno.test("describeEntitlements: a limit reads as a count, singular for one", () => {
	assertEquals(describeEntitlements([limit("team_seats", 15)]), ["15 seats"]);
	assertEquals(describeEntitlements([limit("departments", 1)]), ["1 department"]);
});

Deno.test("describeEntitlements: an unlimited limit reads Unlimited, whatever its value", () => {
	assertEquals(
		describeEntitlements([limit("team_seats", null, { isUnlimited: true })]),
		["Unlimited seats"],
	);
	assertEquals(
		describeEntitlements([limit("storage_megabytes", null, { isUnlimited: true })]),
		["Unlimited storage"],
	);
});

Deno.test("describeEntitlements: a flag shows only when the plan grants it", () => {
	assertEquals(describeEntitlements([flag("promoted_placement", true)]), ["Promoted placement"]);
	assertEquals(describeEntitlements([flag("promoted_placement", false)]), []);
});

Deno.test("describeEntitlements: a Standing-scaled listing allowance never reads as a number", () => {
	const [pro] = describeEntitlements([
		limit("published_listings", null, { scaling: "standing_base", multiplierBp: 20000 }),
	]);
	assertEquals(pro, "Published listings at 2× your Standing base");
	assert(!/\d/.test(pro.replace("2×", "")), "no figure besides the multiplier");
	assertEquals(
		describeEntitlements([
			limit("published_listings", null, { scaling: "standing_base", multiplierBp: 10000 }),
		]),
		["Published listings at your Standing base"],
	);
	assertEquals(
		describeEntitlements([
			limit("published_listings", null, { scaling: "standing_base", multiplierBp: 15000 }),
		]),
		["Published listings at 1.5× your Standing base"],
	);
});

Deno.test("describeEntitlements: a Standing bonus is named, never summed", () => {
	assertEquals(
		describeEntitlements([limit("weekly_proposals", 150, { scaling: "standing_bonus" })]),
		["150 proposals a week + your Standing bonus"],
	);
	assertEquals(describeEntitlements([limit("weekly_proposals", 300)]), ["300 proposals a week"]);
});

Deno.test("describeEntitlements: storage reads in GiB from its MiB column, grouped", () => {
	assertEquals(describeEntitlements([limit("storage_megabytes", 25600)]), ["25 GiB storage"]);
	assertEquals(describeEntitlements([limit("storage_megabytes", 2048000)]), ["2,000 GiB storage"]);
	assertEquals(describeEntitlements([limit("storage_megabytes", 1500)]), ["1,500 MiB storage"]);
});

Deno.test("describeEntitlements: a zero or missing limit grants nothing and is left out", () => {
	assertEquals(describeEntitlements([limit("departments", 0), limit("teams_owned", null)]), []);
});

Deno.test("describeEntitlements: retired, hidden and unlisted keys are never described", () => {
	assertEquals(
		describeEntitlements([
			flag("discovery_boost", true),
			flag("sso_enabled", true),
			flag("negotiated_platform_fee", true),
			flag("instant_payouts_included", true),
			flag("api_access", true),
			flag("dedicated_support", true),
		]),
		[],
	);
});

Deno.test("describeEntitlements: a billed seat count reads 'included', never Unlimited", () => {
	const unlimitedSeats = limit("team_seats", null, { isUnlimited: true });
	assertEquals(
		describeEntitlements([unlimitedSeats], { key: "team_seats", included: 10 }),
		["10 seats included"],
	);
	assertEquals(
		describeEntitlements(
			[limit("business_managers", null, { isUnlimited: true })],
			{ key: "business_managers", included: 1 },
		),
		["1 manager included"],
	);
	assertEquals(
		describeEntitlements([limit("team_seats", 3)], { key: "team_seats", included: 10 }),
		["3 seats"],
		"a capped seat count keeps its cap",
	);
	assertEquals(describeEntitlements([unlimitedSeats]), ["Unlimited seats"]);
});

Deno.test("describeEntitlements: two keys that read the same are said once", () => {
	assertEquals(
		describeEntitlements([
			limit("active_public_projects", null, { isUnlimited: true }),
			limit("business_public_projects", null, { isUnlimited: true }),
		]),
		["Unlimited live public projects"],
	);
});

Deno.test("describeEntitlements: every entitlement key is worded, retired ones as hidden", () => {
	assertEquals([...HIGHLIGHT_ORDER].sort(), [...EntitlementKey.options].sort());
});

Deno.test("describeEntitlements: lines follow the matrix order, not the input's", () => {
	assertEquals(
		describeEntitlements([
			flag("promoted_placement", true),
			limit("storage_megabytes", 512000),
			limit("audit_log_retention_days", 730),
			limit("team_seats", 15),
		]),
		["15 seats", "500 GiB storage", "Promoted placement", "730-day audit log"],
	);
});
// #endregion

// #region describeLevers (SBP S6)
Deno.test("describeLevers: each lever is a row label and the plan's grant, in matrix order", () => {
	assertEquals(
		describeLevers([
			flag("promoted_placement", true),
			limit("storage_megabytes", 512000),
			limit("audit_log_retention_days", 730),
			limit("weekly_proposals", 150, { scaling: "standing_bonus" }),
			limit("team_seats", 3),
		]),
		[
			{ label: "Seats", value: "3" },
			{ label: "Proposals a week", value: "150 + your Standing bonus" },
			{ label: "Storage", value: "500 GiB" },
			{ label: "Promoted placement", value: null },
			{ label: "Audit log", value: "730 days" },
		],
	);
});

Deno.test("describeLevers: billed seats read 'included', unlimited reads Unlimited", () => {
	assertEquals(
		describeLevers([limit("team_seats", null, { isUnlimited: true })], {
			key: "team_seats",
			included: 10,
		}),
		[{ label: "Seats", value: "10 included" }],
	);
	assertEquals(
		describeLevers([
			limit("team_public_projects", null, { isUnlimited: true }),
			limit("storage_megabytes", null, { isUnlimited: true }),
		]),
		[{ label: "Live public projects", value: "Unlimited" }, {
			label: "Storage",
			value: "Unlimited",
		}],
	);
});

Deno.test("describeLevers: a Standing-scaled value is relative, never a number", () => {
	assertEquals(
		describeLevers([
			limit("published_listings", 4, { scaling: "standing_base", multiplierBp: 20000 }),
		]),
		[{ label: "Published listings", value: "2× your Standing base" }],
	);
});

Deno.test("describeLevers: what the plan does not grant, and hidden keys, are absent", () => {
	assertEquals(
		describeLevers([
			flag("advanced_analytics", false),
			limit("private_drafts", 0),
			flag("negotiated_platform_fee", true),
			flag("discovery_boost", true),
			limit("api_access", 1),
		]),
		[],
	);
});

Deno.test("describeLevers: two keys that name one row read once, the first winning", () => {
	assertEquals(
		describeLevers([
			limit("active_public_projects", 5),
			limit("business_public_projects", null, { isUnlimited: true }),
		]),
		[{ label: "Live public projects", value: "5" }],
	);
});
// #endregion

// #region Query and link
Deno.test("PricingQuerySchema: unknown values parse to undefined, never a refusal", () => {
	assertEquals(
		PricingQuerySchema.parse({ plane: "galaxy", cycle: "weekly", target: "nope", utm: "x" }),
		{ plane: undefined, cycle: undefined, target: undefined },
	);
	assertEquals(
		PricingQuerySchema.parse({ plane: "team", cycle: "annual", target: "team_pro" }),
		{ plane: "team", cycle: "annual", target: "team_pro" },
	);
});

Deno.test("parsePricingQuery: reads search params and keeps the known values", () => {
	const query = parsePricingQuery(
		new URLSearchParams("plane=business&cycle=yearly&target=team_pro"),
	);
	assertEquals(query.plane, "business");
	assertStrictEquals(query.cycle, undefined);
	assertEquals(query.target, "team_pro");
});

Deno.test("pricingHref: one helper builds every /pricing link", () => {
	assertStrictEquals(pricingHref("team_pro", "annual"), "/pricing?target=team_pro&cycle=annual");
	assertStrictEquals(pricingHref("individual_pro"), "/pricing?target=individual_pro");
	assertStrictEquals(pricingHref(undefined, "annual"), "/pricing?cycle=annual");
	assertStrictEquals(pricingHref("team_pro", "monthly"), "/pricing?target=team_pro");
	assertStrictEquals(pricingHref(), "/pricing");
});
// #endregion

// #region Catalogue
Deno.test("toPricingPlan: each active price is a GBP figure by cycle, never converted", () => {
	const shaped = toPricingPlan(plan({ prices: [monthly(2900), annual(28000)] }));
	assertEquals(shaped?.prices, {
		monthly: { minor: 2900, currency: "GBP" },
		annual: { minor: 28000, currency: "GBP" },
	});
	assertStrictEquals(shaped?.customPriced, false);
});

Deno.test("toPricingPlan: no row and a null price both mean the cycle is not offered", () => {
	assertEquals(toPricingPlan(plan({ prices: [monthly(8900)] }))?.prices, {
		monthly: { minor: 8900, currency: "GBP" },
	});
	assertEquals(toPricingPlan(plan({ prices: [monthly(1299), annual(null)] }))?.prices, {
		monthly: { minor: 1299, currency: "GBP" },
	});
});

Deno.test("toPricingPlan: a free plan's £0 is a real price, not 'not offered'", () => {
	assertEquals(toPricingPlan(plan({ priceCents: 0, prices: [monthly(0)] }))?.prices, {
		monthly: { minor: 0, currency: "GBP" },
	});
});

Deno.test("toPricingPlan: a custom-priced plan shows no figure", () => {
	const shaped = toPricingPlan(
		plan({
			code: "enterprise",
			priceCents: null,
			billingInterval: "custom",
			isCustomPriced: true,
			prices: [],
		}),
	);
	assertEquals(shaped?.prices, {});
	assertStrictEquals(shaped?.customPriced, true);
});

Deno.test("toPricingPlan: a seat-priced plan names its included seats and the seat price", () => {
	const shaped = toPricingPlan(
		plan({
			code: "team_agency",
			priceCents: 8900,
			includedSeats: 15,
			perSeatCents: 600,
			entitlements: [limit("team_seats", null, { isUnlimited: true })],
		}),
	);
	assertStrictEquals(shaped?.includedSeats, 15);
	assertEquals(shaped?.perSeat, { minor: 600, currency: "GBP" });
	assertEquals(shaped?.highlights, ["15 seats included"]);
	assertEquals(shaped?.levers, [{ label: "Seats", value: "15 included" }]);
	const capped = toPricingPlan(plan({ includedSeats: null, perSeatCents: null }));
	assertStrictEquals(capped?.includedSeats, undefined);
	assertStrictEquals(capped?.perSeat, undefined);
});

Deno.test("describeStats: an individual plan's three figures, Standing-scaled ones kept relative", () => {
	const stats = describeStats([
		limit("published_listings", null, { scaling: "standing_base", multiplierBp: 20000 }),
		limit("active_public_projects", 15),
		limit("weekly_proposals", 150, { scaling: "standing_bonus" }),
		limit("storage_megabytes", 153600),
	], "individual");
	assertEquals(stats, [
		{ key: "active_public_projects", figure: "15", label: "live public projects", note: null },
		{
			key: "weekly_proposals",
			figure: "150",
			label: "proposals a week",
			note: "+ your Standing bonus",
		},
		{
			key: "published_listings",
			figure: "2×",
			label: "published listings",
			note: "of your Standing base",
		},
	]);
});

Deno.test("describeStats: a seat-priced plan's seats read 'included'; storage reads its amount", () => {
	const seats = { key: "team_seats" as const, included: 15 };
	const stats = describeStats(
		[
			limit("team_seats", null, { isUnlimited: true }),
			limit("team_public_projects", null, { isUnlimited: true }),
			limit("storage_megabytes", 2048000),
		],
		"team",
		seats,
	);
	assertEquals(stats.map((stat) => [stat.figure, stat.label, stat.note]), [
		["15", "seats", "included"],
		["Unlimited", "live public projects", null],
		["2,000 GiB", "storage", null],
	]);
});

Deno.test("describeStats: a slot the plan grants nothing for is skipped, never a zero", () => {
	const stats = describeStats([
		limit("business_managers", 2),
		limit("departments", 0),
		limit("business_public_projects", 3),
	], "business");
	assertEquals(stats.map((stat) => stat.key), ["business_managers", "business_public_projects"]);
});

Deno.test("describePerks: what the figures say is not said again, Enterprise's second key included", () => {
	const entitlements = [
		limit("enterprise_seats", null, { isUnlimited: true }),
		limit("active_public_projects", null, { isUnlimited: true }),
		limit("business_public_projects", null, { isUnlimited: true }),
		limit("departments", null, { isUnlimited: true }),
		limit("storage_megabytes", 2048000),
		limit("audit_log_retention_days", 730),
	];
	const seats = { key: "enterprise_seats" as const, included: 15 };
	const stats = describeStats(entitlements, "enterprise", seats);
	assertEquals(stats.map((stat) => stat.key), [
		"enterprise_seats",
		"active_public_projects",
		"departments",
	]);
	assertEquals(describePerks(entitlements, "enterprise", stats, seats), [
		"2,000 GiB storage",
		"730-day audit log",
	]);
});

Deno.test("toPricingPlan: carries the figures and the perks beside the highlights", () => {
	const shaped = toPricingPlan(
		plan({
			entitlements: [
				limit("team_seats", 10),
				limit("storage_megabytes", 512000),
				flag("split_template_finders_fee", true),
			],
		}),
	);
	assertEquals(shaped?.stats.map((stat) => stat.figure), ["10", "500 GiB"]);
	assertEquals(shaped?.perks, ["Finder's fee splits"]);
	assertEquals(shaped?.highlights, ["10 seats", "500 GiB storage", "Finder's fee splits"]);
});

Deno.test("toPricingPlan: a plan priced outside GBP is outside the SSOT", () => {
	assertStrictEquals(toPricingPlan(plan({ currency: "EUR" })), null);
	assertStrictEquals(
		toPricingPlan(
			plan({ prices: [{ billingInterval: "monthly", priceCents: 100, currency: "EUR" }] }),
		),
		null,
	);
});

Deno.test("toPricingCatalogue: planes in switcher order, enterprise under business", () => {
	const catalogue = toPricingCatalogue([
		plan({
			code: "individual_free",
			audience: "individual",
			tier: "free",
			priceCents: 0,
			prices: [monthly(0)],
		}),
		plan({ code: "team_pro", audience: "team" }),
		plan({ code: "business_pro", audience: "business", priceCents: null, prices: [] }),
		plan({
			code: "enterprise",
			audience: "enterprise",
			tier: "enterprise",
			priceCents: null,
			billingInterval: "custom",
			isCustomPriced: true,
			prices: [],
		}),
	]);
	assert(catalogue);
	assert(PricingCatalogueSchema.safeParse(catalogue).success);
	assertEquals(catalogue.planes.map((group) => group.plane), ["individual", "team", "business"]);
	assertEquals(
		catalogue.planes[2].audiences.map((group) => group.audience),
		["business", "enterprise"],
	);
	assertEquals(catalogue.planes[2].audiences[0].plans[0].prices, {});
	assertEquals(pricingCatalogueFor(catalogue, "team").planes.map((group) => group.plane), ["team"]);
	assertEquals(pricingCatalogueFor(catalogue).planes.length, 3);
});

Deno.test("toPricingCatalogue: one plan outside the SSOT withholds the whole list", () => {
	assertStrictEquals(toPricingCatalogue([plan(), plan({ currency: "USD" })]), null);
});

Deno.test("planHolderFor: the acting context names whose plan /pricing marks", () => {
	assertEquals(planHolderFor({ userId: "u1", contextType: "personal", contextId: "u1" }), {
		audience: "individual",
		subjectTypes: ["user", "freelancer"],
		subjectId: "u1",
	});
	assertEquals(planHolderFor({ userId: "u1", contextType: "team", contextId: "t1" }), {
		audience: "team",
		subjectTypes: ["team"],
		subjectId: "t1",
	});
	assertEquals(
		planHolderFor({ userId: "u1", contextType: "enterprise", contextId: "e1" })?.audience,
		"enterprise",
	);
	assertStrictEquals(planHolderFor({ userId: "u1", contextType: "business", contextId: "" }), null);
	assertStrictEquals(planHolderFor({ userId: "", contextType: "personal", contextId: "" }), null);
});

Deno.test("planeOf: every audience has a plane", () => {
	assertEquals(
		(["individual", "team", "business", "enterprise"] as const).map(planeOf),
		["individual", "team", "business", "business"],
	);
});
// #endregion
