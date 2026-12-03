import { assertEquals, assertStrictEquals } from "@std/assert";
import type { PricingCatalogue, PricingPlan } from "@projective/types/finance";
import { parsePricingQuery } from "@projective/types/finance";
import {
	annualLabel,
	annualSavingMinor,
	planeAnnualSaving,
	planeColumns,
	planeMatrix,
	planOffer,
	resolvePricingView,
} from "./pricing-view.ts";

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
		stats: [],
		perks: [],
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

// #region Offer (Decision #674)
Deno.test("annualSavingMinor: twelve monthly payments less the annual price, from the plan's own prices", () => {
	assertStrictEquals(annualSavingMinor(plan("individual_pro", "pro", 1299, 9900)), 5688);
	assertStrictEquals(annualSavingMinor(plan("team_pro", "pro", 2900, 28000)), 6800);
	assertStrictEquals(annualSavingMinor(plan("team_agency", "enterprise", 8900)), null);
	assertStrictEquals(annualSavingMinor(plan("individual_free", "free", 0)), null);
	assertStrictEquals(annualSavingMinor(plan("odd", "pro", 1000, 12000)), null);
});

Deno.test("planeAnnualSaving: the largest whole percentage, rounded down, never a flat claim", () => {
	assertEquals(planeAnnualSaving(CATALOGUE, "individual"), { percent: 36, upTo: false });
	assertEquals(planeAnnualSaving(CATALOGUE, "team"), { percent: 19, upTo: false });
	assertEquals(planeAnnualSaving(CATALOGUE, "business"), { percent: 18, upTo: false });
	const mixed: PricingCatalogue = {
		planes: [{
			plane: "team",
			audiences: [{
				audience: "team",
				plans: [plan("a", "pro", 2900, 28000), plan("b", "pro", 1000, 9000)],
			}],
		}],
	};
	assertEquals(planeAnnualSaving(mixed, "team"), { percent: 25, upTo: true });
});

Deno.test("planOffer: a paid plan's figures carry Free's, and its perks read as a delta over Free", () => {
	const free: PricingPlan = {
		...plan("individual_free", "free", 0),
		label: "Free",
		highlights: ["Unlimited private drafts", "3 live public projects", "25 GiB storage"],
		levers: [{ label: "Private drafts", value: "Unlimited" }, {
			label: "Storage",
			value: "25 GiB",
		}],
		stats: [{
			key: "active_public_projects",
			figure: "3",
			label: "live public projects",
			note: null,
		}],
		perks: ["Unlimited private drafts", "25 GiB storage"],
	};
	const pro: PricingPlan = {
		...plan("individual_pro", "pro", 1299, 9900),
		label: "Pro",
		levers: [
			{ label: "Private drafts", value: "Unlimited" },
			{ label: "Storage", value: "150 GiB" },
			{ label: "Promoted placement", value: null },
		],
		stats: [{
			key: "active_public_projects",
			figure: "15",
			label: "live public projects",
			note: null,
		}],
		perks: ["Unlimited private drafts", "150 GiB storage", "Promoted placement"],
	};
	const ladder: PricingCatalogue = {
		planes: [{ plane: "individual", audiences: [{ audience: "individual", plans: [free, pro] }] }],
	};
	const offer = planOffer(ladder, "individual", pro);
	assertEquals(offer.stats.map((stat) => [stat.figure, stat.was]), [["15", "3"]]);
	assertEquals(offer, {
		stats: offer.stats,
		compared: "Free",
		everything: true,
		perks: ["150 GiB storage", "Promoted placement"],
	});
	assertEquals(planOffer(ladder, "individual", free), {
		stats: [{ ...free.stats[0], was: null }],
		compared: null,
		everything: false,
		perks: free.perks,
	});
});

Deno.test("planOffer: a plan missing one of Free's levers lists its own perks, unprefixed", () => {
	const free: PricingPlan = {
		...plan("team_free", "free", 0),
		levers: [{ label: "Seats", value: "3" }, { label: "Co-op splits", value: null }],
		highlights: ["3 seats", "Co-op splits"],
	};
	const odd: PricingPlan = {
		...plan("team_agency", "enterprise", 8900),
		levers: [{ label: "Seats", value: "15 included" }],
		perks: ["Custom treasury export"],
	};
	const ladder: PricingCatalogue = {
		planes: [{ plane: "team", audiences: [{ audience: "team", plans: [free, odd] }] }],
	};
	const offer = planOffer(ladder, "team", odd);
	assertEquals([offer.everything, offer.perks], [false, ["Custom treasury export"]]);
});

Deno.test("annualLabel: the saving names itself, 'up to' when plans differ, bare when none", () => {
	assertStrictEquals(annualLabel({ percent: 36, upTo: false }), "Annual · save 36%");
	assertStrictEquals(annualLabel({ percent: 25, upTo: true }), "Annual · save up to 25%");
	assertStrictEquals(annualLabel(null), "Annual");
});
// #endregion
