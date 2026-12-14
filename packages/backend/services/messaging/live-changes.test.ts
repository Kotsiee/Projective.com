import { assertEquals, assertRejects } from "@std/assert";
import type { SupabaseClient } from "supabaseClient";
import { SINCE_MAX_MESSAGES } from "@projective/types/messaging";
import {
	fetchChangesAfter,
	foldReactionBuckets,
	ROOM_CHANGES,
	THREAD_CHANGES,
} from "./live-changes.ts";
import { test } from "@projective/testing";

/**
 * live-changes — the long-poll's in-place changes (Decision #339 ruling N2): edits and tombstones,
 * and since PRD-E20 the messages whose reactions were added or taken back, one stream under one mark.
 */

// #region Fake client
type Row = Record<string, unknown>;
interface Read {
	table: string;
	eq: [string, unknown][];
	gt: [string, string][];
	in: [string, unknown[]][];
}

/**
 * A `comms` client over in-memory tables: `eq`, `gt` and `in` filter, `order` sorts, `limit` cuts, the
 * way PostgREST would. Every read is recorded, so a test can say what was asked.
 */
function fakeDb(tables: Record<string, Row[]>, failing: string[] = []) {
	const reads: Read[] = [];
	const db = {
		from(table: string) {
			const read: Read = { table, eq: [], gt: [], in: [] };
			reads.push(read);
			const sorts: string[] = [];
			let limit = Infinity;
			const builder = {
				select: () => builder,
				eq(col: string, value: unknown) {
					read.eq.push([col, value]);
					return builder;
				},
				gt(col: string, value: string) {
					read.gt.push([col, value]);
					return builder;
				},
				in(col: string, values: unknown[]) {
					read.in.push([col, values]);
					return builder;
				},
				order(col: string) {
					sorts.push(col);
					return builder;
				},
				limit(n: number) {
					limit = n;
					return builder;
				},
				then(resolve: (r: { data: Row[] | null; error: { message: string } | null }) => void) {
					if (failing.includes(table)) return resolve({ data: null, error: { message: "boom" } });
					const rows = (tables[table] ?? [])
						.filter((r) => read.eq.every(([c, v]) => r[c] === v))
						.filter((r) => read.gt.every(([c, v]) => r[c] !== null && String(r[c]) > v))
						.filter((r) => read.in.every(([c, vs]) => vs.includes(r[c])))
						.sort((a, b) => {
							for (const c of sorts) {
								const x = String(a[c]);
								const y = String(b[c]);
								if (x !== y) return x < y ? -1 : 1;
							}
							return 0;
						});
					resolve({ data: rows.slice(0, limit), error: null });
				},
			};
			return builder;
		},
	};
	return { db: db as unknown as SupabaseClient, reads };
}

const THREAD = "thread-1";
const ME = "viewer";
const MARK = "2026-11-30T10:00:00.000000Z";
const at = (s: number) => `2026-11-30T10:00:${String(s).padStart(2, "0")}.000000+00:00`;

function message(id: string, edited: number | null, deleted: number | null = null): Row {
	return {
		id,
		thread_id: THREAD,
		body: deleted === null ? `words of ${id}` : "",
		body_delta: null,
		edited_at: edited === null ? null : at(edited),
		deleted_at: deleted === null ? null : at(deleted),
	};
}
// #endregion

