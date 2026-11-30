import type { SupabaseClient } from "supabaseClient";
import { messageDeltaFor, type MessageReaction } from "@projective/types/projects";
import {
	canonicalStamp,
	type MessageChange,
	type ReactionChange,
	SINCE_FIRST_CHANGES_MS,
	SINCE_MAX_MESSAGES,
} from "@projective/types/messaging";

/**
 * live-changes — the messages of one chat that changed IN PLACE after a mark, for the live-update
 * long-poll (`GET /api/messaging/since`; Decision #339 ruling N2). A message changes in place when its
 * author edits it (`edited_at`) or deletes it for everyone (`deleted_at`, a tombstone with an empty
 * body; PROJECTS CH1), and when a reader adds or takes back a reaction to it (PRD-E20); none of these
 * moves the chat's newest message, so the newest-id cursor alone would never carry them to another
 * reader.
 *
 * The mark is an instant at Postgres's own microsecond precision ({@link canonicalStamp}). A change's
 * instant is the later of its two stamps; a reaction change's is its message's row of
 * `comms.message_reaction_changes`, which the reactions' own trigger stamps on every add and removal
 * (a removal deletes its reaction, so only that stamp remembers it). Each stamp is read through its
 * own index (`idx_dm_messages_thread_edited` and its three twins, `idx_message_reaction_changes_chat`,
 * 00004006), which holds only changed rows, so a poll's look costs three index probes however long the
 * chat is.
 *
 * A change whose transaction commits after a later change has already been sent is not seen by this
 * keyset (its stamp sits under the mark); the reader sees it on their next load. The doors' writes are
 * single statements, so this needs two authors changing one chat within the same few milliseconds.
 */

// #region Rows
/** The columns a change needs: what `fn_message_change_result` answers a door with. */
const CHANGE_COLUMNS = "id, body, body_delta, edited_at, deleted_at";

/** One changed row of `comms.dm_messages` or `comms.project_messages`. */
interface ChangedRow {
	id: string;
	body: string;
	body_delta: unknown;
	edited_at: string | null;
	deleted_at: string | null;
}

/** The longest text a change carries (`MessageChange.text` is `max(8000)`). */
const CHANGE_TEXT_MAX = 8000;

/** A changed row as the feed applies it: a tombstone says nothing, an edit carries its new words. */
function changeOf(row: ChangedRow): MessageChange {
	const deleted = row.deleted_at !== null;
	const text = deleted ? "" : row.body.slice(0, CHANGE_TEXT_MAX);
	return {
		id: row.id,
		text,
		delta: deleted ? null : messageDeltaFor(row.body_delta, text),
		editedAt: row.edited_at,
		deleted,
	};
}

/** When a row last changed: the later of its two stamps, canonical; null for an unchanged row. */
function changedAt(row: ChangedRow): string | null {
	const edited = canonicalStamp(row.edited_at);
	const deleted = canonicalStamp(row.deleted_at);
	if (edited && deleted) return edited > deleted ? edited : deleted;
	return edited ?? deleted;
}

/** One `comms.message_reaction_changes` row: a message whose reactions moved, and when. */
interface ReactionStampRow {
	message_id: string;
	changed_at: string;
}

/** One `comms.message_reactions` row, as a bucket fold needs it. */
interface ReactionRow {
	message_id: string;
	user_id: string;
	emoji: string;
}

/**
 * The reaction buckets of each message in `ids`, for `viewerId`: a count per emoji (one row is one
 * person, the table's UNIQUE), `mine` when the viewer is among them. Ordered as the room's page orders
 * them, count descending, then by code point; a message nobody reacts to any more gets an empty list,
 * which is what tells the client to clear its chips.
 */
export function foldReactionBuckets(
	rows: readonly ReactionRow[],
	ids: readonly string[],
	viewerId: string,
): ReactionChange[] {
	const byMessage = new Map<string, Map<string, { count: number; mine: boolean }>>();
	for (const row of rows) {
		const buckets = byMessage.get(row.message_id) ?? new Map();
		const bucket = buckets.get(row.emoji) ?? { count: 0, mine: false };
		bucket.count += 1;
		if (row.user_id === viewerId) bucket.mine = true;
		buckets.set(row.emoji, bucket);
		byMessage.set(row.message_id, buckets);
	}
	return ids.map((id) => {
		const reactions: MessageReaction[] = [...(byMessage.get(id) ?? new Map()).entries()]
			.map(([emoji, b]) => ({ emoji, count: b.count, mine: b.mine }))
			.sort((a, b) => b.count - a.count || (a.emoji < b.emoji ? -1 : a.emoji > b.emoji ? 1 : 0));
		return { id, reactions };
	});
}
// #endregion

// #region Marks
/**
 * The mark a client that names none is read from: {@link SINCE_FIRST_CHANGES_MS} before `now`, so a
 * change made between its page's read and its first poll still reaches it.
 */
export function firstChangeMark(now: number = Date.now()): string {
	return canonicalStamp(new Date(now - SINCE_FIRST_CHANGES_MS).toISOString()) ?? "";
}
// #endregion

