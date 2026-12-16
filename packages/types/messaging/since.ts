import { z } from "zod";
import { ChatMessageSchema, MessageReactionSchema } from "../projects/messages.ts";
import { MessageChangeSchema } from "./message-edits.ts";
import { REACTION_EMOJI } from "./reactions.ts";
import { type ChatRef, projectChatRef, threadChatRef } from "./send.ts";

/**
 * messaging.since — the wire of the live-update long-poll, `GET /api/messaging/since` (Decision #339,
 * ruling N2; CAS M6). An open chat asks "anything since what I hold?", naming it in `If-None-Match`.
 * The answer is `200` with what came after ({@link ChatSinceSchema}), or `304` once the server has held
 * the request for {@link SINCE_HOLD_MS} and nothing arrived.
 *
 * Three things move a chat a reader already holds: a NEW message, a message CHANGED in place, edited
 * (`edited_at`) or deleted for everyone (a `deleted_at` tombstone; PROJECTS CH1), and a message whose
 * REACTIONS changed, one added or taken back (`comms.message_reaction_changes`; PRD-E20). The entity tag
 * names them ({@link sinceEtag}): the newest message id the client holds, which is also the forward
 * cursor the pager already uses, then `~` and the change mark, the newest change of either kind the
 * server has sent it. A client that has not been answered yet sends the bare id ({@link messageEtag}),
 * and its first answer names the mark. To the client the tag is opaque: it sends back the last one it
 * was given.
 *
 * A chat is addressed as every conversation surface addresses it ({@link sinceChatRef}): a
 * conversation by its own id (`ref`, a `cht-` ref live), a project room by its project and room
 * (`ref` + `channel`, the pair the project chat's send route takes).
 */

// #region Limits
/**
 * At most this many messages, and this many changes, per answer. Past either the answer is
 * `truncated`: it carries the OLDEST fifty, and its tag names the last of them, so the client's next
 * poll continues from there and nothing between is skipped.
 */
export const SINCE_MAX_MESSAGES = 50;

/** How long the server holds a poll whose client is already up to date before it answers `304`. */
export const SINCE_HOLD_MS = 25_000;

/**
 * The `Retry-After` (seconds) of an answer the server could not hold: without a shared store there is no
 * version to wait on, so it answers at once and the client polls again after this.
 */
export const SINCE_RETRY_AFTER_S = 5;

/**
 * How far back a client's FIRST poll is sent changes from, since it names no mark yet: an edit or a
 * delete made between the page's own read and that poll still reaches it. Re-sending a change the
 * page already drew is harmless, because applying a change is idempotent.
 */
export const SINCE_FIRST_CHANGES_MS = 60_000;
// #endregion

// #region Query
/** `?ref=…[&channel=…]`: the chat a poll names. */
export const ChatSinceQuerySchema = z.object({
	/** A conversation's id (`cht-…`, a `dm-{handle}`, a fixture id), or a project room's project. */
	ref: z.string().min(1).max(120),
	/** The room inside `ref`'s project (`discussion`, `stg-…`, a room id, a `cht-` thread). */
	channel: z.string().min(1).max(120).optional(),
});
export type ChatSinceQuery = z.infer<typeof ChatSinceQuerySchema>;

/** The {@link ChatRef} a poll names: a room of a project when it names a channel, else a thread. */
export function sinceChatRef(query: ChatSinceQuery): ChatRef {
	return query.channel ? projectChatRef(query.ref, query.channel) : threadChatRef(query.ref);
}
// #endregion

// #region Change marks
/**
 * A change mark on the live backend: a Postgres instant at its full microsecond precision, in UTC
 * (`2026-11-27T23:12:01.123456Z`), the form {@link canonicalStamp} writes. On the fixture backend it is
 * the viewer's change sequence (`s12`).
 */
const MARK_RE = /^(?:\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z|s\d{1,12})$/;

/** Whether `mark` is one a server would write. Anything else in a tag is read as no mark at all. */
export function isChangeMark(mark: string): boolean {
	return MARK_RE.test(mark);
}

/**
 * A `timestamptz` as PostgREST returns it (`…:01.12+00:00`, fraction trimmed, any offset) in the one
 * form two instants compare by as strings and a filter can be given back: UTC, six fractional digits,
 * `Z`. A JavaScript `Date` keeps milliseconds only, so the fraction is carried over as written, never
 * re-parsed. `null` for a value that is not an instant.
 */
