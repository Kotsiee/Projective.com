import { assert, assertEquals } from "@std/assert";
import {
	deliveryDays,
	getResults,
	groupResults,
	type QueryMoney,
	relatedSearches,
} from "./query.ts";
import type {
	ArticleItem,
	ExploreItem,
	ExploreParams,
	ProjectItem,
	ServiceItem,
} from "@projective/types/explore";

/**
 * The facet contract between the sidebar and the discovery query. The sidebar writes `price` as a
 * `[min, max]` pair (and once wrote a single "up to" value, which a bookmark may still carry) and
 * `delivery` as a number of days; what is pinned here is that the query reads both forms the way
 * the sidebar means them, since a facet that silently applies nothing looks exactly like a corpus
 * with no matches.
 *
 * The query is pure over the list it is handed, so these build a small corpus inline rather than
 * reading the database — the rules under test are the query's, not the data's.
 */

// #region Corpus
const owner = { handle: "@studio", name: "Studio", avatar: "", kind: "team" as const };

function service(
	id: string,
	priceMinor: number,
	delivery: string,
	extra: Partial<ServiceItem> = {},
): ServiceItem {
	return {
		id,
		type: "services",
		title: `Service ${id}`,
		owner,
		skills: [{ label: "Branding", category: "design" }],
		summary: "A test service.",
		createdAt: "2026-09-01",
		price: `$${priceMinor / 100}`,
		priceMinor,
		currency: "USD",
		delivery,
		category: "branding",
		serviceType: "One-Off",
		...extra,
	};
}

const CORPUS: ExploreItem[] = [
	service("svc-aaaaaaaaaa", 90_000, "5-day delivery"),
	service("svc-bbbbbbbbbb", 250_000, "2-week delivery"),
	service("svc-cccccccccc", 480_000, "10-day delivery", {
		serviceType: "Pipeline",
		ticketPrice: 220,
		tieredIntensity: true,
		category: "motion",
		skills: [{ label: "Motion design", category: "motion" }],
	}),
	service("svc-dddddddddd", 18_000, "60-minute session", {
		serviceType: "Session",
		sessionPrice: 180,
	}),
];

function params(filters: Record<string, string[]>, q = ""): ExploreParams {
	return { q, category: "services", sort: "recommended", filters };
}
// #endregion

Deno.test("deliveryDays reads day, week and month windows off the display string", () => {
	const base = CORPUS[0] as ServiceItem;
	assertEquals(deliveryDays({ ...base, delivery: "10-day delivery" }), 10);
	assertEquals(deliveryDays({ ...base, delivery: "2-week delivery" }), 14);
	assertEquals(deliveryDays({ ...base, delivery: "1 month" }), 30);
	assertEquals(deliveryDays({ ...base, delivery: "on request" }), null);
});

Deno.test("a delivery facet keeps only services delivered within the window", () => {
	const all = getResults(CORPUS, params({}));
	const fast = getResults(CORPUS, params({ delivery: ["7"] }));
	assert(fast.length < all.length);
	for (const it of fast) {
		const d = deliveryDays(it);
		assert(d === null || d <= 7);
	}
});

Deno.test("a price pair bounds both ends and the legacy single value still means 'up to'", () => {
	const all = getResults(CORPUS, params({}));
	const pair = getResults(CORPUS, params({ price: ["1000", "3000"] }));
	const upTo = getResults(CORPUS, params({ price: ["3000"] }));
	assert(pair.length <= upTo.length);
	assert(upTo.length <= all.length);
	assertEquals(getResults(CORPUS, params({ price: ["3000", "1000"] })).length, pair.length);
});

Deno.test("a pipeline sorts by its low-intensity floor, a session by its per-session price", () => {
	const sorted = getResults(CORPUS, { ...params({}), sort: "price_asc" }).map((it) => it.id);
	// Pipeline floor = 220 × 0.75 = 165 < session 180 < one-offs 900 / 2500; its standard 220 would not lead.
	assertEquals(sorted, ["svc-cccccccccc", "svc-dddddddddd", "svc-aaaaaaaaaa", "svc-bbbbbbbbbb"]);
});

/*
 * The isolated feed used to be padded to 144 by cycling the corpus under suffixed ids, so a query
 * with four matches showed a hundred and forty. The query layer now returns exactly what matched.
 */
Deno.test("a query returns exactly the matching items — never a padded pool", () => {
	assertEquals(getResults(CORPUS, params({}, "motion")).map((it) => it.id), ["svc-cccccccccc"]);
	assertEquals(getResults(CORPUS, params({}, "no such thing")).length, 0);
});

Deno.test("groupResults drops empty sections and keeps ranked order within one", () => {
	const groups = groupResults(getResults(CORPUS, { ...params({}), category: "all" }));
	assertEquals(groups.map((g) => g.key), ["services"]);
	assertEquals(groups[0].items.length, CORPUS.length);
});

Deno.test("related searches come from what is listed, most frequent first, minus the query", () => {
	const related = relatedSearches(CORPUS, params({}, "branding"));
	assert(!related.map((r) => r.toLowerCase()).includes("branding"));
	assert(related.includes("Motion design"));
});

