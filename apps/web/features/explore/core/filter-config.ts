import {
	type ExploreSort,
	type Facet,
	type FacetInput,
	type FacetOption,
	FacetSchema,
	mergeFacets,
	normaliseFacetValues,
	type RangeFacet,
} from "@projective/types/explore";
import { type FxRateTable, PLATFORM_BASE_CURRENCY, resolveRate } from "@projective/types/finance";
import type { ExploreCategory, ServiceType } from "../types/explore-types.ts";

/**
 * Adaptive filter configuration.
 *
 * The Search Results sidebar is data-driven: it renders the {@link Facet}s for the active top-level
 * category, so switching category swaps the available facets with no per-category component
 * branching. The SHAPE is the Zod SSOT (`@projective/types/explore` `FacetSchema`), which is also
 * what the discovery API attaches under `SearchPayload.facets` — so a scope-specific facet delivered
 * at runtime (a voice actor's accent, a rate per word) renders through the same list via
 * {@link activeFilterConfigs}, and the static lists here are just the part that does not depend on a
 * query. Values here are stub facets that mirror the fixture data; they become the real discovery-
 * facet contract once the API lands.
 */

// #region Types
export type { Facet, FacetOption };
/** @deprecated alias kept for older imports — a filter group IS a facet. */
export type FilterGroup = Facet;
export type FilterOption = FacetOption;
// #endregion

// #region Sort
/**
 * Every order's label, as a TOTAL record over the SSOT's `ExploreSort`, so an order added there fails
 * the type-check here instead of shipping without a label.
 *
 * A field order is labelled by its CRITERION alone ("Price", not "Price: low to high"): the direction
 * is the results bar's own toggle (`?dir=`), and a label that also named a direction would contradict
 * it the moment the reader reversed it. The `price_asc` key keeps its historical name so bookmarked
 * addresses still resolve; ascending is only its natural direction now.
 */
const SORT_LABELS: Record<ExploreSort, string> = {
	best_match: "Best match",
	recommended: "Recommended",
	rating: "Rating",
	price_asc: "Price",
	newest: "Date listed",
};

/** Every sort option, in menu order. */
export const SORT_OPTIONS: FacetOption[] = Object.entries(SORT_LABELS)
	.map(([value, label]) => ({ value, label }));

/**
 * The options the sort menu offers for `q`. Best match needs words to match, so it is offered only
 * with a query; without one it would order exactly as Recommended does.
 */
export function sortOptionsFor(q: string): FacetOption[] {
	return q.trim() ? SORT_OPTIONS : SORT_OPTIONS.filter((o) => o.value !== "best_match");
}
// #endregion

// #region Vocabularies
const SKILL_OPTIONS: FacetOption[] = [
	{ value: "technical", label: "Technical" },
	{ value: "design", label: "Design" },
	{ value: "motion", label: "Motion & video" },
	{ value: "content", label: "Content & writing" },
	{ value: "data", label: "Data" },
	{ value: "spatial", label: "3D & spatial" },
];

/**
 * Delivery model → its facet label. Typed as a TOTAL `Record<ServiceType, …>` deliberately: a sixth
 * delivery model added to the SSOT enum then fails the type-check here rather than quietly shipping
 * unfilterable, which is exactly the state a booked session was in before this facet existed.
 *
 * Each label is its value verbatim, because these same strings are what a `ServiceCard` prints on its
 * type chip — the facet a reader clicks should read the same as the badge on the card it returns.
 */
const MODEL_LABELS: Record<ServiceType, string> = {
	"Pipeline": "Pipeline",
	"One-Off": "One-Off",
	"Direct Deliverable": "Direct Deliverable",
	"Session": "Session",
	"Group Session": "Group Session",
};

/**
 * Values are the raw `ServiceType` strings rather than slugs: the server compares them straight
 * against `ServiceItem.serviceType`, so slugging them would buy a tidier URL (`?model=group-session`)
 * at the price of a translation table living on both sides of the wire — two vocabularies that only
 * have to drift once. The URL says `?model=Group+Session` instead, and means it.
 */
