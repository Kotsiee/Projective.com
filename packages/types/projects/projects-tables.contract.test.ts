/**
 * The delivery row schemas against the tables that store them (PROJECT_MANAGEMENT_COMPLETENESS audit
 * §5.5): `project_stages`, `tickets`, `stage_assignments` and `stage_submissions`, plus the enum and
 * CHECK vocabularies they speak. A column with no Zod key, a Zod key with no column, or a vocabulary
 * that falls out of step fails here the moment either side is edited.
 */
import { assert, assertEquals } from "@std/assert";
import type { z } from "zod";
import { columnDrift, readRepoFile, tableColumns } from "../core/table-contract.ts";
import { TicketStatus } from "./board.ts";
import {
	CohortSeatMailRowSchema,
	FAIR_EXIT_TIERS,
	FairExitFloorBasis,
	FairExitKind,
	FairExitSettledBy,
	FairExitWindowRowSchema,
	FairExitWindowStatus,
	InvitationMailRowSchema,
	ProjectStageRowSchema,
	StageAssigneeType,
	StageAssignmentRowSchema,
	StageFileDurationMode,
	StageStartTrigger,
	StageStatus,
	StageSubmissionRowSchema,
	StoredSubmissionStatus,
	TicketPaymentStatus,
	TicketRowSchema,
} from "./rows.ts";
import { ProjectStatus } from "./summary.ts";
import { WorkloadReportSchema, WorkloadReportStatus } from "./workload.ts";
import { test } from "@projective/testing";

const ENUMS_SQL = readRepoFile("supabase/migrations/00000003_enums_core.sql");
const TABLES_SQL = readRepoFile("supabase/migrations/00000015_tables_projects.sql");

const ROWS: readonly [table: string, schema: z.ZodObject][] = [
	["projects.project_stages", ProjectStageRowSchema],
	["projects.tickets", TicketRowSchema],
	["projects.stage_assignments", StageAssignmentRowSchema],
	["projects.stage_submissions", StageSubmissionRowSchema],
	// The workload report (PM-WP5a): the filing door, the answer, the sweep and the board's card read it.
	["projects.ticket_workload_reports", WorkloadReportSchema],
];

for (const [table, schema] of ROWS) {
	test(`${table} ⇄ its row schema: zero drift`, () => {
		const drift = columnDrift(tableColumns(TABLES_SQL, table), Object.keys(schema.shape));
		assertEquals(drift, { missingKeys: [], extraKeys: [], staleAllowlist: [] });
	});
}

// The Fair Exit contest window (PM-WP4a) is a projects table written in the finance tables file,
// because it names finance.escrows and finance.disputes.
const FINANCE_TABLES_SQL = readRepoFile("supabase/migrations/00000017_tables_finance.sql");

test("projects.fair_exit_windows ⇄ its row schema: zero drift, and its vocabularies", () => {
	const drift = columnDrift(
		tableColumns(FINANCE_TABLES_SQL, "projects.fair_exit_windows"),
		Object.keys(FairExitWindowRowSchema.shape),
	);
	assertEquals(drift, { missingKeys: [], extraKeys: [], staleAllowlist: [] });
	const block = FINANCE_TABLES_SQL.slice(
		FINANCE_TABLES_SQL.indexOf("CREATE TABLE projects.fair_exit_windows ("),
	);
	assertEquals(literalsAfter(block, "exit_kind text NOT NULL CHECK (exit_kind IN ("), [
		...FairExitKind.options,
	]);
	assertEquals(literalsAfter(block, "status text NOT NULL DEFAULT 'open' CHECK (status IN ("), [
		...FairExitWindowStatus.options,
	]);
	assertEquals(literalsAfter(block, "settled_by text CHECK (settled_by IN ("), [
		...FairExitSettledBy.options,
	]);
	assertEquals(
		literalsAfter(block, "basis text NOT NULL CHECK (basis IN ("),
		FairExitFloorBasis.options.filter((b) => b !== "unclaimed_prepaid"),
	);
	assertEquals(
		block.match(/chosen_tier integer NOT NULL CHECK \(chosen_tier IN \(([^)]*)\)\)/)?.[1].split(",")
			.map(Number),
		[...FAIR_EXIT_TIERS],
	);
});

/** The quoted literals of the first `(...)` list after `anchor` in `sql`. */
function literalsAfter(sql: string, anchor: string): string[] {
	const at = sql.indexOf(anchor);
	assert(at >= 0, `anchor not found: ${anchor}`);
	const open = sql.indexOf("(", at + anchor.length - 1);
	return [...sql.slice(open + 1, sql.indexOf(")", open)).matchAll(/'([^']*)'/g)].map((m) => m[1]);
}

