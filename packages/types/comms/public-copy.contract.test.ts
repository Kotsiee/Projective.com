/**
 * The public-copy floor's words against the categoriser's (T&S P2a, Decision #634).
 *
 * Reads the consolidated migration, never a live database: `security.fn_public_copy_category_words`
 * (00001001) names each category with the same plural noun, in the same pass order, as
 * {@link PII_CATEGORY_NOUNS} and {@link PII_CATEGORIES}, so a public-copy refusal and a send-door
 * refusal describe a detail in the same words.
 */
import { assert, assertEquals } from "@std/assert";
import { readRepoFile } from "../core/table-contract.ts";
import { PII_CATEGORIES, PII_CATEGORY_NOUNS } from "./pii.ts";
import { test } from "@projective/testing";

const SECURITY_SQL = "supabase/migrations/00001001_functions_security_context.sql";
const SECURITY = readRepoFile(SECURITY_SQL).replace(/\r\n/g, "\n");

/** Where a function's definition starts in the migration. */
const definitionOf = (name: string) =>
	SECURITY.indexOf(`CREATE OR REPLACE FUNCTION security.${name}(`);

/** The categoriser's noun for each category, in the given order. */
const nounsOf = (order: string[]) =>
	order.map((c) => PII_CATEGORY_NOUNS[c as keyof typeof PII_CATEGORY_NOUNS]);

/** A `v_name constant text[] := ARRAY[...]` list in the words function, as its string items. */
function constantList(body: string, name: string): string[] {
	const start = body.indexOf(`${name} constant text[] := ARRAY[`);
	assert(start >= 0, `${name} is gone`);
	const list = body.slice(start, body.indexOf("];", start));
	return [...list.matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1].replace(/''/g, "'"));
}

test("security.fn_public_copy_category_words: the categoriser's nouns, in its pass order", () => {
	const start = definitionOf("fn_public_copy_category_words");
	assert(start >= 0, "security.fn_public_copy_category_words is gone");
	const body = SECURITY.slice(start, SECURITY.indexOf("\n$$;", start));
	const order = constantList(body, "v_order");
	assertEquals(order, [...PII_CATEGORIES]);
	assertEquals(constantList(body, "v_words"), nounsOf(order));
});

test("security.fn_public_copy_categories: reports in the same pass order", () => {
	const start = definitionOf("fn_public_copy_categories");
	assert(start >= 0, "security.fn_public_copy_categories is gone");
	const body = SECURITY.slice(start, SECURITY.indexOf("\n$$;", start));
	assertEquals(constantList(body, "v_order"), [...PII_CATEGORIES]);
});
