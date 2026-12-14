/**
 * The reaction set against the migrations it mirrors (COMMS MS5; CAS M16; SEC L7).
 *
 * Reads the consolidated migrations, never a live database: `comms.message_reactions` must refuse
 * every emoji outside {@link REACTION_EMOJI} with one CHECK that lists exactly that set, in order, and
 * its emoji column must carry no other bound that could admit free text. The reaction notice's type
 * must be in the seeded catalog.
 */
import { assert, assertEquals } from "@std/assert";
import { readRepoFile } from "../core/table-contract.ts";
import { isReactionEmoji, REACTION_EMOJI, ReactToMessageSchema } from "./mod.ts";
import { test } from "@projective/testing";

const TABLES = readRepoFile("supabase/migrations/00000016_tables_comms.sql").replace(/\r\n/g, "\n");
const CATALOG = readRepoFile("supabase/migrations/00005010_seed_notification_catalog.sql").replace(
	/\r\n/g,
	"\n",
);

/** The body of `CREATE TABLE comms.message_reactions`, up to its closing `);`. */
function reactionsTable(): string {
	const start = TABLES.indexOf("CREATE TABLE comms.message_reactions");
	assert(start >= 0, "comms.message_reactions is gone");
	return TABLES.slice(start, TABLES.indexOf("\n);", start));
}

test("comms.message_reactions: the emoji CHECK lists exactly REACTION_EMOJI, in order", () => {
	const body = reactionsTable();
	const check = body.match(
		/CONSTRAINT message_reactions_emoji_set CHECK \(\s*emoji = ANY \(ARRAY\[([^\]]+)\]::text\[\]\)\s*\)/,
	);
	assert(
		check,
		"message_reactions_emoji_set is missing or no longer `emoji = ANY (ARRAY[…]::text[])`",
	);
	const listed = [...check[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
	assertEquals(listed, [...REACTION_EMOJI]);
});

test("comms.message_reactions: no other emoji bound remains to admit free text", () => {
	const body = reactionsTable();
	assertEquals(body.includes("char_length(emoji)"), false);
	assertEquals((body.match(/CHECK \(\s*emoji/g) ?? []).length, 1);
});

test("REACTION_EMOJI: six distinct graphemes, and nothing else is one", () => {
	assertEquals(new Set(REACTION_EMOJI).size, REACTION_EMOJI.length);
	for (const emoji of REACTION_EMOJI) assert(isReactionEmoji(emoji), emoji);
	for (const other of ["🙌", "👍🏽", "", "nice", "❤"]) {
		assertEquals(isReactionEmoji(other), false, other);
	}
});

test("ReactToMessageSchema: one chat and one emoji of the set", () => {
	assert(ReactToMessageSchema.safeParse({ conversationId: "cht-abcdefghjk", emoji: "👍" }).success);
	assert(
		ReactToMessageSchema.safeParse({ projectId: "prj-x", channelId: "stg-y", emoji: "✅" }).success,
	);
	assertEquals(
		ReactToMessageSchema.safeParse({ conversationId: "cht-abcdefghjk", emoji: "🙌" }).success,
		false,
	);
	assertEquals(ReactToMessageSchema.safeParse({ emoji: "👍" }).success, false);
	assertEquals(
		ReactToMessageSchema.safeParse({
			conversationId: "c",
			projectId: "p",
			channelId: "x",
			emoji: "👍",
		}).success,
		false,
	);
});

test("the reaction notice's type is in the seeded catalog, in-app only", () => {
	const row = CATALOG.match(/\('message\.reaction',[^\n]*\n/);
	assert(row, "message.reaction is not seeded");
	assert(row[0].includes("ARRAY['in_app']::comms.notification_channel[]"), row[0]);
});
