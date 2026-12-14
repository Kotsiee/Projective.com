/**
 * directory-universities — emit `supabase/migrations/00005081_seed_org_directory_universities.sql`,
 * the university directory the Add education dialog searches (Decision #694 (C)), from Hipo's
 * `world_universities_and_domains.json` (https://github.com/Hipo/university-domains-list, MIT).
 *
 *   deno run --allow-read --allow-write scripts/directory-universities.ts <path-to-json>
 *   npx tsx scripts/directory-universities.ts <path-to-json>
 *
 * Download the JSON from the repository's default branch first; the script records its SHA-256 in
 * the emitted header, so a regenerated file says exactly which copy of the data it holds.
 *
 * ## Why a committed migration, not a runtime API call
 *
 * The public Hipo API is HTTP-only and unmaintained, and a lookup that leaves the platform on every
 * keystroke tells a third party what our members type. The data is platform reference data needed in
 * every environment, so it is a category-5 migration that `org.lookup_universities` reads (00001041),
 * and nothing in the browser writes to it.
 *
 * ## What the emission does to the data
 *
 * - Rows without a domain are dropped (the table needs one: it is the logo's source).
 * - Rows sharing a name and a country code are ONE institution listed twice in the source; they are
 *   merged — domains unioned in source order, the first website and region kept — so the table's
 *   UNIQUE (name, alpha_two_code) holds.
 * - Domains and websites are trimmed; domains lower-cased. A primary domain shared by two different
 *   institutions is kept on both (the logo resolver updates every row that names it).
 *
 * ## Tooling, not workspace code
 *
 * A root script like `editorial-generate.ts`: nothing imports it but its test. The emission is the
 * pure `emitUniversitySeed`, so the test and the script cannot disagree about what a file contains.
 *
 * Node.js enforces no `--allow-*` flag; what the deno form grants is the whole of what it does: it
 * reads the JSON it is given and writes the one migration file, with no network and no environment.
 */
import { readFile } from "node:fs/promises";
import process from "node:process";
import { isEntryPoint, writeText } from "./script-runtime.ts";

// #region Types
/** One entry of Hipo's dataset, as published (note the hyphenated `state-province`). */
export interface HipoUniversity {
	name: string;
	country: string;
	alpha_two_code: string;
	domains: string[];
	web_pages?: string[];
	"state-province"?: string | null;
}

/** One `org.directory_universities` row, after the merge. */
export interface UniversityRow {
	name: string;
	country: string;
	alphaTwoCode: string;
	stateProvince: string | null;
	domains: string[];
	webPage: string | null;
}
// #endregion

// #region Merge
/** Rows per INSERT: big enough to keep the file short, small enough to keep one statement readable. */
const CHUNK = 500;

/** The dataset's licence, which the MIT terms require to travel with every copy of the data. */
const HIPO_LICENSE = [
	"The MIT License (MIT)",
	"",
	"Copyright (c) 2014-2025 Hipo",
	"",
	"Permission is hereby granted, free of charge, to any person obtaining a copy",
	'of this software and associated documentation files (the "Software"), to deal',
	"in the Software without restriction, including without limitation the rights",
	"to use, copy, modify, merge, publish, distribute, sublicense, and/or sell",
	"copies of the Software, and to permit persons to whom the Software is",
	"furnished to do so, subject to the following conditions:",
	"",
	"The above copyright notice and this permission notice shall be included in all",
	"copies or substantial portions of the Software.",
	"",
	'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR',
	"IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,",
	"FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE",
	"AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER",
	"LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,",
	"OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE",
	"SOFTWARE.",
];

/**
 * The dataset as table rows: drops domain-less entries, merges a repeated (name, country code), and
 * orders by country code then name so a regenerated file diffs line by line.
 */
