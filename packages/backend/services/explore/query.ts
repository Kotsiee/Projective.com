import { parsePriceMajor } from "./pricing.ts";
import { peekCatalog } from "./live-catalog.ts";
import { lexicalScorer } from "./lexical.ts";
import { bestMatchScore, byScore, NO_WEIGHTS, type RankingWeights } from "./ranking.ts";
import { type FxRateTable, resolveRate, toMajorUnits } from "@projective/types/finance";
import {
	type ExploreEntity,
	type ExploreItem,
	type ExploreParams,
	naturalExploreSortDir,
	pipelineTicketSpan,
	resolveExploreSortDir,
	type ResultGroup,
} from "@projective/types/explore";

/**
 * Explore — pure discovery selectors (server side).
 *
 * The query behind {@link ExploreBackendService}: filter + sort a corpus, fold it into the merged
 * Search-Results sections, and derive the related-terms row. PURE over the list it is handed — the
 * list itself is the live catalogue (`./live-catalog.ts`), loaded once per TTL and shared by every
 * discovery surface. Deterministic (no RNG, SSR/resume-safe).
 */

// #region Derived pricing (numeric — for sorting/filtering)
/** Lowest active linked-service price with statistical outliers trimmed via the IQR fence. */
export function lowestActivePrice(prices: number[]): number | null {
	if (prices.length === 0) return null;
	if (prices.length < 4) return Math.min(...prices);
	const s = [...prices].sort((a, b) => a - b);
	const quantile = (p: number): number => {
		const i = (s.length - 1) * p;
		const lo = Math.floor(i);
		const hi = Math.ceil(i);
		return s[lo] + (s[hi] - s[lo]) * (i - lo);
	};
	const q1 = quantile(0.25);
	const q3 = quantile(0.75);
	const fence = q1 - 1.5 * (q3 - q1);
	const kept = s.filter((v) => v >= fence);
	return kept.length ? kept[0] : s[0];
}
// #endregion

// #region Ranking
/** The best rating track available on an item (helper preferred) — used by the "Top rated" sort. */
function topScore(item: ExploreItem): number {
	return Math.max(item.rating?.asHelper?.value ?? 0, item.rating?.asClient?.value ?? 0);
}

/**
 * The `recommended` ordering: the discovery quality score (`./ranking.ts`), best first, against the
 * catalogue's `scoreById`.
 *
 * A marketplace-wide quality score, not a personalisation — nothing here reads a viewer. Exported so
 * the Home feed's Recommended lists, a `?sort=recommended` search and the typeahead's tie-break rank
 * through one ordering: two copies of "what we put forward" would eventually disagree, and the
 * disagreement would show up as the same corpus ordered two ways on two surfaces a reader moves
 * between in one click.
 *
 * Without `scores` every pair ties, so a stable sort keeps the list in the order it was handed — which,
 * for anything filtered from the catalogue, IS the recommended order, because the catalogue is
 * assembled best-first.
 */
export function compareRecommended(
	a: ExploreItem,
	b: ExploreItem,
	scores?: ReadonlyMap<string, number>,
): number {
	return scores ? byScore(scores)(a, b) : 0;
}

/**
 * Rank a list by its scores (see {@link compareRecommended}), returning a copy. Generic over the
 * element type so a caller holding a narrowed list (`ServiceItem[]`, `ProfileItem[]`) gets that type
 * back.
 */
export function rankRecommended<T extends ExploreItem>(
	items: readonly T[],
	scores: ReadonlyMap<string, number>,
): T[] {
	return [...items].sort(byScore(scores));
}

const NO_SCORES: ReadonlyMap<string, number> = new Map();

/**
 * `items` in Best match order for `q`: an item whose title is exactly the query first, then
 * {@link bestMatchScore} (quality + `text_relevance` × the lexical match), then the recommended
 * tie-break. Word rarity is measured over `corpus`. `null` when `q` holds no word to match.
 */
