/**
 * Linked projects (Decision #678) against the SQL that stores and writes them: the two provenance
 * columns on `projects.projects`, their SET NULL foreign keys (never CASCADE — the soft-delete
 * guardrail), the CHECK that a ticket pointer needs its pipeline, the create door's payload keys, the
 * history row it writes, and who may call what.
 */
import { assert, assertMatch, assertStringIncludes } from "@std/assert";
import { readRepoFile, snakeOf, tableColumns } from "../core/table-contract.ts";
import { ProjectLinkSourceSchema } from "./create.ts";
import { test } from "@projective/testing";

const TABLES_SQL = readRepoFile("supabase/migrations/00000015_tables_projects.sql");
const FK_SQL = readRepoFile("supabase/migrations/00000035_tables_fk_projects_provenance.sql");
const CREATE_SQL = readRepoFile("supabase/migrations/00001100_functions_projects_read_access.sql");
const DERIVED_SQL = readRepoFile("supabase/migrations/00001895_triggers_derived_columns.sql");
const GRANTS_SQL = readRepoFile("supabase/migrations/00002510_permissions_function_grants.sql");

/** The payload keys the project service sends for a link (`createProjectPayload`). */
const PAYLOAD_KEYS = ["source_project_id", "source_ticket_id"] as const;

test("projects.projects carries both provenance columns", () => {
	const cols = tableColumns(TABLES_SQL, "projects.projects");
	for (const c of PAYLOAD_KEYS) assert(cols.includes(c), `projects.projects has no ${c}`);
	// The slug-addressed input names the same two facts the columns store. `fileIds` is not a fact of
	// the link: it is what the create door carries in with it (Decision #679), by files.items id.
	assert(
		Object.keys(ProjectLinkSourceSchema.shape).map(snakeOf).filter((k) => k !== "file_ids")
			.every((k) => k.endsWith("_slug")),
	);
});

test("both provenance FKs SET NULL, never CASCADE", () => {
	assertMatch(
		TABLES_SQL,
		/projects_source_project_id_fkey FOREIGN KEY \(source_project_id\) REFERENCES projects\.projects\(id\) ON DELETE SET NULL/,
	);
	assertMatch(
		FK_SQL,
		/projects_source_ticket_id_fkey\s+FOREIGN KEY \(source_ticket_id\)\s+REFERENCES projects\.tickets \(id\) ON DELETE SET NULL/,
	);
	assert(!/source_(project|ticket)_id[^;]*ON DELETE CASCADE/.test(TABLES_SQL + FK_SQL));
});

test("a ticket pointer needs its pipeline, and a project is never its own source", () => {
	assertStringIncludes(
		TABLES_SQL,
		"ck_projects_source_ticket_project CHECK (source_ticket_id IS NULL OR source_project_id IS NOT NULL)",
	);
	assertStringIncludes(
		TABLES_SQL,
		"ck_projects_source_not_self CHECK (source_project_id IS DISTINCT FROM id)",
	);
});

test("the create door reads the payload keys, checks the link and writes the history row", () => {
	for (const k of PAYLOAD_KEYS) assertStringIncludes(CREATE_SQL, `payload->>'${k}'`);
	assertStringIncludes(
		CREATE_SQL,
		"PERFORM projects.fn_assert_link_source(v_source_project, v_source_ticket);",
	);
	assertStringIncludes(CREATE_SQL, "'spawned_project'");
});

test("no client role writes the provenance, and only signed-in callers list pipelines", () => {
	assertMatch(DERIVED_SQL, /trg_projects_derived[\s\S]*?'source_project_id', 'source_ticket_id'/);
	assertStringIncludes(
		GRANTS_SQL,
		"REVOKE ALL ON FUNCTION projects.fn_assert_link_source (uuid, uuid) FROM PUBLIC, anon, authenticated;",
	);
	assertStringIncludes(
		GRANTS_SQL,
		"GRANT EXECUTE ON FUNCTION projects.get_linkable_pipelines () TO authenticated;",
	);
	assert(
		!/GRANT EXECUTE ON FUNCTION projects\.get_linkable_pipelines \(\) TO [^;]*anon/.test(
			GRANTS_SQL,
		),
	);
});