test("the delivery enums are the Postgres enum types, member for member, in order", () => {
	const enumOf = (name: string) => literalsAfter(ENUMS_SQL, `CREATE TYPE ${name} AS ENUM (`);
	assertEquals(enumOf("project_status"), [...ProjectStatus.options]);
	assertEquals(enumOf("stage_status"), [...StageStatus.options]);
	assertEquals(enumOf("ticket_status"), [...TicketStatus.options]);
	assertEquals(enumOf("payment_status"), [...TicketPaymentStatus.options]);
	assertEquals(enumOf("assignment_type"), [...StageAssigneeType.options]);
	assertEquals(enumOf("public.start_trigger_type"), [...StageStartTrigger.options]);
	assertEquals(enumOf("projects.workload_report_status"), [...WorkloadReportStatus.options]);
});

test("the delivery CHECK vocabularies are the Zod enums", () => {
	assertEquals(
		literalsAfter(TABLES_SQL, "CONSTRAINT stage_submissions_status_check CHECK (status IN ("),
		[
			...StoredSubmissionStatus.options,
		],
	);
	assertEquals(literalsAfter(TABLES_SQL, "file_duration_mode IN ("), [
		...StageFileDurationMode.options,
	]);
});

test("a stage's capacity and seat count agree", () => {
	const shape = ProjectStageRowSchema.shape;
	assertEquals(shape.capacity.options, ["unlimited", "limited"]);
	assertEquals(shape.seatCount.unwrap().safeParse(100).success, false);
});

test("a stored workload intensity is strictly positive and fits numeric(4,2)", () => {
	const wi = TicketRowSchema.shape.workloadIntensity;
	assertEquals([0.5, 1, 99.99].map((v) => wi.safeParse(v).success), [true, true, true]);
	assertEquals([0, -1, 100].map((v) => wi.safeParse(v).success), [false, false, false]);
});

const SEAT_CHECK = "CONSTRAINT ck_stage_assignments_status CHECK (status IN (";
test({
	name: "stage_assignments.status speaks StageAssignmentStatus (ck_stage_assignments_status)",
	// The CHECK lands with the projects integrity work (audit X8); until then the column is free text.
	ignore: !TABLES_SQL.includes(SEAT_CHECK),
	fn() {
		assertEquals(literalsAfter(TABLES_SQL, SEAT_CHECK), [
			...StageAssignmentRowSchema.shape.status.options,
		]);
	},
});

test("projects.invitation_mail ⇄ InvitationMailRowSchema: zero drift", () => {
	const drift = columnDrift(
		tableColumns(TABLES_SQL, "projects.invitation_mail"),
		Object.keys(InvitationMailRowSchema.shape),
	);
	assertEquals(drift, { missingKeys: [], extraKeys: [], staleAllowlist: [] });
});

test("projects.cohort_seat_mail ⇄ CohortSeatMailRowSchema: zero drift", () => {
	const drift = columnDrift(
		tableColumns(TABLES_SQL, "projects.cohort_seat_mail"),
		Object.keys(CohortSeatMailRowSchema.shape),
	);
	assertEquals(drift, { missingKeys: [], extraKeys: [], staleAllowlist: [] });
});

test("projects.cohort_seat_mail.channel speaks CohortSeatMailRowSchema.channel", () => {
	assertEquals(
		literalsAfter(TABLES_SQL, "CONSTRAINT ck_cohort_seat_mail_channel CHECK (channel IN ("),
		[
			...CohortSeatMailRowSchema.shape.channel.options,
		],
	);
});

test("the seat-link mail sender answers every field the mailer reads", () => {
	const fns = readRepoFile("supabase/migrations/00001155_functions_projects_sessions.sql")
		.replaceAll("\r\n", "\n");
	const at = fns.indexOf("CREATE OR REPLACE FUNCTION projects.claim_seat_link_mail(");
	assert(at >= 0, "claim_seat_link_mail is defined in 00001155");
	const returns = fns.slice(
		fns.indexOf("RETURNS TABLE (", at) + 15,
		fns.indexOf(")\nLANGUAGE", at),
	);
	const columns = [...returns.matchAll(/(\w+)\s+(?:uuid|text|timestamptz)/g)].map((m) => m[1]);
	assertEquals(columns, [
		"mail_id",
		"email",
		"code",
		"sponsor_name",
		"cohort_name",
		"listing_title",
		"first_start",
	]);
});

test("the invitation mail sender answers every field the mailer reads", () => {
	// LF, so the `)\nLANGUAGE` slice holds on a CRLF checkout too.
	const fns = readRepoFile("supabase/migrations/00001135_functions_projects_membership.sql")
		.replace(/\r\n/g, "\n");
	const at = fns.indexOf("CREATE OR REPLACE FUNCTION projects.claim_invitation_mail(");
	assert(at >= 0, "claim_invitation_mail is defined in 00001135");
	const returns = fns.slice(
		fns.indexOf("RETURNS TABLE (", at) + 15,
		fns.indexOf(")\nLANGUAGE", at),
	);
	const columns = [...returns.matchAll(/(\w+)\s+(?:uuid|text|timestamptz)/g)].map((m) => m[1]);
	assertEquals(columns, [
		"mail_id",
		"email",
		"token",
		"project_title",
		"stage_name",
		"inviter_name",
		"role",
		"expires_at",
	]);
});