// #region Read
/**
 * Which store a chat's messages live in, the column naming the chat, and the `message_table`
 * discriminator the reaction tables carry for it.
 */
export type ChangeStore =
	| { table: "dm_messages"; chat: "thread_id"; messageTable: "comms.dm_messages" }
	| { table: "project_messages"; chat: "channel_id"; messageTable: "comms.project_messages" };

/** The threads' store. */
export const THREAD_CHANGES: ChangeStore = {
	table: "dm_messages",
	chat: "thread_id",
	messageTable: "comms.dm_messages",
};

/** The rooms' store. */
export const ROOM_CHANGES: ChangeStore = {
	table: "project_messages",
	chat: "channel_id",
	messageTable: "comms.project_messages",
};

/** What {@link fetchChangesAfter} answers. */
export interface ChangesAfter {
	changes: MessageChange[];
	reactions: ReactionChange[];
	mark: string;
	truncated: boolean;
}

/** One entry of the merged stream: an edit or delete, or a message whose reactions moved. */
type StreamEntry =
	| { kind: "change"; id: string; at: string; row: ChangedRow }
	| { kind: "reactions"; id: string; at: string };

/**
 * The chat's messages changed after `mark` — edited, deleted, or reacted to — oldest change first, at
 * most {@link SINCE_MAX_MESSAGES} entries across both lists, `truncated` past it, and the mark to read
 * from next (the last entry sent, else `mark` itself). A reaction change carries the message's buckets
 * as they now stand for `viewerId`. `db` is the caller's `comms` client, so RLS decides what they may
 * read. THROWS on a query failure.
 *
 * Three reads side by side, one per stamp, each in its own stamp's order, each one over the cap. The
 * first fifty of their union, by instant, are exactly the fifty earliest changes: a stamp list that
 * came back full holds at least fifty-one rows no later than its own last, so nothing it left unread
 * can come before the fiftieth. Then one read of the kept messages' reactions.
 */
export async function fetchChangesAfter(
	db: SupabaseClient,
	store: ChangeStore,
	chatId: string,
	mark: string,
	viewerId: string,
): Promise<ChangesAfter> {
	const size = SINCE_MAX_MESSAGES;
	const read = (stamp: "edited_at" | "deleted_at") =>
		db
			.from(store.table)
			.select(CHANGE_COLUMNS)
			.eq(store.chat, chatId)
			.gt(stamp, mark)
			.order(stamp, { ascending: true })
			.order("id", { ascending: true })
			.limit(size + 1);
	const readReactions = () =>
		db
			.from("message_reaction_changes")
			.select("message_id, changed_at")
			.eq("message_table", store.messageTable)
			.eq("chat_id", chatId)
			.gt("changed_at", mark)
			.order("changed_at", { ascending: true })
			.order("message_id", { ascending: true })
			.limit(size + 1);
	const [edited, deleted, reacted] = await Promise.all([
		read("edited_at"),
		read("deleted_at"),
		readReactions(),
	]);
	for (const res of [edited, deleted]) {
		if (res.error) throw new Error(`comms.${store.table} read failed: ${res.error.message}`);
	}
	if (reacted.error) {
		throw new Error(`comms.message_reaction_changes read failed: ${reacted.error.message}`);
	}

	let truncated = false;
	const byId = new Map<string, StreamEntry>();
	for (const res of [edited, deleted]) {
		const rows = (res.data ?? []) as unknown as ChangedRow[];
		if (rows.length > size) truncated = true;
		for (const row of rows) {
			const at = changedAt(row);
			if (at && at > mark) byId.set(`change:${row.id}`, { kind: "change", id: row.id, at, row });
		}
	}
	const stamps = (reacted.data ?? []) as unknown as ReactionStampRow[];
	if (stamps.length > size) truncated = true;
	for (const stamp of stamps) {
		const at = canonicalStamp(stamp.changed_at);
		if (at && at > mark) {
			byId.set(`reactions:${stamp.message_id}`, { kind: "reactions", id: stamp.message_id, at });
		}
	}
	const ordered = [...byId.values()].sort((a, b) =>
		a.at !== b.at
			? (a.at < b.at ? -1 : 1)
			: a.id !== b.id
			? (a.id < b.id ? -1 : 1)
			: (a.kind < b.kind ? -1 : 1)
	);
	if (ordered.length > size) truncated = true;
	const kept = ordered.slice(0, size);

	const reactedIds = kept.filter((e) => e.kind === "reactions").map((e) => e.id);
	let reactions: ReactionChange[] = [];
	if (reactedIds.length > 0) {
		const { data, error } = await db
			.from("message_reactions")
			.select("message_id, user_id, emoji")
			.eq("message_table", store.messageTable)
			.in("message_id", reactedIds);
		if (error) throw new Error(`comms.message_reactions read failed: ${error.message}`);
		reactions = foldReactionBuckets((data ?? []) as unknown as ReactionRow[], reactedIds, viewerId);
	}
	return {
		changes: kept.flatMap((e) => e.kind === "change" ? [changeOf(e.row)] : []),
		reactions,
		mark: kept.at(-1)?.at ?? mark,
		truncated,
	};
}
// #endregion
