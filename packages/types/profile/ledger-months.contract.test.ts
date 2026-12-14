/**
 * A qualification's and a certification's optional months (Decision #695, refining #692's year-only
 * rule for these two ledgers): "Sep 2018 – Jun 2021", "Mar 2022 – Mar 2025". The Zod the owner's
 * editor and the route check against, and — over FILE CONTENT, so it fails with no database the moment
 * one side is edited without the other — the columns and CHECKs, the save door's refusals, the profile
 * read and the data export. A role's months keep their own contract,
 * `experience-months.contract.test.ts`.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { CertificationEditSchema, EducationEditSchema } from "./edit.ts";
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

/**
 * A table's CREATE statement, up to the `);` that closes it on a line of its own — a comment inside
 * the statement may hold a `);` of its own.
 */
function table(name: string): string {
	const sql = readFileSync(new URL(TABLES_SQL, REPO), "utf8").replace(/\r\n/g, "\n");
	const start = sql.indexOf(`CREATE TABLE ${name} (`);
	assert(start >= 0, `${name} is created in ${TABLES_SQL}`);
	return sql.slice(start, sql.indexOf("\n);", start)).replace(/\s+/g, " ");
}

const DEGREE = { school: "ENSAD", credential: "MA", field: "Design", startYear: "2014" };
const CERT = { name: "AWS Solutions Architect", issuer: "Amazon Web Services", issuedYear: "2022" };

/** The first issue's path and message, or null when the row parses. */
function issueOf(
	schema: typeof EducationEditSchema | typeof CertificationEditSchema,
	row: Record<string, unknown>,
): [string, string] | null {
	const parsed = schema.safeParse(row);
	if (parsed.success) return null;
	const first = parsed.error.issues[0];
	return [first.path.join("."), first.message];
}
const degree = (row: Record<string, unknown>) =>
	issueOf(EducationEditSchema, { ...DEGREE, ...row });
const cert = (row: Record<string, unknown>) =>
	issueOf(CertificationEditSchema, { ...CERT, ...row });

// #region Zod — education

test("a qualification's months are optional integers 1–12, and survive the parse", () => {
	assertEquals(degree({}), null);
	assertEquals(degree({ startMonth: null, endMonth: null }), null);
	const row = EducationEditSchema.parse({ ...DEGREE, startMonth: 9, endYear: "2016", endMonth: 6 });
	assertEquals([row.startMonth, row.endMonth], [9, 6]);
	for (const bad of [0, 13, 2.5]) {
		assertEquals(degree({ startMonth: bad })?.[0], "startMonth");
		assertEquals(degree({ endYear: "2016", endMonth: bad })?.[0], "endMonth");
	}
	assertEquals(degree({ startMonth: "9" })?.[0], "startMonth");
});

test("a qualification's end month needs an end year, and the refusal sits under the year", () => {
	assertEquals(degree({ endMonth: 6 }), ["endYear", "Add the year this ended."]);
});

test("a qualification's end can't precede its start, by year or within one year by month", () => {
	const before = ["endYear", "The end date can't be before the start date."];
	assertEquals(degree({ endYear: "2013" }), before);
	assertEquals(degree({ startMonth: 9, endYear: "2014", endMonth: 3 }), before);
	assertEquals(degree({ startMonth: 9, endYear: "2014", endMonth: 9 }), null);
	// Across years the month order says nothing; a year-only side is never compared.
	assertEquals(degree({ startMonth: 11, endYear: "2015", endMonth: 2 }), null);
	assertEquals(degree({ endYear: "2014", endMonth: 3 }), null);
});

// #endregion

// #region Zod — certifications

test("a certification's months are optional integers 1–12, and survive the parse", () => {
	assertEquals(cert({}), null);
	assertEquals(cert({ issuedMonth: null, expiresMonth: null }), null);
	const row = CertificationEditSchema.parse({
		...CERT,
		issuedMonth: 3,
		expiresYear: "2025",
		expiresMonth: 3,
	});
	assertEquals([row.issuedMonth, row.expiresMonth], [3, 3]);
	for (const bad of [0, 13, 2.5]) {
		assertEquals(cert({ issuedMonth: bad })?.[0], "issuedMonth");
		assertEquals(cert({ expiresYear: "2025", expiresMonth: bad })?.[0], "expiresMonth");
	}
});

test("an expiry month needs an expiry year, and the refusal sits under the year", () => {
	assertEquals(cert({ expiresMonth: 3 }), ["expiresYear", "Add the year it expires."]);
});

