import { assertEquals, assertStrictEquals } from "@std/assert";
import type { PricingCatalogue, PricingPlan } from "@projective/types/finance";
import { parsePricingQuery } from "@projective/types/finance";
import { planeColumns, planeMatrix, resolvePricingView } from "./pricing-view.ts";

/**
 * `/pricing`'s view resolution (SBP S6; SUBSCRIPTIONS_AUDIT §4.2): which plane and cycle open, which
 * plan is emphasised, which reads "Your plan", and what the address keeps.
 */

// #region Fixture — the seeded ladder's shape (SBP S2)
function plan(
	code: string,
	tier: PricingPlan["tier"],
	monthly: number,
	annual?: number,
): PricingPlan {
	return {
		code,
		label: code,
		tier,
		prices: {
			monthly: { minor: monthly, currency: "GBP" },
			...(annual === undefined ? {} : { annual: { minor: annual, currency: "GBP" } }),
		},
		customPriced: false,
		highlights: [],
		levers: [],
	};
}

const CATALOGUE: PricingCatalogue = {
	planes: [
		{
			plane: "individual",
			audiences: [{
				audience: "individual",
				plans: [plan("individual_free", "free", 0), plan("individual_pro", "pro", 1299, 9900)],
			}],
		},
		{
			plane: "team",
			audiences: [{
				audience: "team",
				plans: [
					plan("team_free", "free", 0),
					plan("team_pro", "pro", 2900, 28000),
					plan("team_agency", "enterprise", 8900),
				],
			}],
		},
		{
			plane: "business",
			audiences: [
				{
					audience: "business",
					plans: [plan("business_free", "free", 0), plan("business_pro", "pro", 3900, 38000)],
				},
				{
					audience: "enterprise",
					plans: [plan("enterprise_free", "free", 0), plan("enterprise", "enterprise", 8900)],
				},
			],
		},
	],
};

function view(search: string, holder: Parameters<typeof resolvePricingView>[2] = null) {
	return resolvePricingView(parsePricingQuery(new URLSearchParams(search)), CATALOGUE, holder);
}
// #endregion

Deno.test("a guest opens on Individual, monthly, with Pro emphasised and a bare address", () => {
	const resolved = view("");
	assertStrictEquals(resolved.plane, "individual");
	assertStrictEquals(resolved.cycle, "monthly");
	assertEquals(resolved.emphasis, {
		individual: "individual_pro",
		team: "team_pro",
		business: "business_pro",
	});
	assertStrictEquals(resolved.currentCode, null);
	assertStrictEquals(resolved.search, "");
});

Deno.test("target=team_pro&cycle=annual opens the Team plane on Pro Team's annual price", () => {
	const resolved = view("?target=team_pro&cycle=annual");
	assertStrictEquals(resolved.plane, "team");
	assertStrictEquals(resolved.cycle, "annual");
	assertStrictEquals(resolved.emphasis.team, "team_pro");
	assertStrictEquals(resolved.search, "?target=team_pro&cycle=annual");
});

Deno.test("a target implies its plane over ?plane=, and the contradicted plane leaves the address", () => {
	const resolved = view("?plane=individual&target=team_agency");
	assertStrictEquals(resolved.plane, "team");
	assertStrictEquals(resolved.emphasis.team, "team_agency");
	assertStrictEquals(resolved.emphasis.individual, "individual_pro");
	assertStrictEquals(resolved.search, "?target=team_agency");
});

Deno.test("an unknown target, plane or cycle is dropped, never refused", () => {
	const resolved = view("?plane=galaxy&target=team_platinum&cycle=weekly");
	assertStrictEquals(resolved.plane, "individual");
	assertStrictEquals(resolved.cycle, "monthly");
	assertStrictEquals(resolved.search, "");
});

Deno.test("monthly is the default and is never written to the address", () => {
	assertStrictEquals(view("?plane=business&cycle=monthly").search, "?plane=business");
});

Deno.test("annual drops when the plane has no annual price", () => {
	const noAnnual: PricingCatalogue = {
		planes: [{
			plane: "team",
			audiences: [{ audience: "team", plans: [plan("team_free", "free", 0)] }],
		}],
	};
	const resolved = resolvePricingView({ plane: "team", cycle: "annual" }, noAnnual, null);
	assertStrictEquals(resolved.cycle, "monthly");
	assertStrictEquals(resolved.annual.team, false);
	assertStrictEquals(resolved.search, "?plane=team");
});

Deno.test("a signed-in viewer opens on their acting plane, their plan marked", () => {
	const resolved = view("", { planCode: "team_free", plane: "team" });
	assertStrictEquals(resolved.plane, "team");
	assertStrictEquals(resolved.currentCode, "team_free");
	assertStrictEquals(resolved.search, "", "the holder's plane is a default, not an address");
});

Deno.test("an explicit plane outranks the holder's; a target outranks both", () => {
	assertStrictEquals(
		view("?plane=business", { planCode: "team_free", plane: "team" }).plane,
		"business",
	);
	assertStrictEquals(
		view("?plane=business&target=individual_pro", { planCode: "team_free", plane: "team" }).plane,
		"individual",
	);
});

Deno.test("a held plan the catalogue does not list is not marked", () => {
	assertStrictEquals(view("", { planCode: "legacy_plan", plane: "team" }).currentCode, null);
});

Deno.test("planeColumns flattens a plane's audiences in order", () => {
	assertEquals(
		planeColumns(CATALOGUE, "business").map((column) => `${column.audience}:${column.plan.code}`),
		[
			"business:business_free",
			"business:business_pro",
			"enterprise:enterprise_free",
			"enterprise:enterprise",
		],
	);
});

Deno.test("planeMatrix: one row per lever any plan grants, a missing grant null, a flag true", () => {
	const withLevers: PricingCatalogue = {
		planes: [{
			plane: "team",
			audiences: [{
				audience: "team",
				plans: [
					{ ...plan("team_free", "free", 0), levers: [{ label: "Seats", value: "3" }] },
					{
						...plan("team_pro", "pro", 2900),
						levers: [
							{ label: "Seats", value: "10 included" },
							{ label: "Promoted placement", value: null },
						],
					},
				],
			}],
		}],
	};
	assertEquals(planeMatrix(withLevers, "team"), {
		plans: [{ code: "team_free", label: "team_free" }, { code: "team_pro", label: "team_pro" }],
		rows: [
			{ label: "Seats", cells: ["3", "10 included"] },
			{ label: "Promoted placement", cells: [null, true] },
		],
	});
	assertEquals(planeMatrix(withLevers, "business"), { plans: [], rows: [] });
});

Deno.test("planeMatrix: a lever only a richer plan grants sits after its predecessor, not at the end", () => {
	const ladder: PricingCatalogue = {
		planes: [{
			plane: "team",
			audiences: [{
				audience: "team",
				plans: [
					{
						...plan("team_free", "free", 0),
						levers: [
							{ label: "Proposals a week", value: "50" },
							{ label: "Storage", value: "25 GiB" },
						],
					},
					{
						...plan("team_agency", "enterprise", 8900),
						levers: [
							{ label: "Proposals a week", value: "300" },
							{ label: "Proposals every 10 hours", value: "18" },
							{ label: "Storage", value: "2,000 GiB" },
							{ label: "Custom treasury export", value: null },
						],
					},
				],
			}],
		}],
	};
	assertEquals(planeMatrix(ladder, "team").rows.map((row) => row.label), [
		"Proposals a week",
		"Proposals every 10 hours",
		"Storage",
		"Custom treasury export",
	]);
});
