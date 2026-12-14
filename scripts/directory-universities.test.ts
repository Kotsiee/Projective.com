import { assert, assertEquals } from "@std/assert";
import {
	emitUniversitySeed,
	type HipoUniversity,
	universityRows,
} from "./directory-universities.ts";
import { test } from "@projective/testing";

const entry = (over: Partial<HipoUniversity>): HipoUniversity => ({
	name: "University of Bolton",
	country: "United Kingdom",
	alpha_two_code: "GB",
	domains: ["bolton.ac.uk"],
	web_pages: ["https://www.bolton.ac.uk/"],
	"state-province": null,
	...over,
});

test("universityRows: a repeated name and country merges into one row, domains unioned", () => {
	const rows = universityRows([
		entry({}),
		entry({
			domains: ["BOLTON.ac.uk", "bolton-uni.ac.uk"],
			web_pages: [],
			"state-province": "England",
		}),
	]);
	assertEquals(rows.length, 1);
	assertEquals(rows[0].domains, ["bolton.ac.uk", "bolton-uni.ac.uk"]);
	assertEquals(rows[0].webPage, "https://www.bolton.ac.uk/");
	assertEquals(rows[0].stateProvince, "England");
});

test("universityRows: drops entries with no usable domain; same name in two countries stays two", () => {
	const rows = universityRows([
		entry({ domains: [] }),
		entry({ domains: ["not a domain"] }),
		entry({ name: "Open University", alpha_two_code: "GB", domains: ["open.ac.uk"] }),
		entry({
			name: "Open University",
			alpha_two_code: "NL",
			country: "Netherlands",
			domains: ["ou.nl"],
		}),
	]);
	assertEquals(rows.map((r) => `${r.name}/${r.alphaTwoCode}`), [
		"Open University/GB",
		"Open University/NL",
	]);
});

test("emitUniversitySeed: quotes are escaped and the upsert never names a logo column", () => {
	const sql = emitUniversitySeed(
		[entry({ name: "King's College London", domains: ["kcl.ac.uk"] })],
		"abc",
	);
	assert(sql.includes("'King''s College London'"));
	assert(sql.includes("ARRAY['kcl.ac.uk']::text[]"));
	assert(sql.includes("source SHA-256 abc"));
	assert(!/logo_/.test(sql.split("ON CONFLICT")[1]));
});
