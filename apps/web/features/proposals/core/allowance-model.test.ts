/// <reference lib="dom" />
import { assertStrictEquals } from "@std/assert";
import type { ProposalAllowanceStatus } from "@projective/types/finance";
import {
	type AllowanceSnapshot,
	bufferLine,
	bufferShare,
	disclosureLine,
	meterLine,
	meterTooltip,
	msUntil,
	refillLine,
	resetLine,
	showsPacing,
	showsUpgrade,
	simulateAllowance,
	weeklyLine,
	weeklyShare,
} from "./allowance-model.ts";
import { test } from "@projective/testing";

/**
 * The allowance's presentation rules. What matters is that every surface reads one status the same way:
 * the meter's fractions, a countdown measured on the SERVER's clock (a laptop five minutes fast must not
 * show the token five minutes early), the upgrade link's threshold, and the Dev Context Switcher's
 * simulated positions keeping the viewer's own plan while moving only the metered facts.
 */

const SERVER_NOW = Date.parse("2026-10-07T12:00:00.000Z");

const STATUS: ProposalAllowanceStatus = {
	subjectType: "user",
	subjectId: "950d68d1-8777-4bbe-ae59-3343e3e7f858",
	weeklyGranted: 35,
	weeklyConsumed: 16,
	weeklyRemaining: 19,
	weeklyResetsAt: "2026-10-12T00:00:00.000Z",
	bufferUnits: 1,
	bufferCap: 2,
	bufferDrip: 2,
	bufferWindowHours: 10,
	nextBufferRefillAt: "2026-10-07T14:45:00.000Z",
	canApply: true,
	enforced: true,
	planCode: "individual_free",
	planLabel: "Free",
	planTier: "free",
	upgrade: { planCode: "individual_pro", planLabel: "Individual Pro", weeklyUnits: 45 },
	standingLevel: 3,
	standingBonus: 20,
	teamStatus: null,
	teamMemberCount: null,
	canBindSeat: null,
	serverNow: new Date(SERVER_NOW).toISOString(),
};

test("the meter reads weekly left of granted, then buffer of cap", () => {
	assertStrictEquals(meterLine(STATUS), "Proposals: 19/35 weekly · 1/2 ready");
	assertStrictEquals(disclosureLine(STATUS), "1 proposal token · 1 ready");
});

test("the tooltip names the cycle and the earned bonus — and no bonus at rung 1", () => {
	assertStrictEquals(
		meterTooltip(STATUS),
		"2 more proposals open every 10 hours. Earned Standing L3 grants +20 weekly proposals.",
	);
	assertStrictEquals(
		meterTooltip({ ...STATUS, standingLevel: 1, standingBonus: 0 }),
		"2 more proposals open every 10 hours. Earned Standing adds weekly proposals as you climb.",
	);
});

test("a countdown is measured on the server's clock, whatever the client's says", () => {
	// The client's clock is five minutes FAST: at its 12:05 it is 12:00 on the server.
	const fast: AllowanceSnapshot = { status: STATUS, receivedAt: SERVER_NOW + 5 * 60_000 };
	assertStrictEquals(
		msUntil(STATUS.nextBufferRefillAt!, fast, fast.receivedAt),
		(2 * 60 + 45) * 60_000,
	);
	assertStrictEquals(refillLine(fast, fast.receivedAt), "Next token in 2h 45m");
});

test("a full buffer has no refill line, and a passed instant says it is arriving", () => {
	const snap: AllowanceSnapshot = { status: STATUS, receivedAt: SERVER_NOW };
	assertStrictEquals(
		refillLine({ ...snap, status: { ...STATUS, nextBufferRefillAt: null } }, SERVER_NOW),
		null,
	);
	assertStrictEquals(refillLine(snap, SERVER_NOW + 3 * 3_600_000), "Next token arriving now");
});

