import { assertEquals } from "@std/assert";
import type { ReadActor } from "../read-actor.ts";
import { type DbAnswer, ReviewBackendService, type ReviewDeps } from "./ReportsBackendService.ts";
import { test } from "@projective/testing";

/*
 * The reviewer desk's service (T&S R3, Decision #632). Who may review, the order, the penalty and the
 * notices are the database's (supabase/probes/report_desk.sql). These tests prove the service's half:
 * it calls the doors under the operator's own token, a dismissal never sends a size, the answers are
 * parsed, and each refusal maps to the status the desk expects.
 */

const OPERATOR: ReadActor = {
	userId: "11111111-1111-4111-8111-111111111111",
	contextId: "11111111-1111-4111-8111-111111111111",
	contextType: "personal",
	accessToken: "operator-jwt",
};
const REPORT = "44444444-4444-4444-8444-444444444444";

function fake(answer: DbAnswer<unknown>) {
	const calls: unknown[][] = [];
	const deps: ReviewDeps = {
		rpc(...args) {
			calls.push(args);
			return Promise.resolve(answer);
		},
	};
	return { deps, calls };
}

const QUEUE = {
	status: "pending",
	counts: { pending: 1, actioned: 0, dismissed: 0, childSafety: 0 },
	items: [{
		id: REPORT,
		source: "user",
		detector: null,
		reason: "harassment",
		subjectType: "dm_message",
		subjectId: "33333333-3333-4333-8333-333333333333",
		status: "pending",
		createdAt: "2026-11-30T10:00:00+00:00",
		resolvedAt: null,
		resolutionNotes: null,
		snapshot: { subjectType: "dm_message" },
		notice: null,
		author: {
			userId: "22222222-2222-4222-8222-222222222222",
			handle: "maya",
			displayName: "Maya Patel",
		},
		reporter: null,
		refusals: [],
		penalties: [],
		standingPenalty: "0.00",
	}],
	defaults: Object.fromEntries(
		[
			"contact_leakage",
			"evasion_fragmentation",
			"harassment",
			"hate",
			"sexual_content",
			"child_safety",
			"violence",
			"illegal_content",
			"spam_or_scam",
			"impersonation",
			"intellectual_property",
			"other",
		].map((r) => [r, { severity: 10, days: 180 }]),
	),
	max: { severity: 50, days: 730 },
};

test("queue: the operator's token, the query's three filters, the answer parsed", async () => {
	const { deps, calls } = fake({ data: QUEUE, error: null });
	const res = await ReviewBackendService.queue(
		OPERATOR,
		{ status: "pending", source: "user" },
		deps,
	);
	assertEquals(res.ok, true);
	assertEquals(res.data?.items[0].standingPenalty, 0);
	assertEquals(calls[0], ["operator-jwt", "list_reports_for_review", {
		p_status: "pending",
		p_source: "user",
		p_detector: null,
	}]);
});

test("queue: a non-operator's refusal is 403; no session is 401 without a call", async () => {
	const refused = fake({
		data: null,
		error: { code: "42501", message: "reports: only a platform operator" },
	});
	assertEquals(
		(await ReviewBackendService.queue(OPERATOR, { status: "pending" }, refused.deps)).status,
		403,
	);
	const none = fake({ data: QUEUE, error: null });
	const guest = { ...OPERATOR, userId: "", accessToken: undefined };
	assertEquals(
		(await ReviewBackendService.queue(guest, { status: "pending" }, none.deps)).status,
		401,
	);
	assertEquals(none.calls.length, 0);
});

test("resolve: actioned sends its size; a dismissal never does", async () => {
	const a = fake({ data: { id: REPORT, status: "actioned", penaltyId: REPORT }, error: null });
	await ReviewBackendService.resolve(OPERATOR, REPORT, {
		outcome: "actioned",
		notes: "Upheld.",
		severity: 20,
		days: 90,
	}, a.deps);
	assertEquals(a.calls[0][2], {
		p_report: REPORT,
		p_outcome: "actioned",
		p_notes: "Upheld.",
		p_severity: 20,
		p_days: 90,
	});

	const d = fake({ data: { id: REPORT, status: "dismissed", penaltyId: null }, error: null });
	const res = await ReviewBackendService.resolve(OPERATOR, REPORT, {
		outcome: "dismissed",
		notes: "No violation.",
		severity: 20,
	}, d.deps);
	assertEquals(d.calls[0][2], {
		p_report: REPORT,
		p_outcome: "dismissed",
		p_notes: "No violation.",
		p_severity: null,
		p_days: null,
	});
	assertEquals(res.ok, true);
});

test("resolve: the door's refusals map to the desk's statuses, a field sentence names its field", async () => {
	const cases: [string, string, number][] = [
		["55000", "reports: this report was already actioned", 409],
		["P0002", "reports: no such report", 404],
		["22023", "severity: must be above 0 and at most 50", 422],
		["XX000", "boom", 503],
	];
	for (const [code, message, status] of cases) {
		const { deps } = fake({ data: null, error: { code, message } });
		const res = await ReviewBackendService.resolve(OPERATOR, REPORT, {
			outcome: "actioned",
			notes: "x",
		}, deps);
		assertEquals(res.status, status, code);
		if (code === "22023") assertEquals(res.errors, { severity: "must be above 0 and at most 50" });
	}
});
