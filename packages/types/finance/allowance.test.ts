import { assertEquals, assertStrictEquals } from "@std/assert";
import {
	allowanceBlockReason,
	allowanceNotice,
	allowanceNoticeText,
	allowanceRetryAt,
	ELIGIBILITY_BLOCK_REASONS,
	ELIGIBILITY_NOTICES,
	formatCountdown,
	formatCountdownShort,
	isEligibilityReason,
	limitsFromDetail,
	nextBufferRefillAt,
	type ProposalAllowanceRow,
	ProposalLimitDetailSchema,
	refusesApplication,
	resolveProposalAllowance,
	TEAM_NOT_ACTIVE_NOTICE,
} from "./allowance.ts";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";

/**
 * The proposal allowance's resolution rules, tested where they are defined. The cases are the ones a
 * mistake would cost real people: an over-cap meter refusing while enforcement is OFF, an eligibility rule NOT refusing because the switch is off, the weekly
 * quota losing to the buffer in the explanation, and a countdown that drifts or goes negative.
 */

const NOW = "2026-10-07T12:00:00.000Z";

function row(overrides: Partial<ProposalAllowanceRow> = {}): ProposalAllowanceRow {
	return {
		subject_type: "user",
		subject_id: "950d68d1-8777-4bbe-ae59-3343e3e7f858",
		period_end: "2026-10-12T00:00:00.000Z",
		granted_units: 15,
		consumed_units: 4,
		standing_bonus_units: 0,
		buffer_units: 2,
		buffer_cap: 2,
		buffer_refreshed_at: "2026-10-07T06:00:00.000Z",
		buffer_window_hours: 10,
		buffer_drip: 2,
		plan_code: "individual_free",
		plan_label: "Pro",
		plan_tier: "free",
		plan_audience: "individual",
		upgrade_plan_code: "individual_pro",
		upgrade_plan_label: "Pro",
		upgrade_weekly_units: 45,
		standing_level: 1,
		enforced: false,
		team_status: null,
		team_member_count: null,
		can_bind_seat: null,
		server_now: NOW,
		...overrides,
	};
}

test("a healthy allowance applies, with no reason and no refill while the buffer is full", () => {
	const status = resolveProposalAllowance(row());
	assertStrictEquals(status.canApply, true);
	assertStrictEquals(status.blockReason, undefined);
	assertStrictEquals(status.weeklyRemaining, 11);
	assertStrictEquals(status.nextBufferRefillAt, null);
	assertEquals(status.upgrade, {
		planCode: "individual_pro",
		planLabel: "Individual Pro",
		weeklyUnits: 45,
	});
});

test("the next refill is one window after the drip clock, only while below the cap", () => {
	assertStrictEquals(
		nextBufferRefillAt(1, 2, "2026-10-07T06:00:00.000Z", 10),
		"2026-10-07T16:00:00.000Z",
	);
	assertStrictEquals(nextBufferRefillAt(2, 2, "2026-10-07T06:00:00.000Z", 10), null);
	assertStrictEquals(nextBufferRefillAt(0, 0, "2026-10-07T06:00:00.000Z", 10), null);
});

test("an empty buffer is reported but does NOT refuse while enforcement is off", () => {
	const status = resolveProposalAllowance(row({ buffer_units: 0 }));
	assertStrictEquals(status.blockReason, "buffer_exhausted");
	assertStrictEquals(status.canApply, true);
});

test("an empty buffer refuses once enforcement is on", () => {
	const status = resolveProposalAllowance(row({ buffer_units: 0, enforced: true }));
	assertStrictEquals(status.canApply, false);
});

test("eligibility rules refuse regardless of the enforcement switch", () => {
	assertStrictEquals(refusesApplication("team_too_small", false), true);
	assertStrictEquals(refusesApplication("team_not_active", false), true);
	assertStrictEquals(refusesApplication("missing_permission", false), true);
	assertStrictEquals(refusesApplication("weekly_exhausted", false), false);
	const team = resolveProposalAllowance(
		row({ subject_type: "team", team_status: "active", team_member_count: 1, can_bind_seat: true }),
	);
	assertStrictEquals(team.blockReason, "team_too_small");
	assertStrictEquals(team.canApply, false);
});

