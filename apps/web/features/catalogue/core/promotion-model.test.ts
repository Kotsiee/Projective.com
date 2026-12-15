import { assertEquals } from "@std/assert";
import { type ListingPromotion, promotionStateOf } from "@projective/types/catalogue";
import {
	promotionEndLabel,
	promotionPlanName,
	promotionSourceNote,
	simulatePromotion,
} from "./promotion-model.ts";
import { test } from "@projective/testing";

const NOW = new Date("2026-11-18T12:00:00.000Z");

const REAL: ListingPromotion = {
	id: "prd-ygm4yd4t7h",
	entitled: false,
	subject: "user",
	published: false,
	allocation: null,
	flightDays: 7,
	earned: { perQuarter: 0, used: 0, renewsAt: "2027-01-01T00:00:00.000Z" },
	live: null,
	elsewhere: null,
};

test("promotion state — a running flight shows first, then why it cannot start, then the offer", () => {
	const live = {
		placementId: "00000000-0000-4000-8000-000000000001",
		surface: "explore_results" as const,
		startsAt: "2026-11-16T12:00:00.000Z",
		endsAt: "2026-11-23T12:00:00.000Z",
		allocation: "plan" as const,
	};
	assertEquals(
		promotionStateOf({ ...REAL, live }).kind,
		"live",
		"stoppable even after a plan lapses",
	);
	assertEquals(promotionStateOf(REAL).kind, "unpublished");
	assertEquals(promotionStateOf({ ...REAL, published: true }), {
		kind: "not_entitled",
		subject: "user",
	});
	assertEquals(
		promotionStateOf({
			...REAL,
			published: true,
			entitled: true,
			elsewhere: { slug: "svc-ruxa6p25af", title: "Workshop", endsAt: live.endsAt },
		}).kind,
		"elsewhere",
	);
	assertEquals(
		promotionStateOf({ ...REAL, published: true, entitled: true, allocation: "plan" }),
		{ kind: "available", flightDays: 7, allocation: "plan", earnedLeft: 0 },
	);
});

test("promotion state — Standing's earned slots: offered without a plan, then spent for the quarter", () => {
	const earned = { perQuarter: 2, used: 1, renewsAt: "2027-01-01T00:00:00.000Z" };
	const offered = promotionStateOf({ ...REAL, published: true, allocation: "earned", earned });
	assertEquals(offered, { kind: "available", flightDays: 7, allocation: "earned", earnedLeft: 1 });
	assertEquals(
		promotionStateOf({ ...REAL, published: true, earned: { ...earned, used: 2 } }).kind,
		"earned_used",
	);
	// A plan's flight on another listing still leaves the earned slot free.
	assertEquals(
		promotionStateOf({
			...REAL,
			published: true,
			entitled: true,
			allocation: "earned",
			earned,
			elsewhere: { slug: "svc-ruxa6p25af", title: "Workshop", endsAt: earned.renewsAt },
		}).kind,
		"available",
	);
});

test("simulation — auto is the server's answer, untouched", () => {
	assertEquals(simulatePromotion(REAL, "auto", NOW), REAL);
});

test("simulation — each forced state draws a published listing in that state", () => {
	assertEquals(promotionStateOf(simulatePromotion(REAL, "not_entitled", NOW)).kind, "not_entitled");
	assertEquals(promotionStateOf(simulatePromotion(REAL, "available", NOW)).kind, "available");
	assertEquals(promotionStateOf(simulatePromotion(REAL, "earned", NOW)), {
		kind: "available",
		flightDays: 7,
		allocation: "earned",
		earnedLeft: 2,
	});
	assertEquals(promotionStateOf(simulatePromotion(REAL, "earned_used", NOW)).kind, "earned_used");
	const live = simulatePromotion(REAL, "live", NOW);
	assertEquals(promotionStateOf(live).kind, "live");
	assertEquals(
		live.live?.endsAt,
		"2026-11-25T12:00:00.000Z",
		"a simulated flight runs the flight length",
	);
	const elsewhere = simulatePromotion(REAL, "elsewhere", NOW);
	assertEquals(promotionStateOf(elsewhere).kind, "elsewhere");
	assertEquals(elsewhere.elsewhere?.slug, "", "a simulated elsewhere links nowhere");
});

test("words — the end date and the plan a seller needs", () => {
	assertEquals(promotionEndLabel("2026-11-25T12:00:00.000Z"), "25 Nov");
	assertEquals(promotionEndLabel("not a date"), "");
	const offer = { kind: "available", flightDays: 7, earnedLeft: 0 } as const;
	assertEquals(
		promotionSourceNote({ ...offer, allocation: "plan" }),
		"Runs for 7 days, included with your plan.",
	);
	assertEquals(
		promotionSourceNote({ ...offer, allocation: "earned", earnedLeft: 1 }),
		"Runs for 7 days. It's the last one your Standing earned this quarter.",
	);
	assertEquals(promotionPlanName("team"), "Pro Team");
	assertEquals(promotionPlanName("user"), "Pro");
});
