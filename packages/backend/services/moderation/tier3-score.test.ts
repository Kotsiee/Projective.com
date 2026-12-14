import { assert, assertEquals } from "@std/assert";
import {
	AdHocRecognizerSchema,
	AnalyzeRequestSchema,
	PII_RECOGNIZERS,
	PJ_ENTITIES,
	TIER3_ENTITIES,
	tier3AnalyzeRequest,
	uncompilablePatterns,
} from "@projective/types/comms/pii-recognizers";
import { DEFAULT_TIER3_CATEGORY_WEIGHTS, Tier3CategoryWeightsSchema } from "@projective/types/ops";
import { crossingResults, fragmentJoin, leakageOf, messagesUnder } from "./tier3-score.ts";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";

// #region The recognisers
test("recognisers — six, one per Projective entity, each a valid ad hoc recogniser", () => {
	assertEquals(PII_RECOGNIZERS.map((r) => r.supported_entity), [...PJ_ENTITIES]);
	for (const r of PII_RECOGNIZERS) assert(AdHocRecognizerSchema.safeParse(r).success, r.name);
});

test("recognisers — every pattern compiles with Presidio's flags", () => {
	assertEquals(uncompilablePatterns(), []);
	assertEquals(
		uncompilablePatterns([{
			name: "bad",
			supported_language: "en",
			supported_entity: "PJ_BAD",
			patterns: [{ name: "open", regex: "(unclosed", score: 0.5 }],
		}]),
		["bad/open"],
	);
});

test("the analyzer request — every entity, the recognisers, the corpus threshold, and no decision process", () => {
	const request = tier3AnalyzeRequest("call me");
	assert(AnalyzeRequestSchema.safeParse(request).success);
	assertEquals(request.entities, [...TIER3_ENTITIES]);
	assertEquals(request.score_threshold, 0.35);
	assertEquals(request.language, "en");
	assertEquals("return_decision_process" in request, false);
});

test("the seeded weights name every entity, from 0 to 1", () => {
	assert(Tier3CategoryWeightsSchema.safeParse(DEFAULT_TIER3_CATEGORY_WEIGHTS).success);
	assertEquals(Object.keys(DEFAULT_TIER3_CATEGORY_WEIGHTS).sort(), [...TIER3_ENTITIES].sort());
	assertEquals(Tier3CategoryWeightsSchema.safeParse({ SOMETHING_ELSE: 1 }).success, false);
	assertEquals(Tier3CategoryWeightsSchema.safeParse({ URL: 2 }).success, false);
});

test("the seeded weights and dials are 00005001's, key for key", () => {
	const seed = readFileSync(
		new URL("../../../../supabase/migrations/00005001_seed_platform_params.sql", import.meta.url),
		"utf8",
	).replaceAll("\r\n", "\n");
	const at = seed.indexOf("('moderation_tier3_category_weights', '");
	assert(at >= 0, "moderation_tier3_category_weights is seeded");
	const json = seed.slice(
		at + "('moderation_tier3_category_weights', '".length,
		seed.indexOf("'::jsonb", at),
	);
	assertEquals(JSON.parse(json), DEFAULT_TIER3_CATEGORY_WEIGHTS);
	assert(seed.includes("('moderation_tier3_review_threshold', '0.65'::jsonb,"));
	assert(
		seed.includes(`('moderation_fragment_window', '{"minutes": 5, "max_messages": 8}'::jsonb,`),
	);
});
// #endregion

// #region Leakage
test("leakage — the highest score times its weight; an unweighted entity counts for nothing", () => {
	const l = leakageOf([
		{ entity_type: "URL", start: 0, end: 5, score: 0.9 },
		{ entity_type: "PHONE_NUMBER", start: 6, end: 17, score: 0.4 },
		{ entity_type: "PHONE_NUMBER", start: 20, end: 31, score: 0.75 },
		{ entity_type: "PERSON", start: 0, end: 3, score: 1 },
	], DEFAULT_TIER3_CATEGORY_WEIGHTS);
	assertEquals(l.leakage, 0.75);
	assertEquals(l.categories, ["PHONE_NUMBER", "URL"]);
	assertEquals(l.scores, { PHONE_NUMBER: 0.75, URL: 0.9 });
});

test("leakage — a bare phone number with no context (0.4) stays under the 0.65 threshold", () => {
	const l = leakageOf(
		[{ entity_type: "PHONE_NUMBER", start: 0, end: 11, score: 0.4 }],
		DEFAULT_TIER3_CATEGORY_WEIGHTS,
	);
	assert(l.leakage < 0.65);
	assertEquals(leakageOf([], DEFAULT_TIER3_CATEGORY_WEIGHTS), {
		leakage: 0,
		categories: [],
		scores: {},
	});
});
// #endregion

// #region The fragmentation window
test("the join — a number split across messages reads whole, after its context words", () => {
	const join = fragmentJoin(["my number is", "07700", "900", "123"]);
	assertEquals(join.text, "my number is 07700900123");
	const span = { entity_type: "PHONE_NUMBER", start: 13, end: 24, score: 0.75 };
	assertEquals(messagesUnder(span, join), [1, 2, 3]);
	assertEquals(crossingResults([span], join, 3), [span]);
});

test("the join — separators inside a digit fragment go; a leading plus stays", () => {
	assertEquals(
		fragmentJoin(["text me", "+44 7700", "- 900 -", "1 2 3"]).text,
		"text me +447700900123",
	);
});

test("the join — an address split at its @ and its dot rejoins", () => {
	assertEquals(fragmentJoin(["hannah", "@gmail", ".com"]).text, "hannah@gmail.com");
	assertEquals(
		fragmentJoin(["write to", "hannah", "at gmail dot com"]).text,
		"write to hannah at gmail dot com",
	);
});

test("the join — line breaks read as spaces and empty messages leave no trace", () => {
	const join = fragmentJoin(["see you\nat noon", "", "thanks"]);
	assertEquals(join.text, "see you at noon thanks");
	assertEquals(join.owner.filter((o) => o === 1).length, 0);
	assertEquals(join.owner.length, [...join.text].length);
});

test("crossing — a finding inside one message, or one the subject is not part of, is not the window's", () => {
	const join = fragmentJoin(["call 07700 900123", "ok", "thanks"]);
	const inside = { entity_type: "PHONE_NUMBER", start: 5, end: 17, score: 0.75 };
	assertEquals(messagesUnder(inside, join), [0]);
	assertEquals(crossingResults([inside], join, 2), []);
	const early = fragmentJoin(["07700", "900123", "thanks"]);
	const split = { entity_type: "PHONE_NUMBER", start: 0, end: 11, score: 0.75 };
	assertEquals(messagesUnder(split, early), [0, 1]);
	assertEquals(crossingResults([split], early, 2), []);
	assertEquals(crossingResults([split], early, 1), [split]);
});

test("the join counts code points, as Presidio's offsets do", () => {
	const join = fragmentJoin(["🙂 my number is", "0770", "0900123"]);
	const chars = [...join.text];
	assertEquals(chars.length, join.owner.length);
	const start = chars.indexOf("0");
	assertEquals(
		messagesUnder({ entity_type: "PJ_PHONE_DIGITS", start, end: start + 11, score: 0.75 }, join),
		[1, 2],
	);
});
// #endregion
