import { assertEquals, assertStrictEquals } from "@std/assert";
import {
	type ProposalAllowanceRow,
	resolveProposalAllowance,
	TEAM_NOT_ACTIVE_NOTICE,
} from "@projective/types/finance";
import { allowanceRefusal, proposalLimitRefusal, teamNotActiveRefusal } from "./apply-gate.ts";
import { test } from "@projective/testing";

const NOW = "2026-10-16T12:00:00.000Z";
const TEAM = "a4c25501-0fdd-4abe-a575-ff478daad4fc";

function teamRow(overrides: Partial<ProposalAllowanceRow> = {}): ProposalAllowanceRow {
	return {
		subject_type: "team",
		subject_id: TEAM,
		period_end: "2026-10-19T00:00:00.000Z",
		granted_units: 15,
		consumed_units: 4,
		standing_bonus_units: 0,
		buffer_units: 2,
		buffer_cap: 2,
		buffer_refreshed_at: "2026-10-16T06:00:00.000Z",
		buffer_window_hours: 10,
		buffer_drip: 2,
		plan_code: "team_free",
		plan_label: "Free",
		plan_tier: "free",
		plan_audience: "team",
		upgrade_plan_code: "team_pro",
		upgrade_plan_label: "Pro Team",
		upgrade_weekly_units: 45,
		standing_level: 1,
		enforced: false,
		team_status: "active",
		team_member_count: 2,
		can_bind_seat: true,
		server_now: NOW,
		...overrides,
	};
}

function refusalFor(overrides: Partial<ProposalAllowanceRow>) {
	return allowanceRefusal<unknown>(resolveProposalAllowance(teamRow(overrides)));
}

// #region Pre-flight ordering
test("an eligible, published two-member team passes the pre-flight", () => {
	assertStrictEquals(refusalFor({}), null);
});

test("the pre-flight names the database's first refusal: permission, status, then size", () => {
	const cases: Array<[Partial<ProposalAllowanceRow>, string]> = [
		[{ can_bind_seat: false, team_status: "draft", team_member_count: 1 }, "missing_permission"],
		[{ team_status: "draft", team_member_count: 1 }, "team_not_active"],
		[{ team_status: "archived" }, "team_not_active"],
		[{ team_member_count: 1 }, "team_too_small"],
	];
	for (const [overrides, reason] of cases) {
		const refusal = refusalFor(overrides);
		assertStrictEquals(refusal?.status, 422, reason);
		assertEquals(refusal?.errors, { allowance: reason });
		assertStrictEquals(refusal?.details?.blockReason, reason);
	}
});

test("eligibility refuses while the allowance is meter-only; a spent meter does not", () => {
	assertStrictEquals(refusalFor({ enforced: false, team_status: "draft" })?.status, 422);
	assertStrictEquals(refusalFor({ enforced: false, buffer_units: 0 }), null);
	assertStrictEquals(refusalFor({ enforced: true, buffer_units: 0 })?.status, 422);
});

test("the team_not_active 422 carries the notice sentence and the meter figures", () => {
	const refusal = refusalFor({ team_status: "draft" });
	assertStrictEquals(refusal?.ok, false);
	assertStrictEquals(refusal?.message, TEAM_NOT_ACTIVE_NOTICE);
	assertEquals(refusal?.details, {
		blockReason: "team_not_active",
		retryAt: null,
		weeklyRemaining: 11,
		weeklyGranted: 15,
		weeklyResetsAt: "2026-10-19T00:00:00.000Z",
		bufferUnits: 2,
		bufferCap: 2,
		bufferDrip: 2,
		bufferWindowHours: 10,
		nextBufferRefillAt: null,
	});
});
// #endregion