export function canonicalStamp(value: string | null | undefined): string | null {
	if (!value) return null;
	const match =
		/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}(?::?\d{2})?)$/
			.exec(value.trim());
	if (!match) return null;
	const [, day, time, fraction = "", zone] = match;
	// `+00`, `+0000` and `+00:00` alike; an offset is whole minutes, so it never touches the fraction.
	const offset = zone === "Z"
		? "Z"
		: zone.length === 3
		? `${zone}:00`
		: zone.length === 5
		? `${zone.slice(0, 3)}:${zone.slice(3)}`
		: zone;
	const whole = Date.parse(`${day}T${time}${offset}`);
	if (Number.isNaN(whole)) return null;
	return `${new Date(whole).toISOString().slice(0, 19)}.${fraction.padEnd(6, "0")}Z`;
}
// #endregion

// #region Entity tags
/** A message id as a poll's strong entity tag: what a client that has not been answered yet sends. */
export function messageEtag(id: string): string {
	return `"${id}"`;
}

/** The longest message id a tag may carry (`ChatMessage.id` is `max(80)`). */
const TAG_ID_MAX = 80;

/** What a chat's tag names: the newest message id (null while the chat is empty) and the mark. */
export interface SinceTag {
	newest: string | null;
	mark: string | null;
}

/** The tag of an answer: `"<newest>~<mark>"`, with `-` for an empty chat's newest. */
export function sinceEtag(tag: SinceTag): string {
	const id = tag.newest ?? "-";
	return tag.mark ? `"${id}~${tag.mark}"` : `"${id}"`;
}

/**
 * What an `If-None-Match` header names: its first entity tag, weak or strong, unquoted, split at `~`.
 * `null` for no header, `*`, an empty tag or one no message id could be — the client then holds no
 * message, and the answer starts from the chat's first. A mark no server writes is dropped, so the
 * client is treated as one that has not been answered yet.
 */
export function parseSinceEtag(header: string | null | undefined): SinceTag | null {
	if (!header) return null;
	const first = header.split(",")[0].trim().replace(/^W\//, "");
	const match = /^"([^"\s~]+)(?:~([^"\s]+))?"$/.exec(first);
	if (!match) return null;
	const [, id, mark] = match;
	if (id.length > TAG_ID_MAX) return null;
	return {
		newest: id === "-" ? null : id,
		mark: mark && isChangeMark(mark) ? mark : null,
	};
}
// #endregion

// #region Answer
/**
 * One message's reactions as they now stand for the viewer, sent because one was added or taken back
 * after the client's mark (PRD-E20). The buckets REPLACE what the client holds; an empty list means
 * nobody is left reacting. A bucket is per emoji, so there are never more than {@link REACTION_EMOJI}.
 */
export const ReactionChangeSchema = z.object({
	id: z.string().min(1).max(80),
	reactions: z.array(MessageReactionSchema).max(REACTION_EMOJI.length),
});
export type ReactionChange = z.infer<typeof ReactionChangeSchema>;

/** The `200` body's data: what moved after the client's tag. */
export const ChatSinceSchema = z.object({
	/** Every message after the client's newest that it may read, oldest first, at most fifty. */
	messages: z.array(ChatMessageSchema).max(SINCE_MAX_MESSAGES),
	/**
	 * Messages edited or deleted since the client's mark, as each now stands, oldest change first, at
	 * most fifty. The client applies those it holds and ignores the rest: a message it has not loaded
	 * is drawn as it now is when it is.
	 */
	changes: z.array(MessageChangeSchema).max(SINCE_MAX_MESSAGES),
	/**
	 * Messages whose reactions changed since the client's mark, each with its buckets as they now
	 * stand, oldest change first. They share the fifty and the mark with `changes`: the two are one
	 * stream, cut at its fiftieth entry. The client redraws those it holds and ignores the rest.
	 */
	reactions: z.array(ReactionChangeSchema).max(SINCE_MAX_MESSAGES),
	/** More came after these; the next poll, from the answer's tag, continues. */
	truncated: z.boolean(),
	/** The newest message id the client now holds; null while the chat is empty. */
	newest: z.string().min(1).max(TAG_ID_MAX).nullable(),
	/** The change mark the answer's tag carries; null on the fixture backend before any change. */
	mark: z.string().refine(isChangeMark).nullable(),
});
export type ChatSince = z.infer<typeof ChatSinceSchema>;
// #endregion
