/**
 * The protected phase's columns and dials against the migrations (T&S P2b; Decision #340 ruling T1,
 * #622 (B), (C)).
 *
 * Reads the consolidated migrations, never a live database: the marketplace window on
 * `comms.dm_threads` (00000016), the decision instants on `projects.project_applications` and
 * `projects.project_invitations` (00000015), the invitation statuses, and the two dials, both as
 * seeded (00005001) and as the fallback each reader takes when the row is missing (00001100, 00001300).
 */
import { assert, assertEquals } from "@std/assert";
import { readRepoFile, tableColumns } from "../core/table-contract.ts";
import { DmThreadMarketplaceWindowRowSchema, PROTECTED_PHASE_DIALS } from "./conversations.ts";
import { ApplicationDecisionRowSchema } from "../projects/apply.ts";
import { InvitationRevokedRowSchema, InvitationRowStatus } from "../projects/members.ts";
import { test } from "@projective/testing";

const lf = (s: string) => s.replace(/\r\n/g, "\n");
const COMMS_TABLES = lf(readRepoFile("supabase/migrations/00000016_tables_comms.sql"));
const PROJECT_TABLES = lf(readRepoFile("supabase/migrations/00000015_tables_projects.sql"));
const PARAMS = lf(readRepoFile("supabase/migrations/00005001_seed_platform_params.sql"));
const READERS =
	lf(readRepoFile("supabase/migrations/00001100_functions_projects_read_access.sql")) +
	lf(readRepoFile("supabase/migrations/00001300_functions_comms_channels.sql"));

const T = "2026-11-30T12:00:00.000Z";

test("comms.dm_threads carries the window columns the row schema names", () => {
	const columns = tableColumns(COMMS_TABLES, "comms.dm_threads");
	for (const key of Object.keys(DmThreadMarketplaceWindowRowSchema.shape)) {
		assert(columns.includes(key), `comms.dm_threads.${key} is gone`);
	}
	assert(
		COMMS_TABLES.includes("CONSTRAINT ck_dm_threads_window_pair CHECK ("),
		"the pair CHECK is gone",
	);
	assert(
		DmThreadMarketplaceWindowRowSchema.safeParse({
			marketplace_window_armed_at: null,
			marketplace_window_until: null,
		}).success,
	);
	assert(
		!DmThreadMarketplaceWindowRowSchema.safeParse({
			marketplace_window_armed_at: T,
			marketplace_window_until: null,
		}).success,
		"a window armed with no bound passed",
	);
});

test("the decision instants are the projects columns the row schemas name", () => {
	assert(tableColumns(PROJECT_TABLES, "projects.project_applications").includes("decided_at"));
	assert(tableColumns(PROJECT_TABLES, "projects.project_invitations").includes("revoked_at"));
	assert(
		PROJECT_TABLES.includes(
			"ck_project_applications_decided_at CHECK ((status = 'pending') = (decided_at IS NULL))",
		),
	);
	assert(
		PROJECT_TABLES.includes(
			"ck_project_invitations_revoked_at CHECK ((status = 'revoked') = (revoked_at IS NOT NULL))",
		),
	);
	assert(ApplicationDecisionRowSchema.safeParse({ status: "pending", decided_at: null }).success);
	assert(ApplicationDecisionRowSchema.safeParse({ status: "rejected", decided_at: T }).success);
	assert(!ApplicationDecisionRowSchema.safeParse({ status: "rejected", decided_at: null }).success);
	assert(InvitationRevokedRowSchema.safeParse({ status: "revoked", revoked_at: T }).success);
	assert(!InvitationRevokedRowSchema.safeParse({ status: "declined", revoked_at: T }).success);
});

test("InvitationRowStatus is the invitations status CHECK, value for value", () => {
	const match = PROJECT_TABLES.match(
		/project_invitations_status_check CHECK \(status IN \(([^)]*)\)\)/,
	);
	assert(match, "project_invitations_status_check is gone");
	const values = [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
	assertEquals(values, [...InvitationRowStatus.options]);
});

test("both dials are seeded at, and fall back to, PROTECTED_PHASE_DIALS", () => {
	for (const [key, days] of Object.entries(PROTECTED_PHASE_DIALS)) {
		assert(PARAMS.includes(`('${key}', '${days}'::jsonb,`), `${key} is not seeded at ${days}`);
		const reader = new RegExp(`WHERE p\\.key = '${key}'[\\s\\S]*?\\), (\\d+)\\);`).exec(READERS);
		assert(reader, `no reader of ${key}`);
		assertEquals(Number(reader[1]), days, `${key}'s reader falls back to ${reader[1]}`);
	}
});