test("a draft or archived team is refused as team_not_active, even unenforced", () => {
	for (const status of ["draft", "archived"] as const) {
		const team = resolveProposalAllowance(
			row({ subject_type: "team", team_status: status, team_member_count: 3, can_bind_seat: true }),
		);
		assertStrictEquals(team.blockReason, "team_not_active");
		assertStrictEquals(team.teamStatus, status);
		assertStrictEquals(team.canApply, false);
		assertStrictEquals(allowanceNotice(team)?.lead, TEAM_NOT_ACTIVE_NOTICE);
	}
});

test("each eligibility reason is told in the apply door's own sentence", () => {
	const doors = readFileSync(
		new URL("../../../supabase/migrations/00001130_functions_projects_stages.sql", import.meta.url),
		"utf8",
	);
	for (const reason of ["missing_permission", "team_too_small"] as const) {
		const sentence = ELIGIBILITY_NOTICES[reason];
		assertStrictEquals(doors.includes(`'${sentence}'`), true, `${reason} drifted from the door`);
	}
	for (const reason of ELIGIBILITY_BLOCK_REASONS) {
		assertStrictEquals(isEligibilityReason(reason), true);
		const team = resolveProposalAllowance(row({
			subject_type: "team",
			team_status: reason === "team_not_active" ? "draft" : "active",
			team_member_count: reason === "team_too_small" ? 1 : 2,
			can_bind_seat: reason !== "missing_permission",
		}));
		assertStrictEquals(team.blockReason, reason);
		assertStrictEquals(allowanceNotice(team)?.lead, ELIGIBILITY_NOTICES[reason]);
	}
	assertStrictEquals(isEligibilityReason("weekly_exhausted"), false);
	assertStrictEquals(isEligibilityReason(undefined), false);
});

test("the most fundamental reason wins in the database's order, then the week, then the buffer", () => {
	const base = { weeklyRemaining: 0, bufferUnits: 0, bufferCap: 2 };
	assertStrictEquals(
		allowanceBlockReason({ ...base, teamStatus: "draft", teamMemberCount: 1, canBindSeat: false }),
		"missing_permission",
	);
	assertStrictEquals(
		allowanceBlockReason({ ...base, teamStatus: "draft", teamMemberCount: 1, canBindSeat: true }),
		"team_not_active",
	);
	assertStrictEquals(
		allowanceBlockReason({ ...base, teamStatus: "active", teamMemberCount: 1, canBindSeat: true }),
		"team_too_small",
	);
	assertStrictEquals(
		allowanceBlockReason({ ...base, teamStatus: "active", teamMemberCount: 2, canBindSeat: true }),
		"weekly_exhausted",
	);
	assertStrictEquals(
		allowanceBlockReason({ ...base, teamStatus: null, teamMemberCount: null, canBindSeat: null }),
		"weekly_exhausted",
	);
});

test("the buffer notice carries a live countdown to the refill instant", () => {
	const status = resolveProposalAllowance(
		row({ buffer_units: 0, buffer_refreshed_at: "2026-10-07T06:12:30.000Z", enforced: true }),
	);
	const notice = allowanceNotice(status)!;
	assertStrictEquals(notice.blocking, true);
	assertStrictEquals(notice.countdownTo, "2026-10-07T16:12:30.000Z");
	assertStrictEquals(
		allowanceNoticeText(notice, Date.parse(NOW)),
		"Limit reached: 2 applications every 10 hours. The next cycle opens in 04h 12m 30s.",
	);
});

test("the weekly notice offers the catalogue's upgrade, and says so when it will not block", () => {
	const status = resolveProposalAllowance(row({ consumed_units: 15 }));
	const text = allowanceNoticeText(allowanceNotice(status)!, Date.parse(NOW));
	assertStrictEquals(
		text,
		"Weekly proposal allowance reached (15/15). Resets on Monday 00:00 UTC, or upgrade to Individual Pro for 45/week. The limit isn't enforced right now, so an application will still go through.",
	);
});