test("a certification can't expire before it was issued, by year or within one year by month", () => {
	const before = ["expiresYear", "It can't expire before it was issued."];
	assertEquals(cert({ expiresYear: "2021" }), before);
	assertEquals(cert({ issuedMonth: 6, expiresYear: "2022", expiresMonth: 5 }), before);
	assertEquals(cert({ issuedMonth: 6, expiresYear: "2022", expiresMonth: 6 }), null);
	assertEquals(cert({ issuedMonth: 11, expiresYear: "2023", expiresMonth: 2 }), null);
});

// #endregion

// #region SQL agreement

test("education carries two nullable month columns with three named CHECKs", () => {
	const create = table("org.education_entries");
	assertStringIncludes(create, "start_month smallint,");
	assertStringIncludes(create, "end_month smallint,");
	assertStringIncludes(
		create,
		"CONSTRAINT education_entries_start_month_check CHECK (start_month IS NULL OR start_month BETWEEN 1 AND 12)",
	);
	assertStringIncludes(
		create,
		"CONSTRAINT education_entries_end_month_check CHECK (end_month IS NULL OR end_month BETWEEN 1 AND 12)",
	);
	assertStringIncludes(
		create,
		"CONSTRAINT education_entries_end_month_year_check CHECK (end_month IS NULL OR end_year IS NOT NULL)",
	);
});

test("certifications carry two nullable month columns with three named CHECKs", () => {
	const create = table("org.certifications");
	assertStringIncludes(create, "issued_month smallint,");
	assertStringIncludes(create, "expires_month smallint,");
	assertStringIncludes(
		create,
		"CONSTRAINT certifications_issued_month_check CHECK (issued_month IS NULL OR issued_month BETWEEN 1 AND 12)",
	);
	assertStringIncludes(
		create,
		"CONSTRAINT certifications_expires_month_check CHECK (expires_month IS NULL OR expires_month BETWEEN 1 AND 12)",
	);
	assertStringIncludes(
		create,
		"CONSTRAINT certifications_expires_month_year_check CHECK (expires_month IS NULL OR expires_year IS NOT NULL)",
	);
});

test("the save door reads, checks and writes both ledgers' months", () => {
	const save = body(FUNCTIONS_SQL, "org.fn_save_profile");
	for (
		const refusal of [
			"education.%s: check the months",
			"education.%s: an end month needs an end year",
			"education.%s: the end date can''t be before the start date",
			"certifications.%s: check the months",
			"certifications.%s: an expiry month needs an expiry year",
			"certifications.%s: it can''t expire before it was issued",
		]
	) assertStringIncludes(save, refusal);
	assertStringIncludes(save, "v_item -> 'issued_month'");
	assertStringIncludes(save, "v_item -> 'expires_month'");
	assertStringIncludes(
		save,
		"INSERT INTO org.education_entries (user_id, school, university_id, credential, field, start_year, start_month, end_year, end_month, sort_order)",
	);
	assertStringIncludes(save, "v_issued_month::smallint");
	assertStringIncludes(save, "v_expires_month::smallint");
});

test("the profile read and the data export carry both ledgers' months", () => {
	const view = body(FUNCTIONS_SQL, "org.get_profile_experience");
	assertStringIncludes(view, "'start_month', d.start_month");
	assertStringIncludes(view, "'end_month', d.end_month");
	assertStringIncludes(view, "'issued_month', c.issued_month");
	assertStringIncludes(view, "'expires_month', c.expires_month");
	const exported = body(EXPORT_SQL, "org.fn_export_profile");
	assertStringIncludes(exported, "'start_month', e.start_month");
	assertStringIncludes(exported, "'end_month', e.end_month");
	assertStringIncludes(exported, "'issued_month', c.issued_month");
	assertStringIncludes(exported, "'expires_month', c.expires_month");
});

test("the archive keeps an exported qualification's and certification's months", () => {
	const file = DataExportProfileSchema.parse({
		account: null,
		profile: null,
		freelancer: null,
		languages: [],
		education: [{
			school: "ENSAD",
			credential: "MA",
			field: "Design",
			start_year: "2014",
			start_month: 9,
			end_year: "2016",
			end_month: 6,
			created_at: null,
		}],
		experience: [],
		certifications: [{
			name: "AWS Solutions Architect",
			issuer: "Amazon Web Services",
			issued_year: "2022",
			issued_month: 3,
			expires_year: null,
			expires_month: null,
			credential_url: null,
			credential_id: null,
			certificate_file_id: null,
			verified: false,
			created_at: null,
		}],
		portfolio: [],
		handle_changes: [],
	});
	assertEquals([file.education[0].start_month, file.education[0].end_month], [9, 6]);
	assertEquals([file.certifications[0].issued_month, file.certifications[0].expires_month], [
		3,
		null,
	]);
});

// #endregion