function rankBestMatch(
	items: readonly ExploreItem[],
	corpus: readonly ExploreItem[],
	q: string,
	scores: ReadonlyMap<string, number> | undefined,
	weights: RankingWeights,
): ExploreItem[] | null {
	const scorer = lexicalScorer(corpus, q);
	if (!scorer) return null;
	const quality = scores ?? NO_SCORES;
	const tie = byScore(quality);
	return items
		.map((item) => ({
			item,
			exact: scorer.exactTitle(item),
			total: bestMatchScore(quality.get(item.id) ?? 0, scorer.score(item), weights),
		}))
		.sort((a, b) => Number(b.exact) - Number(a.exact) || b.total - a.total || tie(a.item, b.item))
		.map((ranked) => ranked.item);
}
// #endregion

// #region Query
/** Parse a leading price out of a formatted string / derived floor for the "price" sort. */
function priceValue(item: ExploreItem): number {
	if (item.type === "services") {
		// Sort a pipeline by the figure its card leads with — its Low-intensity floor when sold at tiered
		// intensity, its one price when sold fixed — and a session by its per-session price, so the
		// range/unit pricing shown on the card orders consistently.
		if (item.serviceType === "Pipeline" && item.ticketPrice) {
			return pipelineTicketSpan(item)?.low ?? item.ticketPrice;
		}
		if (
			(item.serviceType === "Session" || item.serviceType === "Group Session") && item.sessionPrice
		) return item.sessionPrice;
		return item.priceMinor !== undefined
			? toMajorUnits(item.priceMinor, item.currency ?? "USD") ?? 0
			: parsePriceMajor(item.price);
	}
	if (item.type === "products") {
		return item.priceMinor !== undefined
			? toMajorUnits(item.priceMinor, item.currency ?? "USD") ?? 0
			: parsePriceMajor(item.price);
	}
	if (item.type === "freelancers" && item.servicePrices?.length) {
		return lowestActivePrice(item.servicePrices) ?? 0;
	}
	return Number.POSITIVE_INFINITY;
}

/** The currency {@link priceValue} is quoted in, or `null` when the item carries none it can name. */
function priceCurrency(item: ExploreItem): string | null {
	if (item.type === "services" || item.type === "products") return item.currency ?? "USD";
	if (item.type === "freelancers") return item.serviceCurrency ?? null;
	return null;
}

/**
 * The money context a search's money facets are read in: the viewer's display currency (the URL's
 * `price` / `budget` figures are in it, because that is the currency the sidebar printed) and the
 * platform FX table that projects every listing into it. Presentation-grade conversion — the same
 * read-time projection a card's price makes — never a settlement figure.
 */
export interface QueryMoney {
	currency: string;
	table: Pick<FxRateTable, "base" | "rates">;
}

/**
 * `major` units of `from` in the money context's currency. Without a context the figure stands as it
 * is (the historical, currency-blind comparison); with one, a figure that cannot be projected — no
 * currency, no rate — is `NaN`, which every money facet treats as "cannot apply".
 */
function inQueryMoney(major: number, from: string | null, money: QueryMoney | undefined): number {
	if (!money || !Number.isFinite(major)) return major;
	if (!from) return Number.NaN;
	const rate = resolveRate(money.table, from, money.currency);
	return rate === null ? Number.NaN : major * rate;
}

/** A project's escrow budget in major units of its own currency, or `null` when it has none yet. */
function budgetMajor(item: ExploreItem): number | null {
	if (item.type !== "projects" || item.budgetMinor === undefined) return null;
	return toMajorUnits(item.budgetMinor, item.currency ?? "USD");
}

/**
 * A service's promised delivery window in DAYS, read off its display string (`"10-day delivery"`,
 * `"2-week delivery"`) — the same string the card prints, so the facet and the card cannot disagree.
 * `null` for anything that is not a service or does not name a window, and such an item is never
 * excluded by the delivery facet: a filter that cannot apply must be inert, not destructive.
 */