test("fetchChangesAfter: edits, tombstones and reaction changes are one stream, oldest first, under one mark", async () => {
	const { db, reads } = fakeDb({
		dm_messages: [message("m1", 3), message("m2", null, 5), message("old", null)],
		message_reaction_changes: [
			{ message_table: "comms.dm_messages", chat_id: THREAD, message_id: "m3", changed_at: at(4) },
			{ message_table: "comms.dm_messages", chat_id: THREAD, message_id: "m1", changed_at: at(7) },
			{
				message_table: "comms.dm_messages",
				chat_id: "elsewhere",
				message_id: "x",
				changed_at: at(8),
			},
			{
				message_table: "comms.dm_messages",
				chat_id: THREAD,
				message_id: "before",
				changed_at: "2026-11-30T09:00:00.000000+00:00",
			},
		],
		message_reactions: [
			{ message_table: "comms.dm_messages", message_id: "m3", user_id: "someone", emoji: "👍" },
			{ message_table: "comms.dm_messages", message_id: "m3", user_id: ME, emoji: "👍" },
			{ message_table: "comms.dm_messages", message_id: "m3", user_id: "someone", emoji: "🎉" },
			{ message_table: "comms.project_messages", message_id: "m1", user_id: ME, emoji: "👀" },
		],
	});
	const out = await fetchChangesAfter(db, THREAD_CHANGES, THREAD, MARK, ME);

	assertEquals(out.changes.map((c) => [c.id, c.deleted]), [["m1", false], ["m2", true]]);
	assertEquals(out.reactions, [
		{
			id: "m3",
			reactions: [{ emoji: "👍", count: 2, mine: true }, { emoji: "🎉", count: 1, mine: false }],
		},
		// m1's last reaction was taken back: nothing is left, and the empty list says so. A reaction on
		// a room message of the same id is another store's, never counted here.
		{ id: "m1", reactions: [] },
	]);
	assertEquals(
		out.mark,
		"2026-11-30T10:00:07.000000Z",
		"the mark is the last entry sent, of either kind",
	);
	assertEquals(out.truncated, false);

	const stamps = reads.find((r) => r.table === "message_reaction_changes");
	assertEquals(stamps?.eq, [["message_table", "comms.dm_messages"], ["chat_id", THREAD]]);
	assertEquals(stamps?.gt, [["changed_at", MARK]]);
});

test("fetchChangesAfter: nothing reacted to reads no reactions; a room asks by its own discriminator", async () => {
	const { db, reads } = fakeDb({
		project_messages: [{ ...message("p1", 2), channel_id: "room-1" }],
		message_reaction_changes: [],
	});
	const out = await fetchChangesAfter(db, ROOM_CHANGES, "room-1", MARK, ME);
	assertEquals(out.reactions, []);
	assertEquals(out.changes.map((c) => c.id), ["p1"]);
	assertEquals(
		reads.some((r) => r.table === "message_reactions"),
		false,
		"no bucket read without a stamp",
	);
	assertEquals(
		reads.find((r) => r.table === "message_reaction_changes")?.eq[0],
		["message_table", "comms.project_messages"],
	);
});

test("fetchChangesAfter: the two lists share the fifty; past it the answer is truncated at the fiftieth entry", async () => {
	const stamps = Array.from({ length: SINCE_MAX_MESSAGES }, (_, i) => ({
		message_table: "comms.dm_messages",
		chat_id: THREAD,
		message_id: `r${String(i).padStart(2, "0")}`,
		changed_at: at(10 + (i % 40)),
	}));
	const { db } = fakeDb({
		dm_messages: [message("first", 1), message("last", 59)],
		message_reaction_changes: stamps,
		message_reactions: [],
	});
	const out = await fetchChangesAfter(db, THREAD_CHANGES, THREAD, MARK, ME);
	assertEquals(out.changes.length + out.reactions.length, SINCE_MAX_MESSAGES);
	assertEquals(out.changes.map((c) => c.id), ["first"], "the later edit waits for the next poll");
	assertEquals(out.truncated, true);
});

test("fetchChangesAfter: a failed stamp or bucket read throws, so the poll fails rather than skipping", async () => {
	const stamped = {
		message_reaction_changes: [
			{ message_table: "comms.dm_messages", chat_id: THREAD, message_id: "m1", changed_at: at(3) },
		],
	};
	await assertRejects(
		() =>
			fetchChangesAfter(
				fakeDb(stamped, ["message_reaction_changes"]).db,
				THREAD_CHANGES,
				THREAD,
				MARK,
				ME,
			),
		Error,
		"message_reaction_changes",
	);
	await assertRejects(
		() =>
			fetchChangesAfter(
				fakeDb(stamped, ["message_reactions"]).db,
				THREAD_CHANGES,
				THREAD,
				MARK,
				ME,
			),
		Error,
		"message_reactions",
	);
});

test("foldReactionBuckets: one bucket per emoji, the viewer's marked, count first then code point", () => {
	const rows = [
		{ message_id: "a", user_id: "x", emoji: "✅" },
		{ message_id: "a", user_id: ME, emoji: "🎉" },
		{ message_id: "a", user_id: "y", emoji: "🎉" },
		{ message_id: "a", user_id: "y", emoji: "👀" },
	];
	assertEquals(foldReactionBuckets(rows, ["a", "b"], ME), [
		{
			id: "a",
			reactions: [
				{ emoji: "🎉", count: 2, mine: true },
				{ emoji: "✅", count: 1, mine: false },
				{ emoji: "👀", count: 1, mine: false },
			],
		},
		{ id: "b", reactions: [] },
	]);
});