export function universityRows(source: readonly HipoUniversity[]): UniversityRow[] {
	const byKey = new Map<string, UniversityRow>();
	for (const entry of source) {
		const name = String(entry.name ?? "").trim().replace(/\s+/g, " ");
		const alphaTwoCode = String(entry.alpha_two_code ?? "").trim().toUpperCase();
		const country = String(entry.country ?? "").trim();
		const domains = (entry.domains ?? [])
			.map((d) => String(d).trim().toLowerCase())
			.filter((d) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d));
		if (!name || !alphaTwoCode || !country || domains.length === 0) continue;
		const webPage = (entry.web_pages ?? []).map((w) =>
			String(w).trim()
		).find((w) => /^https?:\/\//i.test(w)) ??
			null;
		const stateProvince = entry["state-province"]?.trim() || null;
		const key = `${name}\u0000${alphaTwoCode}`;
		const seen = byKey.get(key);
		if (!seen) {
			byKey.set(key, {
				name,
				country,
				alphaTwoCode,
				stateProvince,
				domains: [...new Set(domains)],
				webPage,
			});
			continue;
		}
		for (const d of domains) if (!seen.domains.includes(d)) seen.domains.push(d);
		seen.webPage ??= webPage;
		seen.stateProvince ??= stateProvince;
	}
	return [...byKey.values()].sort((a, b) =>
		a.alphaTwoCode < b.alphaTwoCode
			? -1
			: a.alphaTwoCode > b.alphaTwoCode
			? 1
			: a.name < b.name
			? -1
			: a.name > b.name
			? 1
			: 0
	);
}
// #endregion

// #region Emit
/** A SQL string literal (standard_conforming_strings: only the quote doubles). */
function lit(value: string | null): string {
	return value === null ? "NULL" : `'${value.replace(/'/g, "''")}'`;
}

/** The migration's text for a dataset whose bytes hash to `sha256`. LF line endings. */
export function emitUniversitySeed(source: readonly HipoUniversity[], sha256: string): string {
	const rows = universityRows(source);
	const out: string[] = [
		"-- =============================================================================================",
		"-- 00005081_seed_org_directory_universities.sql — GENERATED. Do not edit by hand.",
		"--",
		"-- The university directory the Add education dialog searches (Category 5, Decision #694 (C)),",
		"-- emitted by scripts/directory-universities.ts from Hipo's world_universities_and_domains.json",
		`-- (https://github.com/Hipo/university-domains-list, MIT licence; source SHA-256 ${sha256}).`,
		`-- ${rows.length} institutions after merging repeated (name, country code) entries. Each row is`,
		"-- upserted on that natural key and never touches the logo columns, so re-running this file only",
		"-- refreshes the directory's own facts.",
		"--",
		...HIPO_LICENSE.map((line) => (line ? `--   ${line}` : "--")),
		"-- =============================================================================================",
		"",
	];
	for (let i = 0; i < rows.length; i += CHUNK) {
		const chunk = rows.slice(i, i + CHUNK);
		out.push(
			`-- #region rows ${i + 1}–${i + chunk.length}`,
			"INSERT INTO org.directory_universities (name, country, alpha_two_code, state_province, domains, web_page)",
			"VALUES",
			chunk.map((r) =>
				`    (${lit(r.name)}, ${lit(r.country)}, ${lit(r.alphaTwoCode)}, ${
					lit(r.stateProvince)
				}, ` +
				`ARRAY[${r.domains.map(lit).join(", ")}]::text[], ${lit(r.webPage)})`
			).join(",\n"),
			"ON CONFLICT (name, alpha_two_code) DO UPDATE SET",
			"    country = EXCLUDED.country,",
			"    state_province = EXCLUDED.state_province,",
			"    domains = EXCLUDED.domains,",
			"    web_page = EXCLUDED.web_page;",
			"-- #endregion",
			"",
		);
	}
	return out.join("\n");
}
// #endregion

// #region Run
if (isEntryPoint(import.meta)) {
	const path = process.argv[2];
	if (!path) {
		console.error(
			"usage: deno run --allow-read --allow-write scripts/directory-universities.ts <json>",
		);
		process.exit(2);
	}
	const bytes = new Uint8Array(await readFile(path));
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	const sha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
	const source = JSON.parse(new TextDecoder().decode(bytes)) as HipoUniversity[];
	const sql = emitUniversitySeed(source, sha256);
	const target = new URL(
		"../supabase/migrations/00005081_seed_org_directory_universities.sql",
		import.meta.url,
	);
	await writeText(target, sql);
	console.log(`wrote ${universityRows(source).length} universities to ${target.pathname}`);
}
// #endregion
