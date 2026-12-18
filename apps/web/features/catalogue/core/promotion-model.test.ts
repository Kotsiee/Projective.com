import { assertEquals, assertStringIncludes } from "@std/assert";
import {
	type ListingPromotion,
	type ListingPromotionFlight,
	promotionStateOf,
} from "@projective/types/catalogue";
import {
	canEverPromote,
	chosenOf,
	clicksToBuy,
	flightFigures,
	flightStatusNote,
	isStaleOffer,
	promotionEndLabel,
	promotionOfferNote,
	promotionPlanName,
	type PromotionSimulation,
	showsLastFlight,
	simulatePromotion,
} from "./promotion-model.ts";
import { test } from "@projective/testing";

const NOW = new Date("2026-11-18T12:00:00.000Z");

const REAL: ListingPromotion = {
	id: "prd-ygm4yd4t7h",
	entitled: false,
	subject: "user",
	published: false,
	surfaces: ["explore_results"],
	paid: null,
	saleShare: null,
	allocation: null,
	refusal: "not_entitled",
	availableAt: null,
	qualityOk: true,
	cooldownUntil: null,
	includedClicks: 10,
	maxDays: 28,
	earned: { perQuarter: 0, used: 0, renewsAt: "2027-01-01T00:00:00.000Z" },
	live: null,
	last: null,
	elsewhere: null,
};

const FLIGHT: ListingPromotionFlight = {
	placementId: "00000000-0000-4000-8000-000000000001",
	state: "live",
	pausedReason: null,
	surface: "explore_results",
	allocation: "plan",
	startsAt: "2026-11-16T12:00:00.000Z",
	endsAt: "2026-12-14T12:00:00.000Z",
	clicksQuota: 10,
	clicksDelivered: 4.5,
	views: 1234,
	clicks: 9,
	orders: 0,
	pricePerClickMinor: null,
	budgetMinor: null,
	spendMinor: 0,
	currency: "GBP",
};

test("simulation — auto is the server's answer, untouched", () => {
	assertEquals(simulatePromotion(REAL, "auto", NOW), REAL);
});

test("simulation — each forced state draws a published listing in that state", () => {
	const kinds: Array<[PromotionSimulation, string]> = [
		["not_entitled", "not_entitled"],
		["available", "available"],
		["funded", "available"],
		["earned", "available"],
		["earned_used", "earned_used"],
		["plan_wait", "plan_wait"],
		["quality", "quality"],
		["cooldown", "cooldown"],
		["queued", "running"],
		["live", "running"],
		["paused", "running"],
		["elsewhere", "elsewhere"],
	];
	// Whatever the listing is really in, the forced state wins.
	const busy = { ...REAL, published: true, qualityOk: false, live: FLIGHT, last: FLIGHT };
	for (const [sim, kind] of kinds) {
		assertEquals(promotionStateOf(simulatePromotion(REAL, sim, NOW)).kind, kind, sim);
		assertEquals(promotionStateOf(simulatePromotion(busy, sim, NOW)).kind, kind, sim);
	}
	assertEquals(simulatePromotion(REAL, "live", NOW).live?.endsAt, "2026-12-16T12:00:00.000Z");
	assertEquals(simulatePromotion(REAL, "queued", NOW).live?.state, "queued");
	assertEquals(simulatePromotion(REAL, "elsewhere", NOW).elsewhere?.slug, "", "links nowhere");
	const funded = promotionStateOf(simulatePromotion(REAL, "funded", NOW));
	assertEquals(funded.kind === "available" && funded.funding, ["included", "paid", "sale_share"]);
});

test("choices — the seller's while it is offered, and clicks inside what one flight may buy", () => {
	assertEquals(chosenOf(["included", "paid"], null), "included");
	assertEquals(chosenOf(["included", "paid"], "paid"), "paid");
	assertEquals(chosenOf(["included"], "paid"), "included", "no longer offered");
	const offer = { priceMinor: 30, currency: "GBP", minClicks: 20, maxClicks: 500 };
	assertEquals(
		[null, 5, 70.4, 9_999].map((n) => clicksToBuy(offer, n)),
		[20, 20, 70, 500],
	);
});