test("the cycle's limit stops an application long before the week's does", () => {
	const status = resolveProposalAllowance(
		row({ consumed_units: 2, buffer_units: 0, enforced: true }),
	);
	assertStrictEquals(status.blockReason, "buffer_exhausted");
	assertStrictEquals(status.weeklyRemaining, 13);
	assertStrictEquals(allowanceRetryAt(status), "2026-10-07T16:00:00.000Z");
});

test("when to try again: the next cycle, the week's reset, or the later of the two", () => {
	const spentWeek = { consumed_units: 15, enforced: true };
	assertStrictEquals(
		allowanceRetryAt(resolveProposalAllowance(row(spentWeek))),
		"2026-10-12T00:00:00.000Z",
		"a token is ready, so only the reset is waited for",
	);
	assertStrictEquals(
		allowanceRetryAt(resolveProposalAllowance(
			row({ ...spentWeek, buffer_units: 0, buffer_refreshed_at: "2026-10-11T20:00:00.000Z" }),
		)),
		"2026-10-12T06:00:00.000Z",
		"the cycle opens after Monday's reset",
	);
	assertStrictEquals(
		allowanceRetryAt(resolveProposalAllowance(row({ ...spentWeek, buffer_units: 0 }))),
		"2026-10-12T00:00:00.000Z",
		"the cycle opens before it",
	);
	const draft = row({ subject_type: "team", team_status: "draft", team_member_count: 2 });
	assertStrictEquals(
		allowanceRetryAt(resolveProposalAllowance(draft)),
		null,
		"a rule, not a limit",
	);
	assertStrictEquals(allowanceRetryAt(resolveProposalAllowance(row())), null, "nothing reached");
});

test("the database's refusal reads in the same words as the pre-flight's", () => {
	const detail = ProposalLimitDetailSchema.parse({
		block_reason: "buffer_exhausted",
		retry_at: "2026-10-07T16:12:30+00:00",
		weekly_granted: 15,
		weekly_consumed: 2,
		weekly_resets_at: "2026-10-12T00:00:00+00:00",
		buffer_units: 0,
		buffer_cap: 2,
		buffer_drip: 2,
		buffer_window_hours: 10,
		next_buffer_refill_at: "2026-10-07T16:12:30+00:00",
		server_now: NOW,
	});
	const limits = limitsFromDetail(detail);
	assertStrictEquals(allowanceRetryAt(limits), detail.retry_at);
	assertStrictEquals(
		allowanceNoticeText(allowanceNotice(limits)!, Date.parse(NOW)),
		"Limit reached: 2 applications every 10 hours. The next cycle opens in 04h 12m 30s.",
	);
	assertStrictEquals(
		ProposalLimitDetailSchema.safeParse({ ...detail, block_reason: "team_too_small" }).success,
		false,
	);
});

test("a paid plan is offered no upgrade", () => {
	const status = resolveProposalAllowance(
		row({
			plan_tier: "pro",
			upgrade_plan_code: null,
			upgrade_plan_label: null,
			upgrade_weekly_units: null,
		}),
	);
	assertStrictEquals(status.upgrade, null);
});

test("an upgrade the catalogue names by a code PlanCode does not know links to every plan", () => {
	const status = resolveProposalAllowance(row({ upgrade_plan_code: "individual_max" }));
	assertEquals(status.upgrade?.planCode, null);
	assertEquals(status.upgrade?.planLabel, "Individual Pro");
});

test("countdowns are zero-padded, never negative, and the short form rounds up", () => {
	assertStrictEquals(formatCountdown(((4 * 60 + 12) * 60 + 30) * 1000), "04h 12m 30s");
	assertStrictEquals(formatCountdown(-5000), "00h 00m 00s");
	assertStrictEquals(formatCountdownShort((2 * 60 + 45) * 60_000), "2h 45m");
	assertStrictEquals(formatCountdownShort(20_000), "1m");
});
