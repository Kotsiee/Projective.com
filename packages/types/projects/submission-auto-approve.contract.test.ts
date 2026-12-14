/**
 * The ghosting auto-approve's mirrors against the migrations they mirror (PM-GH1, Decision #599).
 *
 * Reads the consolidated migrations, never a live database: the TS dials are the seeded params and the
 * SQL helpers' own fallbacks; the clock the server's DTO computes is the clock the sweep and the
 * serializer read (`COALESCE(sent_at, created_at)` + the window); the reminders are the catalogue's
 * ghosting reminder; and the sweep is an hourly job only the service role may run.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { readRepoFile } from "../core/table-contract.ts";
import {
	autoApproveText,
	formatAutoApproveDate,
	SUBMISSION_AUTO_APPROVE_DAYS,
	SUBMISSION_REMINDER_DAYS,
	submissionAutoApproveAt,
} from "./submissions.ts";
import { test } from "@projective/testing";

const lf = (path: string) => readRepoFile(path).replace(/\r\n/g, "\n");
const PARAMS = lf("supabase/migrations/00005001_seed_platform_params.sql");
const DOORS = lf("supabase/migrations/00001150_functions_projects_stage_funding_submissions.sql");
const CATALOG = lf("supabase/migrations/00005010_seed_notification_catalog.sql");
const JOBS = lf("supabase/migrations/00005060_seed_scheduled_jobs.sql");
const GRANTS = lf("supabase/migrations/00002510_permissions_function_grants.sql");
const TRIGGERS = lf("supabase/migrations/00001820_triggers_projects.sql");
const POLICIES = lf("supabase/migrations/00002011_policies_projects.sql");

/** The body of one CREATE FUNCTION in 00001150, up to its closing `$$;`. */
function functionBody(name: string): string {
	const start = DOORS.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
	assert(start >= 0, `${name} is gone`);
	return DOORS.slice(start, DOORS.indexOf("\n$$;", start));
}

test("the approve window is the seeded dial and the SQL helper's fallback", () => {
	const seeded = PARAMS.match(/\('submission_auto_approve_days', '(\d+)'::jsonb/);
	assert(seeded, "submission_auto_approve_days is not seeded");
	assertEquals(Number(seeded[1]), SUBMISSION_AUTO_APPROVE_DAYS);
	assertStringIncludes(
		functionBody("projects.fn_submission_auto_approve_days"),
		`WHERE p.key = 'submission_auto_approve_days'),\n        ${SUBMISSION_AUTO_APPROVE_DAYS}), 1);`,
	);
});

test("the reminder days are the seeded dial and the SQL helper's fallback", () => {
	const seeded = PARAMS.match(/\('submission_reminder_days', '(\[[^\]]*\])'::jsonb/);
	assert(seeded, "submission_reminder_days is not seeded");
	assertEquals(JSON.parse(seeded[1]), [...SUBMISSION_REMINDER_DAYS]);
	assertStringIncludes(
		functionBody("projects.fn_submission_reminder_days"),
		`ARRAY[${SUBMISSION_REMINDER_DAYS.join(", ")}]);`,
	);
	for (const day of SUBMISSION_REMINDER_DAYS) {
		assert(day >= 1 && day < SUBMISSION_AUTO_APPROVE_DAYS, `reminder day ${day} is outside the window`);
	}
});

test("the DTO's clock is the sweep's and the serializer's: sent (else created) + the window", () => {
	assertStringIncludes(
		functionBody("projects.fn_auto_approve_stale_submissions"),
		"AND COALESCE(ss.sent_at, ss.created_at) <= v_cutoff",
	);
	assertStringIncludes(
		functionBody("projects.fn_serialize_submission"),
		"THEN COALESCE(ss.sent_at, ss.created_at)\n                 + make_interval(days => projects.fn_submission_auto_approve_days()) END,",
	);
	assertEquals(
		submissionAutoApproveAt("2026-11-28T03:16:23.089Z"),
		"2026-12-12T03:16:23.089Z",
	);
	assertEquals(submissionAutoApproveAt("2026-11-28T00:00:00Z", 1), "2026-11-29T00:00:00.000Z");
	assertEquals(submissionAutoApproveAt("not a date"), null);
});

test("the label is UTC, and the words follow the unit's state", () => {
	assertEquals(formatAutoApproveDate("2026-12-12T23:30:00Z"), "Dec 12, 2026");
	assertEquals(formatAutoApproveDate("2026-12-31T23:59:59-05:00"), "Jan 1, 2027");
	assertEquals(formatAutoApproveDate("nope"), null);
	assertEquals(
		autoApproveText({ status: "pending_review", autoApproveLabel: "Dec 12, 2026" }),
		"Approves automatically on Dec 12, 2026",
	);
	assertEquals(
		autoApproveText({ status: "accepted", autoApproveLabel: "Dec 12, 2026", autoApproved: true }),
		"Approved automatically on Dec 12, 2026",
	);
	assertEquals(autoApproveText({ status: "accepted", autoApproveLabel: "Dec 12, 2026" }), null);
	assertEquals(autoApproveText({ status: "draft", autoApproveLabel: "Dec 12, 2026" }), null);
	assertEquals(autoApproveText({ status: "pending_review", autoApproveLabel: null }), null);
});

test("the reminders are the catalogue's ghosting reminder, armed and cancelled by the row's own trigger", () => {
	assertStringIncludes(functionBody("projects.fn_arm_submission_reminders"), "'submission.awaiting_review'");
	assertStringIncludes(
		functionBody("projects.fn_arm_submission_reminders"),
		"pg_catalog.format('submission:%s:auto_approve:%s:%s', v.id, v_day, v_uid)",
	);
	assert(CATALOG.includes("('submission.awaiting_review','{}'"), "submission.awaiting_review is not in the catalogue");
	assert(CATALOG.includes("('submission.auto_approved', '{}'"), "submission.auto_approved is not in the catalogue");
	assertStringIncludes(
		TRIGGERS,
		"CREATE TRIGGER trg_submission_review_clock\n    AFTER INSERT OR UPDATE OF status ON projects.stage_submissions",
	);
});

test("the sweep is an hourly job only the service role runs, and a client inserts only unsent drafts", () => {
	assertStringIncludes(JOBS, "('projects-auto-approve-submissions', 'sql', '26 * * * *',");
	assertStringIncludes(JOBS, "'SELECT projects.fn_auto_approve_stale_submissions();'");
	assertStringIncludes(
		GRANTS,
		"REVOKE ALL ON FUNCTION projects.fn_auto_approve_stale_submissions (timestamptz, integer) FROM PUBLIC, anon, authenticated;\n" +
			"GRANT EXECUTE ON FUNCTION projects.fn_auto_approve_stale_submissions (timestamptz, integer) TO service_role;",
	);
	assertStringIncludes(
		GRANTS,
		"REVOKE ALL ON FUNCTION projects.fn_accept_submission (uuid, boolean, jsonb) FROM PUBLIC, anon, authenticated, service_role;",
	);
	const policy = POLICIES.slice(POLICIES.indexOf(`CREATE POLICY "Insert own submissions"`));
	assertStringIncludes(policy.slice(0, policy.indexOf(");")), "AND status = 'draft'\n        AND sent_at IS NULL");
});