const MODEL_OPTIONS: FacetOption[] = Object.entries(MODEL_LABELS)
	.map(([value, label]) => ({ value, label }));

/**
 * When the client needs the work, in days from now. Non-linear on purpose: a reader thinks in "this week /
 * this month", not in a count of days. The discovery service compares each `value` with a seller's likely
 * delivery (`deadlineLens`), which moves late results down and hides none. The last stop names no date, so
 * it is the default and leaves the URL alone.
 */
export const NEEDED_WITHIN_MILESTONES = [
	{ value: 1, label: "1 day" },
	{ value: 2, label: "2 days" },
	{ value: 3, label: "3 days" },
	{ value: 7, label: "1 week" },
	{ value: 14, label: "2 weeks" },
	{ value: 30, label: "1 month" },
	{ value: 365, label: "Any time" },
] as const;

/**
 * A MONEY range authored in the platform base. `moneyFacets` re-scales it into the viewer's display
 * currency and gives it that currency's mark; a money range never hardcodes a symbol.
 */
function moneyRange(
	id: string,
	label: string,
	max: number,
	step: number,
	hint?: string,
): FacetInput {
	return {
		id,
		label,
		hint,
		control: "range",
		min: 0,
		max,
		step,
		currency: PLATFORM_BASE_CURRENCY,
	};
}

/** A minimum-rating facet — the same control on every scope that carries a reputation. */
const RATING: FacetInput = {
	id: "rating",
	label: "Rating",
	hint: "Minimum rating",
	control: "rating",
};

/** When the client needs the work, on every scope whose results deliver to a date (Decision #769). */
const NEEDED_WITHIN: FacetInput = {
	id: "delivery",
	label: "Needed within",
	hint: "How soon you need the work",
	control: "milestones",
	milestones: [...NEEDED_WITHIN_MILESTONES],
};

const BASE: FacetInput[] = [
	RATING,
	{
		id: "verified",
		label: "Trust",
		control: "checkbox",
		options: [{ value: "verified", label: "Verified only" }],
	},
];
// #endregion

// #region Config
/**
 * The static per-category facets, as AUTHORED. Parsed once below so every facet carries the SSOT's
 * defaults (`step`, `stars`, `precision`) and an ill-formed entry fails at module load, in
 * development, rather than at the first render of the category it belongs to.
 *
 * **One order rule, every scope:** what the scope IS about (its vocabulary — delivery model, category,
 * skills, stage, topic) → what it COSTS (a money range) → other measures (when it is needed, team size,
 * read time) → the shared reputation pair, Rating then Trust. The list is static per scope, so the
 * sidebar reads the same whether the search found forty results or none; `filter-config.test.ts`
 * pins each scope's order.
 *
 * **Controls by cardinality:** an open vocabulary (category, skills, roles, topic, industry) is a
 * searchable `multiselect`, never a pill cluster; a small fixed set (delivery model, stage, trust) is
 * a `checkbox` list.
 */
