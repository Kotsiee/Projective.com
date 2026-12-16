import { assert, assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import type { ExploreItem, ExploreParams, ServiceItem } from "@projective/types/explore";
import {
	type BoardFlight,
	type Candidate,
	drawWeight,
	fillSlots,
	type FlightListing,
	homeOffers,
	type PromotionDials,
	type PromotionViewer,
	type RailOffer,
	searchOffers,
} from "./placement-engine.ts";

// #region Fixtures
const DIALS: PromotionDials = {
	slotsPerRail: 1,
	matchMin: 0.34,
	relatedMin: 0.3,
	relatedRelative: 0.8,
	personal: true,
	personalTopShare: 0.1,
};

function svc(id: string, title: string, category = "branding"): ServiceItem {
	return {
		id,
		type: "services",
		title,
		owner: { handle: "@ana", name: "Ana", avatar: "", kind: "freelancer" },
		skills: [],
		summary: `${title}.`,
		createdAt: "2026-09-01T00:00:00.000Z",
		price: "$100",
		priceMinor: 10_000,
		currency: "USD",
		delivery: "7-day delivery",
		category,
		serviceType: "One-Off",
	};
}

function flight(id: string, over: Partial<BoardFlight> = {}): BoardFlight {
	return {
		id,
		entityId: `entity-${id}`,
		surface: "explore_results",
		owner: `user:${id}`,
		reliability: 0.5,
		need: 1,
		turn: 0,
		held: false,
		...over,
	};
}

function on(item: ServiceItem, over: Partial<BoardFlight> = {}): FlightListing {
	return { flight: flight(item.id, over), item };
}

function query(q: string, filters: ExploreParams["filters"] = {}): ExploreParams {
	return { q, category: "services", sort: "best_match", filters };
}

/** The services rail of a search over `flights`. */
function rail(
	flights: FlightListing[],
	params: ExploreParams,
	results: ExploreItem[],
	similarity: Record<string, number> | null,
): RailOffer {
	const [offer] = searchOffers({
		flights,
		params,
		results,
		similarity: similarity && new Map(Object.entries(similarity)),
		dials: DIALS,
	});
	return offer;
}

const tiers = (offer: RailOffer) => offer.candidates.map((c) => [c.item.id, c.tier]);

const LOGO = svc("svc-logo", "Logo design");
const MARK = svc("svc-mark", "Wordmark and symbol");
const VIDEO = svc("svc-video", "Launch video", "video");
// #endregion

// #region Relevance
test("search — a listing matches by holding every word, or by meaning", () => {
	const offer = rail([on(LOGO), on(MARK), on(VIDEO)], query("logo design"), [LOGO], {
		"svc-logo": 0.4,
		"svc-mark": 0.35,
		"svc-video": 0.1,
	});
	assertEquals(tiers(offer), [["svc-logo", "match"], ["svc-mark", "match"]]);
	assertEquals(offer.niche, "service:branding");
});

test("search — a listing holding only some of the words is not a match", () => {
	assertEquals(tiers(rail([on(LOGO)], query("logo animation"), [VIDEO], null)), []);
	assertEquals(
		tiers(rail([on(LOGO)], query("log"), [LOGO], null)),
		[["svc-logo", "match"]],
		"the start of a word counts, as it does in search",
	);
	assertEquals(
		tiers(rail([on(LOGO)], query("ogo"), [LOGO], null)),
		[],
		"a word found only inside another does not",
	);
});

test("search — related needs the results' own category, the floor, and to be nearly as close", () => {
	const near = svc("svc-near", "Stationery set");
	const other = svc("svc-other", "Stationery film", "video");
	const similar = { "svc-logo": 0.39, "svc-near": 0.32, "svc-other": 0.33 };
	assertEquals(tiers(rail([on(near), on(other)], query("logo"), [LOGO], similar)), [
		["svc-near", "related"],
	]);
	assertEquals(
		tiers(rail([on(near)], query("logo"), [LOGO], { "svc-logo": 0.6, "svc-near": 0.33 })),
		[],
		"0.33 is under four fifths of 0.60",
	);
	assertEquals(
		tiers(rail([on(near)], query("logo"), [LOGO], { "svc-logo": 0.33, "svc-near": 0.29 })),
		[],
		"0.29 is under the floor",
	);
});

test("search — nothing is promoted beside a search that found nothing, or nothing close", () => {
	const empty = rail([on(LOGO)], query("logo"), [], null);
	assertEquals([empty.suppressed, empty.candidates.length], [true, 0]);
	const far = rail([on(LOGO)], query("logo"), [LOGO], { "svc-logo": 0.22 });
	assertEquals([far.suppressed, far.candidates.length], [true, 0]);
});

test("search — without similarity only the words count and nothing is related", () => {
	assertEquals(tiers(rail([on(LOGO), on(MARK)], query("logo"), [LOGO], null)), [
		["svc-logo", "match"],
	]);
});

test("search — no promoted listing steps round a filter", () => {
	const filters = { cat: ["video"] };
	assertEquals(tiers(rail([on(LOGO), on(VIDEO)], query("", filters), [VIDEO], null)), [
		["svc-video", "match"],
	]);
	assertEquals(
		tiers(rail([on(LOGO)], query("logo", filters), [VIDEO], { "svc-logo": 0.9, "svc-video": 0.5 })),
		[],
		"however close it is",
	);
});

test("search — only the services and products rails have a slot", () => {
	const people = searchOffers({
		flights: [on(LOGO)],
		params: { ...query(""), category: "freelancers" },
		results: [],
		similarity: null,
		dials: DIALS,
	});
	assertEquals(people, []);
});

test("home — only the closest share of its kind to what the viewer has looked at", () => {
	const items = Array.from({ length: 20 }, (_, i) => svc(`svc-${i}`, `Service ${i}`));
	const context = new Map(items.map((it, i) => [it.id, 0.9 - i / 100]));
	const byId = new Map<string, ExploreItem>(items.map((it) => [it.id, it]));
	const [offer, ...rest] = homeOffers({
		flights: [items[1], items[2]].map((it) => on(it, { surface: "explore_home" })),
		items,
		byId,
		context,
		dials: DIALS,
	});
	assertEquals(tiers(offer), [["svc-1", "personal"]], "a tenth of twenty is the top two");
	assertEquals(rest, [], "no product rail without a product they looked at");
	assertEquals(
		homeOffers({ flights: [on(items[0])], items, byId, context: new Map(), dials: DIALS }),
		[],
		"no history, no slot",
	);
});
// #endregion

// #region Choosing
const VIEWER: PromotionViewer = {
	personal: true,
	capped: new Set(),
	muted: new Set(),
	owners: new Set(),
};

function offerOf(...candidates: Candidate[]): RailOffer {
	return { rail: "services", niche: "service:branding", suppressed: false, candidates };
}

function match(id: string, over: Partial<BoardFlight> = {}): Candidate {
	return { ...on(svc(id, id), over), tier: "match", similarity: null };
}

/** How often each listing takes the one slot in `n` draws, from a fixed sequence. */
function shares(offer: RailOffer, n = 20_000): Record<string, number> {
	let seed = 42;
	const random = () => {
		seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
		return (seed + 1) / 2_147_483_649;
	};
	const out: Record<string, number> = {};
	for (let i = 0; i < n; i++) {
		const id = fillSlots(offer, null, 1, random).picks[0].item.id;
		out[id] = (out[id] ?? 0) + 1 / n;
	}
	return out;
}

test("fill — capped, muted, held and the viewer's own listings never show", () => {
	const cases: Array<[string, Candidate, PromotionViewer]> = [
		["seen enough", match("a"), { ...VIEWER, capped: new Set(["a"]) }],
		["muted", match("a"), { ...VIEWER, muted: new Set(["entity-a"]) }],
		["their own", match("a"), { ...VIEWER, owners: new Set(["user:a"]) }],
		["had today's clicks", match("a", { held: true }), VIEWER],
	];
	for (const [why, candidate, viewer] of cases) {
		const filled = fillSlots(offerOf(candidate), viewer, 1);
		assertEquals([filled.picks.length, filled.outcomes], [0, ["held"]], why);
	}
	assertEquals(fillSlots(offerOf(match("a")), VIEWER, 1).outcomes, ["match"]);
	assertEquals(fillSlots(offerOf(), VIEWER, 1).outcomes, ["no_supply"]);
	assertEquals(fillSlots({ ...offerOf(), suppressed: true }, null, 1).outcomes, ["suppressed"]);
});

test("fill — the slot is shared in proportion to relevance, delivery record and need", () => {
	const even = shares(offerOf(match("a"), match("b")));
	assert(Math.abs(even.a - 0.5) < 0.03, `${even.a}`);

	const strong = match("a", { reliability: 1 });
	const behind = match("b", { reliability: 0.5, need: 2 });
	const related: Candidate = { ...match("c"), tier: "related" };
	const total = [strong, behind, related].reduce((sum, c) => sum + drawWeight(c), 0);
	const got = shares(offerOf(strong, behind, related));
	for (const c of [strong, behind, related]) {
		const want = drawWeight(c) / total;
		assert(Math.abs(got[c.item.id] - want) < 0.03, `${c.item.id}: ${got[c.item.id]} vs ${want}`);
	}
});

test("fill — a later turn takes only a slot nobody earlier wants", () => {
	const spare = match("spare", { turn: 2, reliability: 1, need: 4 });
	const wanted = shares(offerOf(spare, match("first", { need: 0.25 })), 500);
	assertEquals(Object.keys(wanted), ["first"]);
	assertEquals(fillSlots(offerOf(spare), null, 1).picks.length, 1);
});

test("fill — one seller never holds two slots of a rail", () => {
	const filled = fillSlots(
		offerOf(match("a", { owner: "team:x" }), match("b", { owner: "team:x" })),
		null,
		2,
	);
	assertEquals([filled.picks.length, filled.outcomes], [1, ["match", "held"]]);
});
// #endregion
