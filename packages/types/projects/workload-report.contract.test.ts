/**
 * The workload report's TS mirrors against the SQL they restate (PM-WP5a; Decision #338, ruling P5 (e)):
 * the filing door's statuses, reason bound and $W_i$ bound; the answering door's review authority and
 * reporter refusal; where a resumed ticket goes; the report window's seeded length; and the dials and
 * catalogue rows Decision #597 set. A change on either side fails here.
 */
import { assert, assertEquals } from "@std/assert";
import { readRepoFile } from "../core/table-contract.ts";
import {
	canAnswerWorkloadReport,
	canFileWorkloadReport,
	raisesWorkload,
	resumedTicketStatus,
	WORKLOAD_REPORT_REASON_MAX,
	WORKLOAD_REPORT_WINDOW_HOURS,
	WorkloadFigure,
} from "./workload.ts";

const FNS = readRepoFile("supabase/migrations/00001140_functions_projects_automation_workload.sql")
	.replaceAll("\r\n", "\n");
const PARAMS = readRepoFile("supabase/migrations/00005001_seed_platform_params.sql").replaceAll(
	"\r\n",
	"\n",
);
const CATALOG = readRepoFile("supabase/migrations/00005010_seed_notification_catalog.sql");
const GRANTS = readRepoFile("supabase/migrations/00002510_permissions_function_grants.sql");

/** The body of one `CREATE OR REPLACE FUNCTION projects.<name>(` up to its closing `$$;`. */
function body(name: string): string {
	const at = FNS.indexOf(`CREATE OR REPLACE FUNCTION projects.${name}(`);
	assert(at >= 0, `projects.${name} not found`);
	return FNS.slice(at, FNS.indexOf("\n$$;", at));
}

/** A seeded platform dial's value. */
function dial(key: string): string | null {
	return PARAMS.match(new RegExp(`\\('${key}', '([^']*)'::jsonb`))?.[1] ?? null;
}

Deno.test("canFileWorkloadReport is file_workload_report's precondition: the assignee, work under way, none open", () => {
	const door = body("file_workload_report");
	assert(door.includes("t.current_assignee_id = auth.uid()"));
	assert(
		door.includes(
			"v_status NOT IN ('claimed'::public.ticket_status, 'in_progress'::public.ticket_status)",
		),
	);
	assert(door.includes("wr.status = 'open'::projects.workload_report_status"));
	const statuses = [
		"backlog",
		"todo",
		"claimed",
		"in_progress",
		"in_review",
		"completed",
		"cancelled",
		"reported_hidden",
	];
	assertEquals(
		statuses.filter((status) =>
			canFileWorkloadReport({ viewerIsAssignee: true, status, openReport: false })
		),
		["claimed", "in_progress"],
	);
	assertEquals(
		canFileWorkloadReport({ viewerIsAssignee: false, status: "in_progress", openReport: false }),
		false,
	);
	assertEquals(
		canFileWorkloadReport({ viewerIsAssignee: true, status: "in_progress", openReport: true }),
		false,
	);
});

Deno.test("canAnswerWorkloadReport is answer_workload_report's: review authority, not the reporter, an open report on a hidden ticket", () => {
	const door = body("answer_workload_report");
	assert(door.includes("projects.can_review_project(t.project_id)"));
	assert(door.includes("v_uid = v_reporter OR v_uid = t.current_assignee_id"));
	assert(door.includes("t.status IS DISTINCT FROM 'reported_hidden'::public.ticket_status"));
	const base = {
		viewerReviews: true,
		viewerIsReporter: false,
		viewerIsAssignee: false,
		reportStatus: "open" as const,
		ticketStatus: "reported_hidden",
	};
	assertEquals(canAnswerWorkloadReport(base), true);
	assertEquals(canAnswerWorkloadReport({ ...base, viewerReviews: false }), false);
	assertEquals(canAnswerWorkloadReport({ ...base, viewerIsReporter: true }), false);
	assertEquals(canAnswerWorkloadReport({ ...base, viewerIsAssignee: true }), false);
	assertEquals(canAnswerWorkloadReport({ ...base, reportStatus: "adjusted" }), false);
	assertEquals(canAnswerWorkloadReport({ ...base, ticketStatus: "in_progress" }), false);
});

Deno.test("the reason and W_i bounds are the doors' (2000 characters; above the current, at most 99.99)", () => {
	assert(
		body("file_workload_report").includes(
			`pg_catalog.char_length(p_reason) > ${WORKLOAD_REPORT_REASON_MAX}`,
		),
	);
	assert(
		body("answer_workload_report").includes(
			"p_new_intensity <= t.workload_intensity OR p_new_intensity > 99.99",
		),
	);
	assertEquals([raisesWorkload(1, 1.5), raisesWorkload(1, 1), raisesWorkload(1, 100)], [
		true,
		false,
		false,
	]);
	assertEquals([WorkloadFigure.safeParse(99.99).success, WorkloadFigure.safeParse(0).success], [
		true,
		false,
	]);
});

Deno.test("resumedTicketStatus is fn_resume_reported_ticket's rule: held escrow or a personal project resumes work, else todo", () => {
	const fn = body("fn_resume_reported_ticket");
	assert(fn.includes("projects.fn_is_personal_project(t.project_id)"));
	assert(fn.includes("e.status = 'held'"));
	assert(
		fn.includes(
			"THEN 'in_progress'::public.ticket_status\n               ELSE 'todo'::public.ticket_status",
		),
	);
	assertEquals(resumedTicketStatus({ escrowHeld: true, personal: false }), "in_progress");
	assertEquals(resumedTicketStatus({ escrowHeld: false, personal: true }), "in_progress");
	assertEquals(resumedTicketStatus({ escrowHeld: false, personal: false }), "todo");
});

Deno.test("the window and the penalty dials are seeded as Decision #597 sized them", () => {
	assertEquals(dial("workload_report_window_hours"), String(WORKLOAD_REPORT_WINDOW_HOURS));
	assertEquals(
		[
			"client_no_adjust_penalty",
			"reporter_no_response_penalty",
			"freelancer_bad_faith_penalty",
			"workload_report_penalty_days",
		]
			.map(dial),
		["2", "1", "3", "90"],
	);
});

Deno.test("the notices are catalogued and the doors are granted to authenticated", () => {
	for (
		const key of ["workload_report.filed", "workload_report.answered", "workload_report.lapsed"]
	) {
		assert(CATALOG.includes(`('${key}',`), `${key} is not in the catalogue`);
	}
	assert(
		GRANTS.includes(
			"GRANT EXECUTE ON FUNCTION projects.file_workload_report (uuid, text, numeric) TO authenticated;",
		),
	);
	assert(
		GRANTS.includes(
			"GRANT EXECUTE ON FUNCTION projects.answer_workload_report (uuid, numeric) TO authenticated;",
		),
	);
});