const STATIC: Record<ExploreCategory, FacetInput[]> = {
	all: [NEEDED_WITHIN, ...BASE],
	users: [
		{ id: "skill", label: "Skills", control: "multiselect", options: SKILL_OPTIONS },
		...BASE,
	],
	freelancers: [
		{ id: "skill", label: "Skills", control: "multiselect", options: SKILL_OPTIONS },
		// Projective carries no hourly rate on a profile (PRODUCT_SPEC): the figure is the seller's
		// lowest published service price, the same floor the card prints.
		moneyRange("price", "Starting price", 500, 10, "Lowest published service price"),
		NEEDED_WITHIN,
		...BASE,
	],
	teams: [
		{ id: "skill", label: "Disciplines", control: "multiselect", options: SKILL_OPTIONS },
		NEEDED_WITHIN,
		{ id: "members", label: "Team size", control: "range", min: 1, max: 40, step: 1 },
		...BASE,
	],
	businesses: [
		{
			id: "industry",
			label: "Industry",
			control: "multiselect",
			options: [
				{ value: "fintech", label: "Fintech" },
				{ value: "commerce", label: "Commerce" },
				{ value: "media", label: "Media" },
				{ value: "saas", label: "SaaS" },
			],
		},
		...BASE,
	],
	services: [
		// Leads the group: how a service is DELIVERED (booked time vs. a pipeline of tickets vs. a
		// one-off scope) is a bigger decision than what it is about, and it is what a reader arriving
		// from the Home "Sessions" chip has already chosen.
		{ id: "model", label: "Delivery model", control: "checkbox", options: MODEL_OPTIONS },
		{
			id: "cat",
			label: "Category",
			control: "multiselect",
			options: [
				{ value: "branding", label: "Branding" },
				{ value: "web", label: "Web" },
				{ value: "product", label: "Product" },
				{ value: "motion", label: "Motion" },
				{ value: "content", label: "Content" },
			],
		},
		moneyRange("price", "Price", 12000, 100),
		NEEDED_WITHIN,
		...BASE,
	],
	projects: [
		{
			id: "stage",
			label: "Stage",
			control: "checkbox",
			options: [
				{ value: "hiring", label: "Hiring" },
				{ value: "planning", label: "Planning" },
				{ value: "in-progress", label: "In progress" },
			],
		},
		{ id: "roles", label: "Roles", control: "multiselect", options: SKILL_OPTIONS },
		moneyRange("budget", "Budget", 150000, 5000),
	],
	products: [
		{
			id: "cat",
			label: "Category",
			control: "multiselect",
			options: [
				{ value: "ui-kit", label: "UI kits" },
				{ value: "templates", label: "Templates" },
				{ value: "presets", label: "Presets" },
				{ value: "icons", label: "Icons" },
				{ value: "3d", label: "3D" },
			],
		},
		moneyRange("price", "Price", 200, 5),
		...BASE,
	],
	articles: [
		{
			id: "topic",
			label: "Topic",
			control: "multiselect",
			options: [
				{ value: "hiring", label: "Hiring" },
				{ value: "payments", label: "Payments" },
				{ value: "teams", label: "Teams" },
				{ value: "getting-started", label: "Getting started" },
			],
		},
		{
			id: "readMinutes",
			label: "Read time",
			control: "range",
			min: 1,
			max: 30,
			step: 1,
			suffix: "min",
		},
	],
};

/**
 * Category → facet list, parsed through the SSOT. Referenced by the sidebar via
 * {@link activeFilterConfigs}; read directly only where the dynamic half is known to be absent.
 */
export const FILTER_CONFIG: Record<ExploreCategory, Facet[]> = Object.fromEntries(
	Object.entries(STATIC).map(([category, facets]) => [
		category,
		facets.map((f) => FacetSchema.parse(f)),
	]),
) as Record<ExploreCategory, Facet[]>;

/**
 * The facet list the sidebar renders for a scope: the static per-category facets merged with the
 * scope-specific ones the discovery service attached to the payload (`SearchPayload.facets`), every
 * money range re-scaled into the viewer's display currency (`money`). This is the ONE seam a
 * category-specific dynamic filter enters through — the renderer maps over the result and never
 * learns which half a facet came from — and the one list the active count, the reset and the panel
 * all read, so a range's "default" is decided against the same bounds everywhere.
 */
export function activeFilterConfigs(
	category: ExploreCategory,
	dynamic: readonly Facet[] | undefined = [],
	money?: FacetMoneyView,
): Facet[] {
	const merged = mergeFacets(FILTER_CONFIG[category], dynamic);
	return money ? moneyFacets(merged, money) : merged;
}
// #endregion

// #region Money ranges
/** The viewer's money presentation, as the currency store resolves it (SSR scope or client signals). */
export interface FacetMoneyView {
	/** The display currency the URL's money figures are in. */
	currency: string;
	/** The platform FX table, or `null` before one is known. */
	table: Pick<FxRateTable, "base" | "rates"> | null;
	/** The locale the boxes format in (it decides the currency's mark). */
	locale: string;
}

/** The nearest 1 / 2 / 5 × 10ⁿ step to `raw`, never under 1 — a track a reader can type figures on. */
function niceStep(raw: number): number {
	if (!(raw > 0)) return 1;
	const exp = 10 ** Math.floor(Math.log10(raw));
	const f = raw / exp;
	const m = f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10;
	return Math.max(1, m * exp);
}

