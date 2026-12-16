/**
 * The client's date (PRODUCT_SPEC §Search & Discovery, Decision #769): everyone stays in the results, a
 * seller with more work in hand is dated later, and whoever would miss the date drops by how late they are.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import type { ExploreItem, ExploreParams, ServiceItem } from "@projective/types/explore";
import { test } from "@projective/testing";
import {
	datedScore,
	deadlineLens,
	type DeliveryInputs,
	neededWithinDays,
	profileJobDays,
	serviceJobDays,
	withForecasts,
} from "./deadline.ts";
import { getResults } from "./query.ts";
import { semanticResults } from "./semantic.ts";
import { blendContext } from "./personalise.ts";
import { NO_WEIGHTS, type RankingWeights } from "./ranking.ts";

// #region Fixtures
const NOW = Date.parse("2026-12-16T09:00:00Z");
const WEIGHTS: RankingWeights = { ...NO_WEIGHTS, deadline_fit: 0.15, text_relevance: 2 };
const busyFor = (days: number): string => new Date(NOW + days * 86_400_000).toISOString();

function logo(id: string, extra: Partial<ServiceItem> = {}): ServiceItem {
	return {
		id,
		type: "services",
		title: `Logo design ${id}`,
		owner: { handle: `@${id}`, name: id, avatar: "", kind: "freelancer" },
		skills: [],
		summary: "",
		createdAt: "2026-09-01",
		price: "$100",
		priceMinor: 10_000,
		currency: "USD",
		delivery: "2-day delivery",
		category: "branding",
		serviceType: "One-Off",
		...extra,
	};
}

/** The best seller is booked for three days; the free one is rated a little lower; the last never delivers. */
const BOOKED = logo("booked", { priceMinor: 5_000 });
const FREE = logo("free");
const SESSION = logo("session", { serviceType: "Session", sessionPrice: 50 });
const CORPUS: ExploreItem[] = [BOOKED, FREE, SESSION];
const SCORES = new Map([["booked", 4], ["free", 3], ["session", 1]]);
const DELIVERY = new Map<string, DeliveryInputs>([
	["booked", { jobDays: 2, record: { busyUntil: busyFor(3), pace: 1, ratio: 1 } }],
	["free", { jobDays: 2, record: { busyUntil: null, pace: 1, ratio: 1 } }],
]);

const params = (delivery: string[], over: Partial<ExploreParams> = {}): ExploreParams => ({
	q: "",
	category: "services",
	sort: "recommended",
	filters: delivery.length ? { delivery } : {},
	...over,
});
const lensFor = (p: ExploreParams, weights = WEIGHTS) => deadlineLens(p, DELIVERY, weights, NOW);
const ids = (items: readonly ExploreItem[]) => items.map((it) => it.id);
const search = (p: ExploreParams, weights = WEIGHTS) =>
	ids(getResults(CORPUS, p, SCORES, weights, undefined, lensFor(p, weights)));
// #endregion

test("without a date, how busy a seller is changes nothing", () => {
	const open = params([]);
	assertEquals(neededWithinDays(open), null);
	assertEquals(lensFor(open), null);
	assertEquals(search(open), ["booked", "free", "session"]);
	assertEquals(withForecasts(CORPUS, null), CORPUS);
});

test("needed in 2 days: a booked seller who would take 5 drops below a free one, and stays listed", () => {
	const lens = lensFor(params(["2"]));
	assertEquals(lens?.forecast("booked"), { days: 5, date: "2026-12-21", lateDays: 3 });
	assertEquals(lens?.forecast("free"), { days: 2, date: "2026-12-18", lateDays: 0 });
	assertAlmostEquals(lens?.fit("booked") ?? 0, 0.55);
	assertEquals(search(params(["2"])), ["free", "booked", "session"]);
});

test("a later date lets the booked seller keep their place", () => {
	assertEquals(search(params(["7"])), ["booked", "free", "session"]);
});

test("a booked time and an item with nothing to predict are never dated", () => {
	const lens = lensFor(params(["1"]));
	assertEquals(lens?.forecast("session"), undefined);
	assertEquals(lens?.fit("session"), 1);
});

test("a typed search weighs the date after the words", () => {
	const typed = params(["2"], { q: "logo design", sort: "best_match" });
	assertEquals(search({ ...typed, filters: {} })[0], "booked");
	assertEquals(search(typed)[0], "free");
});

test("a field order the client picked is theirs: the date never re-orders it", () => {
	const byPrice = params(["2"], { sort: "price_asc" });
	assertEquals(search(byPrice)[0], "booked");
});

test("the similarity and context blends apply the date once", () => {
	const p = params(["2"], { q: "logo", sort: "recommended" });
	const similarity = new Map([["booked", 0.9], ["free", 0.88]]);
	const semantic = (lens = lensFor(p)) =>
		ids(semanticResults(CORPUS, p, SCORES, similarity, WEIGHTS, undefined, undefined, lens));
	assertEquals(semantic(null)[0], "booked");
	assertEquals(semantic()[0], "free");
	assertEquals(ids(blendContext(CORPUS, similarity, 0.25))[0], "booked");
	assertEquals(ids(blendContext(CORPUS, similarity, 0.25, lensFor(p)?.fit))[0], "free");
});

test("switching the weight off keeps the dates and stops the re-ordering", () => {
	const off = { ...WEIGHTS, deadline_fit: 0 };
	assertEquals(search(params(["2"]), off), ["booked", "free", "session"]);
	assertEquals(lensFor(params(["2"]), off)?.forecast("booked")?.lateDays, 3);
});

test("lateness never lifts a score at or under zero", () => {
	assertEquals(datedScore(-2, 0.2), -2);
	assertEquals(datedScore(0, 0.2), 0);
	assertEquals(datedScore(4, 0.5), 2);
});

test("a service with no stated time is a week; a profile is dated on its quickest service", () => {
	assertEquals(serviceJobDays(undefined), 7);
	assertEquals(serviceJobDays(3), 3);
	assertEquals(profileJobDays([7, 3, 10]), 3);
	assertEquals(profileJobDays([]), 0, "nothing listed: only the work in hand counts");
});

test("the dates are laid over copies; the shared catalogue's items are never changed", () => {
	const [dated] = withForecasts([BOOKED], lensFor(params(["2"])));
	assertEquals((dated as ServiceItem).forecast?.lateDays, 3);
	assert(!("forecast" in BOOKED));
});
