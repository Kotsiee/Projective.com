import { assert, assertEquals } from "@std/assert";
import {
	type ListingPromotion,
	PromoteListingInputSchema,
	promotionNicheOf,
	promotionStateOf,
} from "./promotion.ts";
import { test } from "@projective/testing";

const BASE: ListingPromotion = {
	id: "svc-logo",
	entitled: true,
	subject: "user",
	published: true,
	surfaces: ["explore_results"],
	paid: null,
	saleShare: null,
	allocation: null,
	refusal: null,
	availableAt: null,
	qualityOk: true,
	cooldownUntil: null,
	includedClicks: 10,
	maxDays: 28,
	earned: { perQuarter: 2, used: 1, renewsAt: "2027-01-01T00:00:00.000Z" },
	live: null,
	last: null,
	elsewhere: null,
};

const FLIGHT: NonNullable<ListingPromotion["live"]> = {
	placementId: "00000000-0000-4000-8000-000000000770",
	state: "paused",
	pausedReason: "click_rate",
	surface: "explore_results",
	allocation: "plan",
	startsAt: "2026-12-01T00:00:00.000Z",
	endsAt: "2026-12-29T00:00:00.000Z",
	clicksQuota: 10,
	clicksDelivered: 2,
	views: 40,
	clicks: 3,
	orders: 0,
	pricePerClickMinor: null,
	budgetMinor: null,
	spendMinor: 0,
	currency: "GBP",
};

const kind = (over: Partial<ListingPromotion>) => promotionStateOf({ ...BASE, ...over }).kind;

test("promotion state — an open flight first, then what bars any, then the offer, then why none is free", () => {
	const barred = { published: false, qualityOk: false, cooldownUntil: FLIGHT.endsAt };
	assertEquals(kind({ ...barred, live: FLIGHT }), "running", "always stoppable");
	assertEquals(kind(barred), "unpublished");
	assertEquals(kind({ ...barred, published: true }), "quality");
	assertEquals(kind({ allocation: "plan", cooldownUntil: FLIGHT.endsAt }), "cooldown");
	assertEquals(promotionStateOf({ ...BASE, allocation: "earned" }), {
		kind: "available",
		funding: ["included"],
		earnedLeft: 1,
	});

	const wait = { refusal: "plan_wait" as const, availableAt: "2026-12-20T00:00:00.000Z" };
	const elsewhere = { slug: "svc-other", title: "Other", endsAt: FLIGHT.endsAt };
	assertEquals(kind(wait), "plan_wait");
	assertEquals(kind({ refusal: "promotion_live", elsewhere }), "elsewhere");
	assertEquals(kind({ refusal: "earned_used" }), "earned_used");
	assertEquals(kind({ entitled: false, refusal: "not_entitled" }), "not_entitled");
});

test("promotion state — every way to pay that is open is offered, whatever the plan says", () => {
	const paid = { priceMinor: 30, currency: "GBP", minClicks: 20, maxClicks: 500 };
	const saleShare = { commissionBp: 2000, withinDays: 30 };
	const funding = (over: Partial<ListingPromotion>) => {
		const state = promotionStateOf({ ...BASE, ...over });
		return state.kind === "available" ? state.funding : state.kind;
	};
	assertEquals(funding({ allocation: "plan", paid, saleShare }), [
		"included",
		"paid",
		"sale_share",
	]);
	assertEquals(funding({ entitled: false, refusal: "not_entitled", paid }), ["paid"]);
	assertEquals(funding({ refusal: "earned_used", saleShare }), ["sale_share"]);
});

test("niche — the kind and the category, as the database writes it", () => {
	assertEquals(promotionNicheOf("service", "  Branding "), "service:branding");
	assertEquals(promotionNicheOf("product", null), "product:other");
	assertEquals(promotionNicheOf("product", "   "), "product:other");
	assertEquals(promotionNicheOf("service", "x".repeat(300)).length, "service:".length + 120);
});

test("promote — included unless the seller chose otherwise, and clicks need a number and a price", () => {
	const ask = (over: Record<string, unknown>) =>
		PromoteListingInputSchema.safeParse({ id: "svc-logo", surface: "explore_results", ...over });
	const plain = ask({});
	assert(plain.success);
	assertEquals(plain.data.funding, "included");
	assertEquals(ask({ funding: "paid" }).success, false);
	assertEquals(ask({ funding: "paid", clicks: 50 }).success, false);
	assertEquals(ask({ funding: "paid", clicks: 50, priceMinor: 30 }).success, true);
	assertEquals(ask({ funding: "sale_share" }).success, true);
	assertEquals(ask({ surface: "view_rail" }).success, false);
});