// #region Direction + money
/*
 * `?dir=` reverses a field order's own comparator and nothing else: an item with no readable price
 * still trails when the dearest come first. A money facet reads its figures in the viewer's display
 * currency, so a listing quoted in another currency is projected through the FX table before it is
 * compared — a GBP reader's "£2,100–£3,000" does not admit a $2,500 listing worth about £2,000.
 */
function project(id: string, budgetMinor: number | undefined, currency = "USD"): ProjectItem {
	return {
		id,
		type: "projects",
		title: `Project ${id}`,
		owner,
		skills: [],
		summary: "A test brief.",
		createdAt: "2026-09-02",
		org: "Org",
		stage: "hiring",
		budget: budgetMinor === undefined ? "" : `$${budgetMinor / 100}`,
		...(budgetMinor === undefined ? {} : { budgetMinor, currency }),
		classification: "one-off",
		roles: [],
		phases: [],
	};
}

function article(id: string, topic: string, readMinutes: number): ArticleItem {
	return {
		id,
		type: "articles",
		title: `Article ${id}`,
		owner,
		skills: [],
		summary: "A test article.",
		createdAt: "2026-09-03",
		topic,
		readMinutes,
	};
}

const GBP_VIEW: QueryMoney = {
	currency: "GBP",
	table: { base: "GBP", rates: { GBP: 1, USD: 1.25 } },
};

Deno.test("dir=desc reverses the price order, and an unpriced item trails both ways", () => {
	const reversed = getResults(CORPUS, { ...params({}), sort: "price_asc", dir: "desc" });
	assertEquals(reversed.map((it) => it.id), [
		"svc-bbbbbbbbbb",
		"svc-aaaaaaaaaa",
		"svc-dddddddddd",
		"svc-cccccccccc",
	]);
	const mixed = [project("prj-aaaaaaaaaa", 100_000), ...CORPUS];
	for (const dir of ["asc", "desc"] as const) {
		const ids = getResults(mixed, { ...params({}), category: "all", sort: "price_asc", dir })
			.map((it) => it.id);
		assertEquals(ids.at(-1), "prj-aaaaaaaaaa", dir);
	}
});

Deno.test("dir reverses Date listed; a ranked order ignores it", () => {
	const dated = [
		service("svc-eeeeeeeeee", 10_000, "5-day delivery", { createdAt: "2026-01-01" }),
		service("svc-ffffffffff", 10_000, "5-day delivery", { createdAt: "2026-06-01" }),
	];
	const newest = getResults(dated, { ...params({}), sort: "newest" }).map((it) => it.id);
	const oldest = getResults(dated, { ...params({}), sort: "newest", dir: "asc" })
		.map((it) => it.id);
	assertEquals(newest, ["svc-ffffffffff", "svc-eeeeeeeeee"]);
	assertEquals(oldest, ["svc-eeeeeeeeee", "svc-ffffffffff"]);
	assertEquals(
		getResults(CORPUS, { ...params({}), dir: "asc" }).map((it) => it.id),
		getResults(CORPUS, params({})).map((it) => it.id),
	);
});

Deno.test("a price facet compares in the display currency when the search carries one", () => {
	const band = params({ price: ["2100", "3000"] });
	assert(getResults(CORPUS, band).some((it) => it.id === "svc-bbbbbbbbbb"), "USD-blind keeps it");
	const inGbp = getResults(CORPUS, band, undefined, undefined, GBP_VIEW).map((it) => it.id);
	assert(!inGbp.includes("svc-bbbbbbbbbb"), "$2,500 is £2,000, under the band");
	const low = getResults(CORPUS, params({ price: ["700", "800"] }), undefined, undefined, GBP_VIEW);
	assertEquals(low.map((it) => it.id), ["svc-aaaaaaaaaa"]);
});

Deno.test("a budget facet bounds projects in the display currency and drops a brief with none", () => {
	const briefs = [
		project("prj-aaaaaaaaaa", 500_000),
		project("prj-bbbbbbbbbb", 2_000_000),
		project("prj-cccccccccc", undefined),
		project("prj-dddddddddd", 900_000, "GBP"),
	];
	const p: ExploreParams = { ...params({ budget: ["3000", "10000"] }), category: "projects" };
	const ids = getResults(briefs, p, undefined, undefined, GBP_VIEW).map((it) => it.id);
	assertEquals(ids.toSorted(), ["prj-aaaaaaaaaa", "prj-dddddddddd"]);
});

Deno.test("read time and topic narrow articles and leave every other scope alone", () => {
	const reads = [article("art-aaaaaaaaaa", "Payments", 4), article("art-bbbbbbbbbb", "Teams", 12)];
	const all = [...reads, ...CORPUS];
	const p = (filters: Record<string, string[]>): ExploreParams => ({
		...params(filters),
		category: "all",
	});
	const short = getResults(all, p({ readMinutes: ["0", "5"] })).map((it) => it.id);
	assert(short.includes("art-aaaaaaaaaa") && !short.includes("art-bbbbbbbbbb"));
	assertEquals(short.filter((id) => id.startsWith("svc-")).length, CORPUS.length);
	const topic = getResults(all, p({ topic: ["Teams"] })).map((it) => it.id);
	assert(topic.includes("art-bbbbbbbbbb") && !topic.includes("art-aaaaaaaaaa"));
});
// #endregion
