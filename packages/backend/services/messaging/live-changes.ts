import type { SupabaseClient } from "supabaseClient";
import { messageDeltaFor } from "@projective/types/projects";
import {
	canonicalStamp,
	type MessageChange,
	SINCE_FIRST_CHANGES_MS,
	SINCE_MAX_MESSAGES,
} from "@projective/types/messaging";

/**
 * live-changes — the messages of one chat that changed IN PLACE after a mark, for the live-update
 * long-poll (`GET /api/messaging/since`; Decision #339 ruling N2). A message changes in place when its
 * author edits it (`edited_at`) or deletes it for everyone (`deleted_at`, a tombstone with an empty
 * body; PROJECTS CH1); neither moves the chat's newest message, so the newest-id cursor alone would
 * never carry them to another reader.
 *
 * The mark is an instant at Postgres's own microsecond precision ({@link canonicalStamp}), and a
 * change's instant is the later of its two stamps. Each stamp is read through its own partial index
 * (`idx_dm_messages_thread_edited` and its three twins, 00004006), which hold only changed rows, so a
 * poll's look costs two index probes however long the chat is.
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
/** Which store a chat's messages live in, and the column naming the chat. */
export type ChangeStore =
	| { table: "dm_messages"; chat: "thread_id" }
	| { table: "project_messages"; chat: "channel_id" };

/** The threads' store. */
export const THREAD_CHANGES: ChangeStore = { table: "dm_messages", chat: "thread_id" };

/** The rooms' store. */
export const ROOM_CHANGES: ChangeStore = { table: "project_messages", chat: "channel_id" };

/**
 * The chat's messages changed after `mark`, oldest change first, at most {@link SINCE_MAX_MESSAGES},
 * `truncated` past it, and the mark to read from next (the last change sent, else `mark` itself).
 * `db` is the caller's `comms` client, so RLS decides what they may read. THROWS on a query failure.
 *
 * Two reads side by side, one per stamp, each in its own stamp's order, each one over the cap. The
 * first fifty of their union, by instant, are exactly the fifty earliest changes: a stamp list that
 * came back full holds at least fifty-one rows no later than its own last, so nothing it left unread
 * can come before the fiftieth.
 */
export async function fetchChangesAfter(
	db: SupabaseClient,
	store: ChangeStore,
	chatId: string,
	mark: string,
): Promise<{ changes: MessageChange[]; mark: string; truncated: boolean }> {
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
	const [edited, deleted] = await Promise.all([read("edited_at"), read("deleted_at")]);
	for (const res of [edited, deleted]) {
		if (res.error) throw new Error(`comms.${store.table} read failed: ${res.error.message}`);
	}

	let truncated = false;
	const byId = new Map<string, { row: ChangedRow; at: string }>();
	for (const res of [edited, deleted]) {
		const rows = (res.data ?? []) as unknown as ChangedRow[];
		if (rows.length > size) truncated = true;
		for (const row of rows) {
			const at = changedAt(row);
			if (at && at > mark) byId.set(row.id, { row, at });
		}
	}
	const ordered = [...byId.values()].sort((a, b) =>
		a.at === b.at ? (a.row.id < b.row.id ? -1 : 1) : a.at < b.at ? -1 : 1
	);
	if (ordered.length > size) truncated = true;
	const kept = ordered.slice(0, size);
	return {
		changes: kept.map(({ row }) => changeOf(row)),
		mark: kept.at(-1)?.at ?? mark,
		truncated,
	};
}
// #endregion
