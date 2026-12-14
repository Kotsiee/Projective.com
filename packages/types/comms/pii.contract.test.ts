/**
 * The PII filter has two implementations, and the SQL one is the authority. Their agreement is
 * proved by behaviour, not by comparing pattern strings (SEC L9): the shared corpus runs against
 * `maskPii` here and against `comms.mask_pii` through `supabase/probes/pii_corpus.sql`, which is
 * generated from the corpus. These tests read the repository (the `hire.contract.test.ts` technique)
 * so that a corpus or pattern edit cannot land without the probe that checks it in the database.
 */
import { assert, assertEquals } from "@std/assert";
import { PII_CORPUS_PROBE_PATH, renderPiiCorpusProbe } from "./pii-probe.ts";
import { PII_CATEGORIES } from "./pii.ts";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";

const REPO = new URL("../../../", import.meta.url);
const read = (rel: string) => readFileSync(new URL(rel, REPO), "utf8").replace(/\r\n/g, "\n");

const TRIGGERS_SQL = "supabase/migrations/00001840_triggers_comms.sql";
const OPS_TABLES_SQL = "supabase/migrations/00000013_tables_ops.sql";
const COMMUNITY_TABLES_SQL = "supabase/migrations/00000025_tables_community.sql";

test("the committed corpus probe is the generator's output (run `deno task pii:probe`)", () => {
	assertEquals(read(PII_CORPUS_PROBE_PATH), renderPiiCorpusProbe());
});

test("both message tables are masked on insert and edit", () => {
	const triggers = read(TRIGGERS_SQL);
	assert(
		/BEFORE INSERT OR UPDATE OF body, body_delta ON comms\.dm_messages\s+FOR EACH ROW\s+EXECUTE FUNCTION comms\.tg_mask_dm_message_pii\(\)/
			.test(triggers),
		"the DM masking trigger is not wired",
	);
	assert(
		/BEFORE INSERT OR UPDATE OF body, body_delta ON comms\.project_messages\s+FOR EACH ROW\s+EXECUTE FUNCTION comms\.tg_mask_message_pii\(\)/
			.test(triggers),
		"the stage-room masking trigger is not wired",
	);
});

test("every table that records PII categories admits exactly the category enum", () => {
	const list = PII_CATEGORIES.map((c) => `'${c}'`);
	const ops = read(OPS_TABLES_SQL);
	const refusalCheck = ops.match(/CONSTRAINT refusal_counts_category_check CHECK \(([^;]*?)\)\)/)
		?.[1];
	assert(refusalCheck, "ops.refusal_counts has no category CHECK");
	assertEquals([...refusalCheck.matchAll(/'([a-z_]+)'/g)].map((m) => `'${m[1]}'`), list);
	const community = read(COMMUNITY_TABLES_SQL);
	const ideaCheck = community.match(/pii_categories <@ ARRAY\[([^\]]*)\]/)?.[1];
	assert(ideaCheck, "community.feedback_ideas has no category CHECK");
	assertEquals([...ideaCheck.matchAll(/'([a-z_]+)'/g)].map((m) => `'${m[1]}'`), list);
});