test("words — what the next promotion gives and costs", () => {
	const plan = { ...REAL, allocation: "plan" as const };
	assertEquals(
		promotionOfferNote(plan, "included", 0),
		"Runs until 10 people click it, for up to 28 days. Included with your plan.",
	);
	const earned = { ...REAL, allocation: "earned" as const };
	assertStringIncludes(
		promotionOfferNote(
			{ ...earned, earned: { ...REAL.earned, perQuarter: 3, used: 1 } },
			"included",
			0,
		),
		"Your Standing earned 2 more this quarter, this one included.",
	);
	assertStringIncludes(
		promotionOfferNote(
			{ ...earned, earned: { ...REAL.earned, perQuarter: 1, used: 0 } },
			"included",
			0,
		),
		"It's the last one your Standing earned this quarter.",
	);
	const funded = simulatePromotion(REAL, "funded", NOW);
	const paid = promotionOfferNote(funded, "paid", 50);
	assertStringIncludes(paid, "£0.30 a click this week. £15.00 is set aside");
	const share = promotionOfferNote(funded, "sale_share", 0);
	assertStringIncludes(share, "within 30 days");
	assertStringIncludes(share, "20% instead of 8%");
});

test("words — where a promotion stands, and what it has delivered", () => {
	const where = "Search results";
	assertEquals(
		flightStatusNote(FLIGHT, where),
		"Promoted in search results until 14 Dec, or sooner once its clicks are delivered.",
	);
	assertEquals(
		flightStatusNote({ ...FLIGHT, allocation: "sale_share", clicksQuota: null }, where),
		"Promoted in search results until 14 Dec.",
	);
	assertStringIncludes(
		flightStatusNote({ ...FLIGHT, state: "queued" }, where),
		"Waiting for room.",
	);
	const paused = { ...FLIGHT, state: "paused" as const };
	assertStringIncludes(
		flightStatusNote({ ...paused, pausedReason: "click_rate" }, where),
		"unusual number of clicks",
	);
	assertStringIncludes(flightStatusNote({ ...paused, pausedReason: "budget" }, where), "set aside");

	assertEquals(flightFigures(FLIGHT), ["4.5 of 10 clicks", "1,234 views"]);
	assertEquals(
		flightFigures({
			...FLIGHT,
			allocation: "sale_share",
			clicksQuota: null,
			clicksDelivered: 1,
			views: 1,
		}),
		["1 click", "1 view", "0 sales"],
	);
	assertEquals(
		flightFigures({ ...FLIGHT, allocation: "paid", orders: 1, spendMinor: 135 }).slice(2),
		["1 sale", "£1.35 spent"],
	);
});

test("words — a date, and the plan a seller needs", () => {
	assertEquals(promotionEndLabel("2026-11-25T12:00:00.000Z"), "25 Nov");
	assertEquals(promotionEndLabel("not a date"), "");
	assertEquals(promotionPlanName("team"), "Pro Team");
	assertEquals(promotionPlanName("user"), "Pro");
});

test("canEverPromote — no plan, Standing, offer or open flight means no section (#777)", () => {
	// The fixture is a seller on no plan, below Trusted, with nothing for sale: hidden, draft or not.
	assertEquals(canEverPromote(REAL), false);
	assertEquals(canEverPromote({ ...REAL, published: true }), false);
	assertEquals(canEverPromote({ ...REAL, entitled: true }), true);
	assertEquals(canEverPromote({ ...REAL, earned: { ...REAL.earned, perQuarter: 1 } }), true);
	assertEquals(
		canEverPromote({
			...REAL,
			paid: { priceMinor: 30, currency: "GBP", minClicks: 20, maxClicks: 500 },
		}),
		true,
	);
	assertEquals(
		canEverPromote({ ...REAL, saleShare: { commissionBp: 2000, withinDays: 30 } }),
		true,
	);
	// A flight already open stays stoppable after a plan lapses.
	assertEquals(canEverPromote({ ...REAL, live: FLIGHT }), true);
	// The Dev Context Switcher's states agree: only its not_entitled hides the section.
	const sims: PromotionSimulation[] = [
		"not_entitled",
		"available",
		"earned",
		"quality",
		"plan_wait",
	];
	assertEquals(
		sims.map((sim) => canEverPromote(simulatePromotion(REAL, sim, NOW))),
		[false, true, true, true, true],
	);
});

test("the last promotion — shown once it ran, and never under an open one", () => {
	const shows = (p: ListingPromotion) => showsLastFlight(p, promotionStateOf(p));
	const last = { ...FLIGHT, state: "delivered" as const };
	assertEquals(shows({ ...REAL, published: true, last }), true);
	assertEquals(shows({ ...REAL, published: true }), false);
	assertEquals(shows({ ...REAL, published: true, last: { ...last, views: 0 } }), false);
	assertEquals(shows({ ...REAL, published: true, last, live: FLIGHT }), false);
});

test("a refusal that means the offer moved on is read again; any other is only stated", () => {
	for (const reason of ["price_changed", "promotion_live", "plan_wait", "funding_off"]) {
		assertEquals(isStaleOffer(reason), true, reason);
	}
	for (const reason of ["funds", "quality", "entitlement", undefined, null, 3]) {
		assertEquals(isStaleOffer(reason), false, String(reason));
	}
});
