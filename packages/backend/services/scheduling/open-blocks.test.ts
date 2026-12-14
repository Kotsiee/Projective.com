import { assertEquals } from "@std/assert";
import type { PublicCallOffer } from "@projective/types/scheduling";
import { openBlocks, shortestCallMinutes, type WeeklyBand } from "./open-blocks.ts";
import { test } from "@projective/testing";

// #region Fixtures
const TZ = "Europe/London";
const at = (iso: string) => Date.parse(iso);
/** Mon–Thu 09:00–17:30, Fri 09:00–13:00 (weekday 0 = Sunday), as a seeded schedule keeps them. */
const WEEK: WeeklyBand[] = [1, 2, 3, 4].map((weekday) => ({
	weekday,
	startMinute: 540,
	endMinute: 1050,
}))
	.concat([{ weekday: 5, startMinute: 540, endMinute: 780 }]);

const base = {
	rules: WEEK,
	busy: [],
	blackouts: [],
	timezone: TZ,
	minMinutes: 30,
};

const OFFER: PublicCallOffer = {
	acceptsCalls: true,
	courtesyEnabled: true,
	courtesyDurationMinutes: 20,
	paidEnabled: true,
	paidDurationMinutes: 45,
	feeAmountMinor: 5000,
	feeCurrency: "GBP",
	agendaRequired: false,
	platforms: [],
};
// #endregion

test("open-blocks: each working day's band, in the schedule's zone, and none at the weekend", () => {
	const blocks = openBlocks({
		...base,
		from: at("2026-12-14T00:00:00Z"),
		to: at("2026-12-21T00:00:00Z"),
		now: at("2026-12-13T12:00:00Z"),
	});
	assertEquals(blocks.length, 5);
	assertEquals(blocks[0], { start: at("2026-12-14T09:00:00Z"), end: at("2026-12-14T17:30:00Z") });
	assertEquals(blocks[4], { start: at("2026-12-18T09:00:00Z"), end: at("2026-12-18T13:00:00Z") });
});

test("open-blocks: a summer band keeps its wall-clock hours (BST)", () => {
	const blocks = openBlocks({
		...base,
		from: at("2027-06-14T00:00:00Z"),
		to: at("2027-06-15T00:00:00Z"),
		now: at("2027-06-01T00:00:00Z"),
	});
	assertEquals(blocks, [{ start: at("2027-06-14T08:00:00Z"), end: at("2027-06-14T16:30:00Z") }]);
});

test("open-blocks: busy time and time off are taken out, and a piece too short for a call is dropped", () => {
	const blocks = openBlocks({
		...base,
		busy: [
			{ start: at("2026-12-15T14:00:00Z"), end: at("2026-12-15T14:20:00Z") },
			{ start: at("2026-12-15T14:30:00Z"), end: at("2026-12-15T15:30:00Z") },
		],
		blackouts: [{ start: at("2026-12-16T00:00:00Z"), end: at("2026-12-17T00:00:00Z") }],
		from: at("2026-12-15T00:00:00Z"),
		to: at("2026-12-17T00:00:00Z"),
		now: at("2026-12-14T00:00:00Z"),
	});
	// 14:20–14:30 is ten minutes, shorter than the 30-minute call.
	assertEquals(blocks, [
		{ start: at("2026-12-15T09:00:00Z"), end: at("2026-12-15T14:00:00Z") },
		{ start: at("2026-12-15T15:30:00Z"), end: at("2026-12-15T17:30:00Z") },
	]);
});

test("open-blocks: nothing before now; today's band starts at the next quarter hour", () => {
	const blocks = openBlocks({
		...base,
		from: at("2026-12-01T00:00:00Z"),
		to: at("2026-12-16T00:00:00Z"),
		now: at("2026-12-15T11:07:00Z"),
	});
	assertEquals(blocks, [{ start: at("2026-12-15T11:15:00Z"), end: at("2026-12-15T17:30:00Z") }]);
});

test("open-blocks: no bands, no blocks", () => {
	assertEquals(
		openBlocks({ ...base, rules: [], from: 0, to: at("2027-01-01T00:00:00Z"), now: 0 }),
		[],
	);
});

test("open-blocks: the shortest offered call sizes a block; no calls, no blocks", () => {
	assertEquals(shortestCallMinutes(OFFER), 20);
	assertEquals(shortestCallMinutes({ ...OFFER, courtesyEnabled: false }), 45);
	assertEquals(shortestCallMinutes({ ...OFFER, acceptsCalls: false }), null);
	assertEquals(shortestCallMinutes({ ...OFFER, courtesyEnabled: false, paidEnabled: false }), null);
	assertEquals(shortestCallMinutes(null), null);
});