/** The mark `locale` prints for `currency` ("£", "€", "¥"), or the ISO code when it has none. */
export function currencyMark(currency: string, locale: string): string {
	try {
		const part = new Intl.NumberFormat(locale, {
			style: "currency",
			currency,
			currencyDisplay: "narrowSymbol",
		}).formatToParts(0).find((p) => p.type === "currency");
		return part?.value ?? currency;
	} catch {
		return currency;
	}
}

/**
 * One money range in the viewer's display currency: the authored track multiplied by the FX rate and
 * rounded onto a 1/2/5 step, so a yen reader gets a yen-sized track rather than a pound track wearing
 * a yen mark. Without a rate the authored figures stand, still marked in the DISPLAY currency, because
 * that is the currency the query reads the URL's figures in.
 */
function moneyRangeIn(facet: RangeFacet, view: FacetMoneyView): RangeFacet {
	const authored = facet.currency ?? PLATFORM_BASE_CURRENCY;
	const rate = view.table ? resolveRate(view.table, authored, view.currency) : null;
	const symbol = currencyMark(view.currency, view.locale);
	if (rate === null || rate === 1) return { ...facet, currency: view.currency, symbol };
	const step = niceStep(facet.step * rate);
	return {
		...facet,
		currency: view.currency,
		symbol,
		step,
		min: Math.floor((facet.min * rate) / step) * step,
		max: Math.ceil((facet.max * rate) / step) * step,
	};
}

/** Every money range in `facets` re-scaled for `view`; every other facet unchanged. */
export function moneyFacets(facets: readonly Facet[], view: FacetMoneyView): Facet[] {
	return facets.map((f) => f.control === "range" && f.currency ? moneyRangeIn(f, view) : f);
}

/**
 * Carry every set money range in `p` from `from` into `view`'s currency: each bound multiplied by
 * the rate and snapped outward onto the new track's step (so the band never shrinks past a listing
 * the reader could see), then normalised against the new track (`facets`, already in `view`). Returns
 * `p` itself when there is nothing to carry — no money range set, or no rate between the two.
 */
export function rebaseMoneyFilters<P extends { filters: Record<string, string[]> }>(
	p: P,
	from: string,
	facets: readonly Facet[],
	view: FacetMoneyView,
): P {
	const rate = view.table ? resolveRate(view.table, from, view.currency) : null;
	if (rate === null || rate === 1) return p;
	let filters: Record<string, string[]> | null = null;
	for (const f of facets) {
		const values = p.filters[f.id];
		if (f.control !== "range" || !f.currency || !values?.length) continue;
		// One value is the legacy "up to" form: only its upper bound is a figure to carry.
		const legacy = values.length === 1;
		const lo = legacy ? Number.NaN : Number(values[0]);
		const hi = Number(legacy ? values[0] : values[1]);
		const next = normaliseFacetValues(f, [
			String(Number.isFinite(lo) ? Math.floor((lo * rate) / f.step) * f.step : f.min),
			String(Number.isFinite(hi) ? Math.ceil((hi * rate) / f.step) * f.step : f.max),
		]);
		filters ??= { ...p.filters };
		if (next.length) filters[f.id] = next;
		else delete filters[f.id];
	}
	return filters ? { ...p, filters } : p;
}
// #endregion

// #region Value labels
/**
 * The reader-facing label for a stored facet value — `web` → "Web", `ui-kit` → "UI kits" — read from
 * the facet's own options, so a fact and the filter chip that selects it say the same word. A value
 * no option names is humanised (`getting-started` → "Getting started") rather than printed raw.
 */
export function facetValueLabel(category: ExploreCategory, facetId: string, value: string): string {
	const facet = FILTER_CONFIG[category].find((f) => f.id === facetId);
	const option = facet && "options" in facet
		? facet.options.find((o) => String(o.value) === value)
		: undefined;
	if (option) return option.label;
	const words = value.replace(/[-_]+/g, " ").trim();
	return words ? words[0].toUpperCase() + words.slice(1) : value;
}
// #endregion
