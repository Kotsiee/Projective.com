/**
 * chain-reaction.parity — `CHAIN_REACTION_DEFAULT` is the column DEFAULT of
 * `projects.project_stages.chain_reaction`, read from the migration that creates the table
 * (`00000015`), and every TypeScript default a stage takes is that constant (Decision #338, ruling
 * P5 (e)). A change to either side fails here before a stage is written with the other's answer.
 */
import { assert, assertEquals } from "@std/assert";
import { BlueprintStageSchema } from "../explore/stored.ts";
import { BoardStageRefSchema } from "./board.ts";
import { blankStage, CHAIN_REACTION_DEFAULT } from "./setup.ts";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";

const TABLES = new URL(
	"../../../supabase/migrations/00000015_tables_projects.sql",
	import.meta.url,
);

// #region The column
/** `project_stages.chain_reaction`'s declared default, parsed from its CREATE TABLE. */
function columnDefault(): boolean {
	const sql = readFileSync(TABLES, "utf8").replace(/\r\n/g, "\n");
	const start = sql.indexOf("CREATE TABLE projects.project_stages (");
	assert(start >= 0, "00000015 no longer creates projects.project_stages");
	const end = sql.indexOf("\n);", start);
	const body = sql.slice(start, end);
	const column = body.match(/^\s*chain_reaction\s+boolean\s+NOT NULL\s+DEFAULT\s+(true|false)\b/im);
	assert(column, "project_stages.chain_reaction is no longer `boolean NOT NULL DEFAULT …`");
	return column[1].toLowerCase() === "true";
}

test("CHAIN_REACTION_DEFAULT is the project_stages.chain_reaction column default", () => {
	assertEquals(CHAIN_REACTION_DEFAULT, columnDefault());
});
// #endregion

// #region Every default a stage takes
test("a blank stage, a board stage and a stored offer stage all default to it", () => {
	assertEquals(blankStage("s1", "Stage 1", 0).chainReaction, CHAIN_REACTION_DEFAULT);
	assertEquals(
		BoardStageRefSchema.shape.chainReaction.parse(undefined),
		CHAIN_REACTION_DEFAULT,
		"a board stage read without the flag",
	);
	assertEquals(
		BlueprintStageSchema.shape.chainReaction.parse(undefined),
		CHAIN_REACTION_DEFAULT,
		"a stored offer stage written before the flag",
	);
});
// #endregion