test("the upgrade link shows at ≤ 5 weekly or an empty buffer, and never on a paid plan", () => {
	assertStrictEquals(showsUpgrade(STATUS), false);
	assertStrictEquals(showsUpgrade({ ...STATUS, weeklyRemaining: 5 }), true);
	assertStrictEquals(showsUpgrade({ ...STATUS, bufferUnits: 0 }), true);
	assertStrictEquals(showsUpgrade({ ...STATUS, bufferUnits: 0, upgrade: null }), false);
});

test("simulated positions keep the viewer's plan and move only the metered facts", () => {
	assertStrictEquals(simulateAllowance("auto", STATUS, SERVER_NOW), STATUS);

	const paced = simulateAllowance("paced", STATUS, SERVER_NOW)!;
	assertStrictEquals(paced.planCode, STATUS.planCode);
	assertStrictEquals(paced.bufferUnits, 0);
	assertStrictEquals(paced.canApply, false);
	assertStrictEquals(paced.blockReason, "buffer_exhausted");
	assertStrictEquals(paced.nextBufferRefillAt, "2026-10-07T16:12:30.000Z");

	const soft = simulateAllowance("paced_soft", STATUS, SERVER_NOW)!;
	assertStrictEquals(soft.canApply, true);
	assertStrictEquals(soft.enforced, false);

	const week = simulateAllowance("weekly", STATUS, SERVER_NOW)!;
	assertStrictEquals(week.weeklyRemaining, 0);
	assertStrictEquals(week.blockReason, "weekly_exhausted");

	const team = simulateAllowance("team_small", null, SERVER_NOW)!;
	assertStrictEquals(team.teamMemberCount, 1);
	assertStrictEquals(team.canApply, false);

	const draft = simulateAllowance("team_draft", null, SERVER_NOW)!;
	assertStrictEquals(draft.teamStatus, "draft");
	assertStrictEquals(draft.blockReason, "team_not_active");
	assertStrictEquals(draft.canApply, false);
});

test("the simulated newcomer holds the Free plan's figures, and every position stays inside them", () => {
	for (const position of ["healthy", "low", "paced", "paced_soft", "weekly"] as const) {
		const status = simulateAllowance(position, null, SERVER_NOW)!;
		assertStrictEquals(status.weeklyGranted, 15);
		assertStrictEquals(status.bufferDrip, 2);
		assertStrictEquals(status.weeklyConsumed + status.weeklyRemaining, 15, position);
		assertStrictEquals(status.bufferUnits >= 0 && status.bufferUnits <= status.bufferCap, true);
		// A full buffer has nothing to wait for; anything less says when the next cycle opens.
		assertStrictEquals(
			status.nextBufferRefillAt === null,
			status.bufferUnits === status.bufferCap,
			position,
		);
	}
});

test("the compact meter reads the week as a share, a figure and its reset", () => {
	assertStrictEquals(weeklyShare(STATUS), 54);
	assertStrictEquals(weeklyLine(STATUS), "19 of 35 left");
	assertStrictEquals(weeklyLine({ ...STATUS, weeklyRemaining: 0 }), "Weekly allowance used");
	assertStrictEquals(weeklyShare({ ...STATUS, weeklyGranted: 0 }), 0);
	assertStrictEquals(resetLine(STATUS, "UTC").startsWith("Resets "), true);
	assertStrictEquals(resetLine({ ...STATUS, weeklyResetsAt: "not a date" }), "");
});

test("the pacing bar shows only while tokens, not the week, block a spend", () => {
	assertStrictEquals(showsPacing(STATUS), false);
	assertStrictEquals(showsPacing({ ...STATUS, bufferUnits: 0 }), true);
	assertStrictEquals(showsPacing({ ...STATUS, bufferUnits: 0, weeklyRemaining: 0 }), false);
	assertStrictEquals(showsPacing({ ...STATUS, bufferUnits: 2, weeklyRemaining: 0 }), false);
	assertStrictEquals(bufferShare({ ...STATUS, bufferUnits: 1 }), 50);
	assertStrictEquals(bufferLine({ ...STATUS, bufferUnits: 0 }), "0 of 2 ready");
});