export function deliveryDays(item: ExploreItem): number | null {
	if (item.type !== "services") return null;
	const m = /(\d+)\s*-?\s*(day|week|month)/i.exec(item.delivery);
	if (!m) return null;
	const n = Number(m[1]);
	const unit = m[2].toLowerCase();
	return unit === "week" ? n * 7 : unit === "month" ? n * 30 : n;
}

/**
 * The `[lo, hi]` a range facet's URL values stand for. Two values are the pair; ONE value is the
 * legacy "up to" form the old single-thumb slider wrote, and still resolves (a bookmarked
 * `?price=500` keeps meaning "up to $500"). Anything unparseable is unbounded on that side.
 */
function rangeBounds(values: string[] | undefined): [number, number] | null {
	if (!values?.length) return null;
	const a = Number(values[0]);
	const b = Number(values[1]);
	if (values.length === 1) {
		return Number.isFinite(a) ? [Number.NEGATIVE_INFINITY, a] : null;
	}
	const lo = Number.isFinite(a) ? a : Number.NEGATIVE_INFINITY;
	const hi = Number.isFinite(b) ? b : Number.POSITIVE_INFINITY;
	return lo <= hi ? [lo, hi] : [hi, lo];
}

/**
 * Sibling entity types folded into a merged scope. "Freelancers & Teams" and "People & Businesses"
 * are single split-talent scopes, so those tokens match both members.
 */
const CATEGORY_TYPES: Partial<Record<ExploreParams["category"], ExploreEntity[]>> = {
	freelancers: ["freelancers", "teams"],
	users: ["users", "businesses"],
};

/** Whether an item belongs to a selected top-level category (`all` matches everything). */
export function inCategory(item: ExploreItem, category: ExploreParams["category"]): boolean {
	if (category === "all") return true;
	return (CATEGORY_TYPES[category] ?? [category]).includes(item.type);
}

/** The entity formats a category covers, or `null` for `all` — the same scopes as {@link inCategory}. */
export function categoryEntities(category: ExploreParams["category"]): ExploreEntity[] | null {
	if (category === "all") return null;
	return CATEGORY_TYPES[category] ?? [category];
}

/**
 * Whether a sort is a field order a reader picked (rating, price, newest). The two ranked orders —
 * Best match and Recommended — and any unknown value are not.
 */
export function isExplicitSort(sort: string): boolean {
	return sort === "rating" || sort === "price_asc" || sort === "newest";
}

function matchesQuery(item: ExploreItem, q: string): boolean {
	if (!q) return true;
	const hay = [
		item.title,
		item.owner.name,
		item.owner.handle,
		item.summary,
		...item.skills.map((s) => s.label),
		"category" in item ? String(item.category) : "",
	].join(" ").toLowerCase();
	return q.toLowerCase().split(/\s+/).every((term) => hay.includes(term));
}

/**
 * The discovery query. Filters the corpus by free-text `q` and top-level `category`, then applies the
 * adaptive facet filters and the `sort` in its direction (`dir`, a field order only). The money
 * facets (`price`, `budget`) and the price order read every listing in `money`'s currency when it
 * is given — the viewer's display currency the sidebar printed the figures in. `recommended` (and any unknown sort) ranks by `scores` — the
 * catalogue's `scoreById`; without them the corpus keeps its own order (see {@link compareRecommended}).
 * `best_match` ranks by how well each item matches `q` blended with those scores through `weights`'
 * `text_relevance` (the catalogue's `weights`), and is the recommended order when `q` has no word.
 */