// #region Limits (Decision #772)
test("the cycle's limit refuses with when the next one opens, though the week has room", () => {
	const refusal = refusalFor({ enforced: true, consumed_units: 2, buffer_units: 0 });
	assertStrictEquals(refusal?.status, 422);
	assertEquals(refusal?.errors, { allowance: "buffer_exhausted" });
	assertStrictEquals(
		refusal?.message,
		"Limit reached: 2 applications every 10 hours. The next cycle opens in 04h 00m 00s.",
	);
	assertEquals(refusal?.details, {
		blockReason: "buffer_exhausted",
		retryAt: "2026-10-16T16:00:00.000Z",
		weeklyRemaining: 13,
		weeklyGranted: 15,
		weeklyResetsAt: "2026-10-19T00:00:00.000Z",
		bufferUnits: 0,
		bufferCap: 2,
		bufferDrip: 2,
		bufferWindowHours: 10,
		nextBufferRefillAt: "2026-10-16T16:00:00.000Z",
	});
});

test("the week's limit refuses with its reset, whatever the cycle still holds", () => {
	const refusal = refusalFor({ enforced: true, consumed_units: 15 });
	assertEquals(refusal?.errors, { allowance: "weekly_exhausted" });
	assertStrictEquals(refusal?.details?.retryAt, "2026-10-19T00:00:00.000Z");
	assertStrictEquals(refusal?.details?.weeklyRemaining, 0);
});
// #endregion

// #region Database backstop
/** What `finance.fn_refuse_proposal` raises, as PostgREST hands it over. */
const LIMIT_ERROR = {
	code: "23514",
	message: "buffer_exhausted: Only 2 proposals can be sent every 10 hours.",
	details: JSON.stringify({
		block_reason: "buffer_exhausted",
		retry_at: "2026-10-16T16:00:00+00:00",
		weekly_granted: 15,
		weekly_consumed: 2,
		weekly_resets_at: "2026-10-19T00:00:00+00:00",
		buffer_units: 0,
		buffer_cap: 2,
		buffer_drip: 2,
		buffer_window_hours: 10,
		next_buffer_refill_at: "2026-10-16T16:00:00+00:00",
		server_now: "2026-10-16T12:00:00+00:00",
	}),
};

test("a limit the trigger refuses answers as the pre-flight would have", () => {
	const early = refusalFor({ enforced: true, consumed_units: 2, buffer_units: 0 });
	const late = proposalLimitRefusal(LIMIT_ERROR);
	assertStrictEquals(late?.status, early?.status);
	assertStrictEquals(late?.message, early?.message);
	assertEquals(late?.errors, early?.errors);
	assertEquals(Object.keys(late?.details ?? {}), Object.keys(early?.details ?? {}));
	assertStrictEquals(late?.details?.retryAt, "2026-10-16T16:00:00+00:00");
});

test("a check violation that is not a limit, or has no figures, is left to the handshake mapping", () => {
	for (
		const error of [
			{ ...LIMIT_ERROR, code: "42501" },
			{ ...LIMIT_ERROR, message: "Teams must have at least 2 members." },
			{ ...LIMIT_ERROR, details: null },
			{ ...LIMIT_ERROR, details: "{}" },
		]
	) assertStrictEquals(proposalLimitRefusal(error), null);
});

test("the door's team_not_active refusal maps onto the pre-flight's envelope", () => {
	const refusal = teamNotActiveRefusal({
		code: "23514",
		message: "team_not_active: only a published team can apply — publish it in Settings",
	});
	assertEquals(refusal, {
		status: 422,
		message: TEAM_NOT_ACTIVE_NOTICE,
		errors: { allowance: "team_not_active" },
		details: { blockReason: "team_not_active" },
	});
});

test("other check violations are left to the handshake mapping", () => {
	assertStrictEquals(
		teamNotActiveRefusal({
			code: "23514",
			message: "Teams must have at least 2 members before applying to client projects.",
		}),
		null,
	);
	assertStrictEquals(teamNotActiveRefusal({ code: "42501", message: "team_not_active: x" }), null);
});
// #endregion
