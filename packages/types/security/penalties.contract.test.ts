/**
 * The penalty SSOT and its migrations agree, literal for literal (T&S R4, Decision #625): the table's
 * CHECKs, the writer's leakage mapping and ceiling fallback, and the two seeded dials. Reads the
 * migration text (the `contact.contract.test.ts` technique) — no database.
 */
import { assert, assertEquals } from "@std/assert";
import {
	contentPenaltySource,
	MODERATION_PENALTY_MAX_FALLBACK,
	MODERATION_PENALTY_REASONS,
	ModerationPenaltyDefaultsSchema,
	ModerationPenaltyMaxSchema,
	PENALTY_SOURCE_TYPES,
	PENALTY_STATUSES,
	PENALTY_SUBJECT_TYPES,
	PENALTY_TYPES,
	PII_VIOLATION_REASONS,
} from "./penalties.ts";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";

const MIGRATIONS = new URL("../../../supabase/migrations/", import.meta.url);
const read = (file: string) =>
	readFileSync(new URL(file, MIGRATIONS), "utf8").replace(/\r\n/g, "\n");

const TABLES = read("00000012_tables_security.sql");
const WRITER = read("00001001_functions_security_context.sql");
const PARAMS = read("00005001_seed_platform_params.sql");

/** The quoted literals of `<column> text NOT NULL … CHECK (<column> IN ('a', …))` inside security.penalties. */
function inlineCheck(column: string): string[] {
	const table = /CREATE TABLE security\.penalties \(([\s\S]*?)\n\);/.exec(TABLES);
	assert(table, "security.penalties not found");
	const m = new RegExp(`CHECK \\(${column} IN \\(([^)]*)\\)\\)`).exec(table[1]);
	assert(m, `the ${column} CHECK`);
	return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
}

/** The JSON literal seeded for a platform param. */
function seeded(key: string): unknown {
	const m = new RegExp(`\\('${key}', '([^']*)'::jsonb`).exec(PARAMS);
	assert(m, `${key} is not seeded`);
	return JSON.parse(m[1]);
}

test("the four CHECKs are the vocabularies", () => {
	assertEquals(inlineCheck("subject_type"), [...PENALTY_SUBJECT_TYPES]);
	assertEquals(inlineCheck("penalty_type"), [...PENALTY_TYPES]);
	assertEquals(inlineCheck("source_type"), [...PENALTY_SOURCE_TYPES]);
	assertEquals(inlineCheck("status"), [...PENALTY_STATUSES]);
});

test("the writer's leakage mapping is PII_VIOLATION_REASONS", () => {
	const m = /WHEN v_report\.reason IN \(([^)]*)\) THEN 'pii_violation'/.exec(WRITER);
	assert(m, "the writer's pii_violation mapping");
	assertEquals([...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]), [...PII_VIOLATION_REASONS]);
	assertEquals(contentPenaltySource("contact_leakage"), "pii_violation");
	assertEquals(contentPenaltySource("harassment"), "content_report");
});

test("the writer's ceiling fallback is MODERATION_PENALTY_MAX_FALLBACK", () => {
	const severity = /v_max_severity numeric := (\d+);/.exec(WRITER);
	const days = /v_max_days integer := (\d+);/.exec(WRITER);
	assert(severity && days, "the writer's fallbacks");
	assertEquals(
		{ severity: Number(severity[1]), days: Number(days[1]) },
		MODERATION_PENALTY_MAX_FALLBACK,
	);
});

test("the seeded dials parse, cover every reason and sit inside the ceiling", () => {
	const max = ModerationPenaltyMaxSchema.parse(seeded("moderation_penalty_max"));
	const defaults = ModerationPenaltyDefaultsSchema.parse(seeded("moderation_penalty_defaults"));
	assertEquals(Object.keys(defaults).sort(), [...MODERATION_PENALTY_REASONS].sort());
	for (const [reason, d] of Object.entries(defaults)) {
		assert(d.severity <= max.severity, `${reason}: severity ${d.severity} above ${max.severity}`);
		assert(d.days === null || d.days <= max.days, `${reason}: ${d.days} days above ${max.days}`);
	}
	assertEquals(
		Object.entries(defaults).filter(([, d]) => d.days === null).map(([r]) => r),
		["child_safety"],
	);
});