export function getResults(
	corpus: readonly ExploreItem[],
	params: ExploreParams,
	scores?: ReadonlyMap<string, number>,
	weights: RankingWeights = NO_WEIGHTS,
	money?: QueryMoney,
): ExploreItem[] {
	const category = params.category;
	const price = (it: ExploreItem): number => inQueryMoney(priceValue(it), priceCurrency(it), money);
	let items = corpus.filter((it) => inCategory(it, category) && matchesQuery(it, params.q));

	const skillFacet = params.filters.skill ?? params.filters.roles;
	if (skillFacet?.length) {
		items = items.filter((it) => it.skills.some((s) => skillFacet.includes(s.category)));
	}
	if (params.filters.verified?.includes("verified")) {
		items = items.filter((it) => it.owner.verified);
	}
	const catFacet = params.filters.cat;
	if (catFacet?.length) {
		items = items.filter((it) =>
			(it.type === "services" || it.type === "products") && catFacet.includes(it.category)
		);
	}
	const modelFacet = params.filters.model;
	if (modelFacet?.length) {
		// Delivery model is a `ServiceItem` field, not a category. Non-services are left untouched: a
		// `model` value surviving a category switch in the URL must not empty a projects page.
		items = items.filter((it) => it.type !== "services" || modelFacet.includes(it.serviceType));
	}
	const stageFacet = params.filters.stage;
	if (stageFacet?.length) {
		items = items.filter((it) =>
			it.type === "projects" &&
			stageFacet.some((s) => it.stage.toLowerCase().startsWith(s.replace("-", " ")))
		);
	}
	const priceRange = rangeBounds(params.filters.price);
	if (priceRange) {
		items = items.filter((it) => {
			const v = price(it);
			return !Number.isFinite(v) || (v >= priceRange[0] && v <= priceRange[1]);
		});
	}
	const budgetRange = rangeBounds(params.filters.budget);
	if (budgetRange) {
		// A brief with no budget yet cannot be said to sit inside one, so the facet excludes it; a
		// non-project is left untouched, as every scope-specific facet leaves the other scopes.
		items = items.filter((it) => {
			if (it.type !== "projects") return true;
			const major = budgetMajor(it);
			const v = major === null ? Number.NaN : inQueryMoney(major, it.currency ?? "USD", money);
			return Number.isFinite(v) && v >= budgetRange[0] && v <= budgetRange[1];
		});
	}
	const readRange = rangeBounds(params.filters.readMinutes);
	if (readRange) {
		items = items.filter((it) =>
			it.type !== "articles" || (it.readMinutes >= readRange[0] && it.readMinutes <= readRange[1])
		);
	}
	const topicFacet = params.filters.topic;
	if (topicFacet?.length) {
		items = items.filter((it) => it.type !== "articles" || topicFacet.includes(it.topic));
	}
	const deliveryMax = Number(params.filters.delivery?.[0]);
	if (Number.isFinite(deliveryMax)) {
		items = items.filter((it) => {
			const d = deliveryDays(it);
			return d === null || d <= deliveryMax;
		});
	}
	const ratingMin = Number(params.filters.rating?.[0]);
	if (Number.isFinite(ratingMin)) {
		items = items.filter((it) => topScore(it) >= ratingMin);
	}

	let sorted = [...items];
	// A field order runs in its natural direction unless the reader reversed it; `flip` is +1 for the
	// natural direction and -1 for the reverse, applied to the order's own comparator.
	const dir = resolveExploreSortDir(params.sort, params.dir);
	const flip = dir && dir !== naturalExploreSortDir(params.sort) ? -1 : 1;
	switch (params.sort) {
		case "rating":
			sorted.sort((a, b) => flip * (topScore(b) - topScore(a)));
			break;
		case "price_asc":
			// An item with no readable price trails in BOTH directions: reversing the order is asking
			// for the dearest first, not for the unpriced ones.
			sorted.sort((a, b) => {
				const pa = price(a);
				const pb = price(b);
				const fa = Number.isFinite(pa);
				const fb = Number.isFinite(pb);
				if (fa !== fb) return fa ? -1 : 1;
				return fa ? flip * (pa - pb) : 0;
			});
			break;
		case "newest":
			sorted.sort((a, b) => flip * b.createdAt.localeCompare(a.createdAt));
			break;
		case "best_match": {
			const ranked = rankBestMatch(sorted, corpus, params.q, scores, weights);
			if (ranked) sorted = ranked;
			else if (scores) sorted.sort(byScore(scores));
			break;
		}
		default:
			if (scores) sorted.sort(byScore(scores));
	}
	return sorted;
}
// #endregion

