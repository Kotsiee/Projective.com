import { assert, assertEquals } from "@std/assert";
import { ExploreSort, ProjectStageFilter } from "@projective/types/explore";
import {
	activeFilterConfigs,
	facetValueLabel,
	FILTER_CONFIG,
	rebaseMoneyFilters,
	SORT_OPTIONS,
	sortOptionsFor,
} from "./filter-config.ts";
import { test } from "@projective/testing";

test("the sort menu labels every order, and offers Best match only with a query", () => {
	assertEquals(SORT_OPTIONS.map((o) => o.value), [...ExploreSort.options]);
	assertEquals(sortOptionsFor("logo")[0], { value: "best_match", label: "Best match" });
	assertEquals(
		sortOptionsFor("  ").map((o) => o.value),
		["recommended", "rating", "price_asc", "newest"],
	);
});

test("the Stage filter offers exactly the values a project carries (#777)", () => {
	const stage = FILTER_CONFIG.projects.find((f) => f.id === "stage");
	assert(stage && stage.control === "checkbox");
	assertEquals(stage.options.map((o) => o.value), [...ProjectStageFilter.options]);
});

test("facetValueLabel prints the filter chip's own word for a stored value", () => {
	assertEquals(facetValueLabel("services", "cat", "web"), "Web");
	assertEquals(facetValueLabel("products", "cat", "ui-kit"), "UI kits");
	assertEquals(facetValueLabel("articles", "topic", "getting-started"), "Getting started");
});

test("facetValueLabel humanises a value no option names", () => {
	assertEquals(facetValueLabel("services", "cat", "sound-design"), "Sound design");
	assertEquals(facetValueLabel("services", "missing", "brand_strategy"), "Brand strategy");
	assertEquals(facetValueLabel("services", "cat", ""), "");
});

// #region Facet order + controls
/*
 * One order rule on every scope — vocabulary → money → other measures → Rating → Trust — and the list
 * is static, so the sidebar reads the same with forty results or none.
 */
test("each scope's facets come in one fixed order", () => {
	const order = (category: Parameters<typeof activeFilterConfigs>[0]) =>
		activeFilterConfigs(category).map((f) => f.label);
	assertEquals(order("all"), ["Needed within", "Rating", "Trust"]);
	assertEquals(order("users"), ["Skills", "Rating", "Trust"]);
	assertEquals(order("freelancers"), [
		"Skills",
		"Starting price",
		"Needed within",
		"Rating",
		"Trust",
	]);
	assertEquals(order("teams"), ["Disciplines", "Needed within", "Team size", "Rating", "Trust"]);
	assertEquals(order("services"), [
		"Delivery model",
		"Category",
		"Price",
		"Needed within",
		"Rating",
		"Trust",
	]);
	assertEquals(order("products"), ["Category", "Price", "Rating", "Trust"]);
	assertEquals(order("projects"), ["Stage", "Roles", "Budget"]);
	assertEquals(order("articles"), ["Topic", "Read time"]);
});

test("no scope draws a pill cluster, and no profile carries an hourly rate", () => {
	for (const facets of Object.values(FILTER_CONFIG)) {
		for (const f of facets) {
			assert(f.control !== "chips", `${f.id} is a pill cluster`);
			assert(!/hourly/i.test(f.label), `${f.id} is an hourly rate`);
		}
	}
	const kinds = (category: keyof typeof FILTER_CONFIG) =>
		Object.fromEntries(FILTER_CONFIG[category].map((f) => [f.id, f.control]));
	assertEquals(kinds("services").model, "checkbox");
	assertEquals(kinds("services").cat, "multiselect");
	assertEquals(kinds("projects").stage, "checkbox");
	assertEquals(kinds("projects").roles, "multiselect");
	assertEquals(kinds("articles").topic, "multiselect");
});
// #endregion

// #region Money ranges
const TABLE = { base: "GBP", rates: { GBP: 1, USD: 1.27, JPY: 192 } };

function priceFacet(category: "services" | "freelancers", currency: string) {
	const f = activeFilterConfigs(category, [], { currency, table: TABLE, locale: "en-US" })
		.find((x) => x.id === "price");
	assert(f && f.control === "range");
	return f;
}

test("a money range wears the viewer's currency mark, never a hardcoded one", () => {
	for (const facets of Object.values(FILTER_CONFIG)) {
		for (const f of facets) {
			if (f.control === "range" && f.currency) assertEquals(f.symbol, undefined, f.id);
		}
	}
	assertEquals(priceFacet("services", "GBP").symbol, "£");
	assertEquals(priceFacet("services", "USD").symbol, "$");
	assertEquals(priceFacet("services", "JPY").symbol, "¥");
});

test("a money range is re-scaled onto a whole-number track in the display currency", () => {
	const gbp = priceFacet("services", "GBP");
	assertEquals([gbp.min, gbp.max, gbp.step], [0, 12000, 100]);
	const jpy = priceFacet("services", "JPY");
	assertEquals(jpy.currency, "JPY");
	assertEquals(jpy.step, 20000);
	assert(jpy.max >= 12000 * 192 && jpy.max % jpy.step === 0);
	const usd = priceFacet("freelancers", "USD");
	assertEquals(usd.step, 10);
	assert(usd.max >= 500 * 1.27);
});

test("a currency switch carries a set money range across at the rate", () => {
	const view = { currency: "USD", table: TABLE, locale: "en-US" };
	const facets = activeFilterConfigs("services", [], view);
	const p = { filters: { price: ["1000", "3000"], cat: ["web"] } };
	const next = rebaseMoneyFilters(p, "GBP", facets, view);
	assertEquals(next.filters.price, ["1200", "3900"]);
	assertEquals(next.filters.cat, ["web"]);
	assertEquals(rebaseMoneyFilters({ filters: { cat: ["web"] } }, "GBP", facets, view).filters, {
		cat: ["web"],
	});
	const same = { filters: { price: ["100", "200"] } };
	assert(rebaseMoneyFilters(same, "USD", facets, view) === same, "no rate change, no new params");
});
// #endregion
