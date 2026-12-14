/**
 * A role's optional months ("Mar 2019 – Present"): the Zod the owner's editor and the route check
 * against, and — over FILE CONTENT, so it fails with no database the moment one side is edited
 * without the other — the columns and CHECKs, the save door's refusals, the profile read and the data
 * export. A qualification's and a certification's months (Decision #695) have their own contract,
 * `ledger-months.contract.test.ts`.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { ExperienceEditSchema } from "./edit.ts";
import { DataExportProfileSchema } from "../org/data-export-archive.ts";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";

const REPO = new URL("../../../", import.meta.url);
const read = (rel: string) => readFileSync(new URL(rel, REPO), "utf8").replace(/\s+/g, " ");

const TABLES_SQL = "supabase/migrations/00000011_tables_org.sql";
const FUNCTIONS_SQL = "supabase/migrations/00001040_functions_org_profiles.sql";
const EXPORT_SQL = "supabase/migrations/00001061_functions_org_data_export.sql";

function body(file: string, name: string): string {
	const sql = read(file);
	const start = sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
	assert(start >= 0, `${name} is defined in ${file}`);
	return sql.slice(start, sql.indexOf("$$;", sql.indexOf("AS $$", start)));
}

const ROLE = { orgName: "Atelier", role: "Lead", startYear: "2019", isCurrent: false, summary: "" };

/** The first issue's path and message, or null when the row parses. */
function issue(row: Record<string, unknown>): [string, string] | null {
	const parsed = ExperienceEditSchema.safeParse(row);
	if (parsed.success) return null;
	const first = parsed.error.issues[0];
	return [first.path.join("."), first.message];
}

// #region Zod

test("a role's months are optional integers 1–12", () => {
	assertEquals(issue(ROLE), null);
	assertEquals(issue({ ...ROLE, startMonth: null, endMonth: null }), null);
	assertEquals(issue({ ...ROLE, startMonth: 1, endYear: "2020", endMonth: 12 }), null);
	for (const bad of [0, 13, 2.5]) {
		assertEquals(issue({ ...ROLE, startMonth: bad })?.[0], "startMonth");
		assertEquals(issue({ ...ROLE, endYear: "2020", endMonth: bad })?.[0], "endMonth");
	}
	assertEquals(issue({ ...ROLE, startMonth: "3" })?.[0], "startMonth");
});

test("an end month needs an end year, and the refusal sits under the year", () => {
	assertEquals(issue({ ...ROLE, endMonth: 6 }), ["endYear", "Add the year this role ended."]);
});

test("within one year the end month can't precede the start month", () => {
	const sameYear = { ...ROLE, startMonth: 6, endYear: "2019" };
	assertEquals(issue({ ...sameYear, endMonth: 3 }), [
		"endYear",
		"The end date can't be before the start date.",
	]);
	assertEquals(issue({ ...sameYear, endMonth: 6 }), null);
	assertEquals(issue({ ...sameYear, endMonth: 9 }), null);
	// Across years the month order says nothing; a year-only side is never compared.
	assertEquals(issue({ ...ROLE, startMonth: 11, endYear: "2020", endMonth: 2 }), null);
	assertEquals(issue({ ...sameYear, endMonth: null }), null);
	assertEquals(issue({ ...ROLE, endYear: "2019", endMonth: 3 }), null);
});

test("a year-only end before the start is still refused, now as a date", () => {
	assertEquals(issue({ ...ROLE, endYear: "2018" }), [
		"endYear",
		"The end date can't be before the start date.",
	]);
});

// #endregion

// #region SQL agreement

test("the columns are nullable smallints with the three named CHECKs", () => {
	const sql = read(TABLES_SQL);
	const table = sql.slice(sql.indexOf("CREATE TABLE org.experience_entries ("));
	const create = table.slice(0, table.indexOf(");"));
	assertStringIncludes(create, "start_month smallint,");
	assertStringIncludes(create, "end_month smallint,");
	assertStringIncludes(
		create,
		"CONSTRAINT experience_entries_start_month_check CHECK (start_month IS NULL OR start_month BETWEEN 1 AND 12)",
	);
	assertStringIncludes(
		create,
		"CONSTRAINT experience_entries_end_month_check CHECK (end_month IS NULL OR end_month BETWEEN 1 AND 12)",
	);
	assertStringIncludes(
		create,
		"CONSTRAINT experience_entries_end_month_year_check CHECK (end_month IS NULL OR end_year IS NOT NULL)",
	);
});

test("the save door reads, checks and writes both months", () => {
	const save = body(FUNCTIONS_SQL, "org.fn_save_profile");
	assertStringIncludes(save, "v_item -> 'start_month'");
	assertStringIncludes(save, "v_item -> 'end_month'");
	assertStringIncludes(save, "NOT BETWEEN 1 AND 12");
	assertStringIncludes(save, "experience.%s: check the months");
	assertStringIncludes(save, "experience.%s: an end month needs an end year");
	assertStringIncludes(save, "experience.%s: the end date can''t be before the start date");
	assertStringIncludes(save, "start_month = v_start_month::smallint");
	assertStringIncludes(
		save,
		"(user_id, org_name, role, start_year, start_month, end_year, end_month, is_current,",
	);
});

test("the profile read and the data export carry both months", () => {
	const view = body(FUNCTIONS_SQL, "org.get_profile_experience");
	assertStringIncludes(view, "'start_month', e.start_month");
	assertStringIncludes(view, "'end_month', e.end_month");
	const exported = body(EXPORT_SQL, "org.fn_export_profile");
	assertStringIncludes(exported, "'start_month', x.start_month");
	assertStringIncludes(exported, "'end_month', x.end_month");
});

test("the archive keeps an exported role's months", () => {
	const file = DataExportProfileSchema.parse({
		account: null,
		profile: null,
		freelancer: null,
		languages: [],
		education: [],
		experience: [{
			org_name: "Atelier",
			role: "Lead",
			start_year: "2019",
			start_month: 3,
			end_year: null,
			end_month: null,
			is_current: true,
			summary: "",
			created_at: null,
		}],
		certifications: [],
		portfolio: [],
		handle_changes: [],
	});
	assertEquals([file.experience[0].start_month, file.experience[0].end_month], [3, null]);
});

// #endregion