// #region Grouping
/**
 * The merged section definitions, in the canonical Search-Results order:
 * Services → Products → Freelancers & Teams → Projects → People & Businesses → Articles.
 */
const RESULT_GROUPS: Array<Omit<ResultGroup, "items">> = [
	{ key: "services", title: "Services", primary: "services", variant: "rail" },
	{ key: "products", title: "Products", primary: "products", variant: "rail" },
	{ key: "talent", title: "Freelancers & Teams", primary: "freelancers", variant: "rail" },
	{ key: "projects", title: "Projects", primary: "projects", variant: "list" },
	{ key: "people", title: "People & Businesses", primary: "users", variant: "rail" },
	{ key: "articles", title: "Articles", primary: "articles", variant: "rail" },
];

/** The entity formats folded into each merged section key. */
const GROUP_MEMBERS: Record<string, ExploreEntity[]> = {
	services: ["services"],
	products: ["products"],
	talent: ["freelancers", "teams"],
	projects: ["projects"],
	people: ["users", "businesses"],
	articles: ["articles"],
};

/** Fold results into the merged Search-Results sections, preserving ranked order. Empty sections drop. */
export function groupResults(items: ExploreItem[]): ResultGroup[] {
	return RESULT_GROUPS
		.map((g) => ({
			...g,
			items: items.filter((it) => GROUP_MEMBERS[g.key].includes(it.type)),
		}))
		.filter((g) => g.items.length > 0);
}

/** Classify a freelancer's utilisation into a load band (drives the workload meter copy/severity). */
export function workloadBand(
	level: number,
): { id: "light" | "moderate" | "busy"; label: string } {
	if (level >= 85) return { id: "busy", label: "Busy" };
	if (level >= 50) return { id: "moderate", label: "Moderate" };
	return { id: "light", label: "Light" };
}
// #endregion

// #region Related
/**
 * The results header's "Related" row — the categories and skills most common among what is actually
 * listed in this scope, most frequent first, with the current query removed.
 *
 * Derived from the corpus rather than curated, so a related term always leads somewhere: a curated
 * list suggests searches the marketplace may have nothing for, and a suggestion that returns zero
 * results teaches a reader to stop trusting the row.
 */
export function relatedSearches(
	corpus: readonly ExploreItem[],
	params: ExploreParams,
	limit = 6,
): string[] {
	const q = params.q.trim().toLowerCase();
	const counts = new Map<string, { label: string; n: number }>();
	const bump = (raw: string) => {
		const label = raw.trim();
		const key = label.toLowerCase();
		if (!label || key === q) return;
		const entry = counts.get(key);
		if (entry) entry.n++;
		else counts.set(key, { label: label[0].toUpperCase() + label.slice(1), n: 1 });
	};
	for (const it of corpus) {
		if (!inCategory(it, params.category)) continue;
		if ("category" in it && typeof it.category === "string") bump(it.category);
		for (const s of it.skills) bump(s.label);
	}
	return [...counts.values()]
		.sort((a, b) => b.n - a.n || a.label.localeCompare(b.label))
		.slice(0, limit)
		.map((e) => e.label);
}
// #endregion

// #region Synchronous bridge (transitional)
/**
 * Resolve an item id against the most recently LOADED catalogue, synchronously.
 *
 * TRANSITIONAL. It exists for the booking and pipeline-instantiation resolvers, which still resolve a
 * listing id synchronously against the snapshot; this function goes when they read the catalogue the
 * way every other async caller does — `await loadCatalog()` and `catalog.byId`. Returns `undefined`
 * when no catalogue has been loaded in this process yet, which is why the routes that reach it warm
 * the catalogue first.
 */
export function findItem(id: string): ExploreItem | undefined {
	return peekCatalog()?.byId.get(id);
}
// #endregion
