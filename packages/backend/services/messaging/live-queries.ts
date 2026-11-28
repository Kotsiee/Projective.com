import type { SupabaseClient } from "supabaseClient";
import { getUserClient } from "../../core/supabase.ts";
import { fetchPartyRows, partyRowsWithAvatars } from "../profile/party-cards.ts";
import { fetchPublicMedia, mediaUrl } from "../files/public-media.ts";
import type { ReadActor } from "../read-actor.ts";
import {
	compactActivityLabel,
	ConversationKind,
	type ConversationRelation,
	type ConversationSummary,
	InboxFolder,
	InboxTailRowSchema,
} from "@projective/types/messaging";
import {
	type ChatMessage,
	messageDeltaFor,
	type MessageEditRules,
	type MessagePage,
} from "@projective/types/projects";
import { tombstoneOf } from "@projective/types/messaging";
import { replyFromRow } from "../projects/message-replies.ts";
import type { MessageMedia } from "../projects/message-attachments.ts";
import { UUID_RE } from "../projects/live-support.ts";

/**
 * live-queries — the RLS-scoped Postgres read path for the global inbox (`/messages`).
 *
 * Every query runs under the caller's own JWT via {@link getUserClient} on the `comms` schema
 * profile, which `supabase/config.toml` exposes. Nothing here uses the service-role client.
 *
 * ## Read this before trusting anything this module returns
 *
 * Three properties of the schema shape everything below, and two of them are defects in the
 * database rather than in this code:
 *
 * 1. **The DM stack was default-denied.** `comms.dm_threads`, `dm_participants`, `dm_messages`,
 *    `channel_files` and `project_channel_participants` had RLS ENABLED and ZERO policies, which as
 *    `authenticated` returns `200 []` — never an error, never a hint. This module is unusable
 *    without the SELECT policies added to `00002012_policies_comms.sql` alongside it; if those are
 *    reverted, every function here silently returns an empty inbox for a user who has one.
 *
 * 2. **There is no monotonic column to page on.** Every messaging PK is `uuid DEFAULT
 *    gen_random_uuid()` — v4, random, NOT time-ordered — and there is no `seq`, no identity and no
 *    ordinal on any `comms` table. So the keyset predicate has to order on the `(created_at, id)`
 *    pair. The CURSOR is still just the row id — see the Cursors region for why encoding the instant
 *    into it truncated `timestamptz` to milliseconds and silently skipped every message sharing the
 *    boundary millisecond.
 *
 * 3. **`dm_threads` carries only its newest message.** The thread summary (`last_message_at`,
 *    `last_message_id`, moved by `comms.tg_dm_thread_summary`) dates the thread; the preview comes
 *    from `comms.inbox_tails`, which reads every listed thread's newest message in ONE round trip
 *    (RED D-04). There is no `message_count`, and no column anywhere for `relation`,
 *    `productId`/`productName` or `entityId`/`entityName`; those are returned as their neutral
 *    values rather than being invented. See {@link toConversationSummary}.
 *
 * ## A conversation is addressed by its `cht-` ref
 *
 * `ConversationSummary.id` is the thread's `cht-…` ref (`comms.dm_threads.ref`, Decision #339 ruling
 * N1), the opaque address every `/messages` route, link and per-conversation API call names it by —
 * the project's Private Messages group included, whose `chatId` is the same ref, so a DM opened inside
 * a project and from the inbox are one record. The thread's uuid stays an internal key: it never
 * routes (Decision #88).
 */

// #region Constants

/** Page size when the caller does not ask for one. */
const DEFAULT_PAGE = 30;

/** Hard ceiling on a page, so a hostile `limit` cannot ask for the whole table. */
const MAX_PAGE = 100;

/** `ConversationSummary.preview` is `max(200)`; the column is unbounded `text`. */
const PREVIEW_MAX = 200;

/**
 * `ChatMessage.text` is `max(8000)` — the send schemas' own cap — and the column is unbounded `text`.
 * The SAME bound governs what a send stores and what a read returns: it used to be 4000 on both
 * here while the send schema accepted 8000, so a long DM was silently cut to its first 4000
 * characters on the way INTO the database.
 */
export const MESSAGE_TEXT_MAX = 8000;

/**
 * The polymorphic discriminator for a DM message.
 *
 * Named once because `comms` carries TWO vocabularies for the same idea: the interaction tables
 * (`message_attachments`, `message_reactions`, `message_pins`, `message_favorites`) use the
 * schema-qualified `'comms.dm_messages'`, while `comms.channel_files` uses the bare `'dm'`. Matching
 * the wrong one returns no rows rather than erroring.
 */
const DM_MESSAGE_TABLE = "comms.dm_messages";

/** `MessagePage.pinned` is `.max(3)` and THROWS rather than truncating. */
const MAX_PINNED = 3;

// #endregion

// #region Row shapes

/** One `comms.dm_threads` row. */
interface ThreadRow {
	id: string;
	kind: string;
	title: string | null;
	/** A group's own photo (`comms.set_group_photo`); null for a DM and for a group with none. */
	photo_file_id: string | null;
	created_by_user_id: string;
	created_at: string;
	/** An entity channel's owner kind (`team` · `business`); null on every other kind. */
	owner_type?: string | null;
	/** An entity channel's owning team or business id; null on every other kind. */
	owner_entity_id?: string | null;
	/** An entity channel's name (`general`); null on every other kind. */
	slug?: string | null;
	/** The conversation's `cht-` address (Decision #339 ruling N1) — what `ConversationSummary.id` is. */
	ref: string;
	/**
	 * The thread summary: its newest message, both null while it holds none. The thread's, not the
	 * viewer's, so for a group newcomer it can name a message the read policy hides from them
	 * (PRD-C33).
	 */
	last_message_at?: string | null;
	last_message_id?: string | null;
}

const THREAD_COLUMNS =
	"id, ref, kind, title, photo_file_id, created_by_user_id, created_at, owner_type, owner_entity_id, slug, last_message_at, last_message_id";

/** `comms.inbox_tails` reads the first 200 ids it is given (00001300); a longer list is chunked. */
const INBOX_TAILS_MAX_IDS = 200;

/** One `comms.dm_participants` row — where all per-viewer conversation state lives. */
interface ParticipantRow {
	thread_id: string;
	user_id: string;
	last_read_at: string | null;
	is_starred: boolean;
	/** Derived in the table from `inbox_folder`; read for the readers that still ask it. */
	is_archived: boolean;
	inbox_folder: string;
	is_muted: boolean;
	deleted_at: string | null;
}

const PARTICIPANT_COLUMNS =
	"thread_id, user_id, last_read_at, is_starred, is_archived, inbox_folder, is_muted, deleted_at";

/**
 * One row of `comms.dm_thread_roster()` — identity only.
 *
 * Deliberately NOT `ParticipantRow`: the roster function returns three columns and none of them is
 * per-viewer state, which is the whole point of reading through it rather than through the table.
 */
interface RosterRow {
	thread_id: string;
	user_id: string;
	joined_at: string;
}

/**
 * One `comms.dm_messages` row as the inbox TAIL reads it — the preview and the count, never a bubble.
 *
 * Kept narrower than {@link DmMessageRow} on purpose: it is the shape `comms.inbox_tails` answers on
 * every inbox render, and a Delta is the one column on the row that can be larger than the body
 * itself, for a preview that renders plain text either way.
 */
export interface DmTailRow {
	id: string;
	thread_id: string;
	sender_user_id: string;
	body: string;
	has_attachments: boolean;
	is_audio: boolean;
	created_at: string;
	deleted_at: string | null;
}

/** The columns of {@link DmTailRow}. */
const DM_TAIL_COLUMNS =
	"id, thread_id, sender_user_id, body, has_attachments, is_audio, created_at, deleted_at";

/**
 * One `comms.dm_messages` row as a BUBBLE needs it: the tail's columns plus the formatting and the
 * reply reference. Also every column a reply quote needs (`ReplyOriginalRow`), so a message on the
 * page can be the original of a reply on the same page without a second read.
 */
export interface DmMessageRow extends DmTailRow {
	/** Raw `jsonb`; it reaches a bubble only through `messageDeltaFor`, which parses it. */
	body_delta: unknown;
	reply_to_id: string | null;
	/** The quote move a quote door posted this message for (Decision #522); absent on older reads. */
	quote_event_id?: string | null;
	/** Stamped by `comms.edit_message` (PROJECTS CH1); absent on older reads. */
	edited_at?: string | null;
}

/** The columns of {@link DmMessageRow} — every read and write-back that builds a bubble selects these. */
export const DM_MESSAGE_COLUMNS =
	`${DM_TAIL_COLUMNS}, body_delta, reply_to_id, quote_event_id, edited_at`;

/**
 * The originals a set of replies quotes, by id. A miss — withheld, gone, or never read — renders the
 * reply's quote as unavailable.
 */
export type ReplyOriginals = ReadonlyMap<string, DmMessageRow>;

/** No attachments: a page whose messages carry none, and the degraded path. */
const NO_ATTACHMENTS: ReadonlyMap<string, MessageMedia> = new Map();

/** No originals: a page with no replies, and the degraded path. */
export const NO_ORIGINALS: ReplyOriginals = new Map();

/** One `comms.message_reactions` row. */
interface ReactionRow {
	message_id: string;
	user_id: string;
	emoji: string;
}

/** An `org.users_public` row. Column names verified against `00000011_tables_org.sql`. */
export interface PartyRow {
	user_id: string;
	username: string;
	first_name: string | null;
	last_name: string | null;
	/** The photo's `sm` rendition, when read through `org.get_party_cards`; else absent. */
	avatar?: string | null;
}

// #endregion

// #region Cursors

/**
 * The page cursor is the MESSAGE ID, verbatim.
 *
 * An earlier version encoded `(created_at, id)` as base64url with the instant as epoch MILLIS, to
 * make the keyset predicate self-contained. That silently loses precision: `created_at` is
 * `timestamptz`, which Postgres stores to the MICROSECOND, and `Date.parse` / `new Date(ms)` round
 * to the millisecond. The predicate then compares a truncated `.789Z` against a stored `.789432`,
 * so `created_at = cursor` matches nothing and the `AND id < …` tie-break — the entire reason the
 * id was in the cursor — can never fire. Every message sharing the boundary millisecond with the
 * page edge is skipped, permanently and silently. That is exactly the tie the docblock claimed to
 * be handling.
 *
 * So the cursor names the row and the server reads its real timestamp back at full precision
 * ({@link resolveCursorRow}). A uuid is already URL-safe and 36 characters, comfortably inside
 * `max(80)`, so it needs no encoding — and it matches the fixture pager's own convention, where the
 * cursor is a raw row id.
 *
 * The cost is one extra round trip per page. That is the right trade against a paging bug that
 * loses messages and leaves no trace.
 */
export type MessagingCursor = string;

/** The `(created_at, id)` pair a keyset predicate needs, read back from the cursor's own row. */
interface CursorAnchor {
	createdAt: string;
	id: string;
}

// #endregion

// #region Formatting

/**
 * Pre-format an activity label, in UTC.
 *
 * UTC is not laziness — it is the same rule the fixtures follow, with the same reason written on
 * them: the label is produced on the server and rendered on the client, and any timezone-dependent
 * formatting makes those two disagree on the first render. `ConversationSummary.lastActivityLabel`
 * is `max(24)`, which every branch here satisfies.
 */
export function activityLabel(iso: string, now: number): string {
	const at = Date.parse(iso);
	if (Number.isNaN(at)) return "";
	const days = Math.floor((now - at) / 86_400_000);
	const d = new Date(at);
	const hh = d.getUTCHours();
	const mm = String(d.getUTCMinutes()).padStart(2, "0");
	const suffix = hh < 12 ? "AM" : "PM";
	const h12 = hh % 12 === 0 ? 12 : hh % 12;
	if (days <= 0) return `${h12}:${mm} ${suffix}`;
	if (days === 1) return "Yesterday";
	const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
	const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
	if (days < 7) return WD[d.getUTCDay()];
	return `${WD[d.getUTCDay()]}, ${MO[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

/**
 * Clamp a string to a Zod `.max()` bound.
 *
 * Called on every free-text column that reaches a bounded field. This is not defensive style: the
 * columns are unbounded `text` and the schemas throw rather than truncate, so a single long message
 * body would 500 the whole conversation read. Truncation happens HERE, at the boundary, rather than
 * in each caller, so a new consumer cannot forget it.
 */
export function clamp(value: string | null | undefined, max: number): string {
	if (!value) return "";
	return value.length <= max ? value : value.slice(0, max);
}

/** A display name from a party row, honouring `min(1)` on every name field in these schemas. */
export function partyName(row: PartyRow | undefined): string {
	if (!row) return "Unknown";
	const composed = [row.first_name, row.last_name]
		.map((p) => p?.trim() ?? "")
		.filter((p) => p.length > 0)
		.join(" ");
	return composed || row.username.trim() || "Unknown";
}

// #endregion

// #region Clients

/** An RLS-scoped client on the `comms` schema profile. */
export function commsClient(actor: ReadActor & { accessToken: string }): SupabaseClient {
	return getUserClient(actor.accessToken).schema("comms") as unknown as SupabaseClient;
}

/** An RLS-scoped client on the `org` schema profile. */
export function orgClient(actor: ReadActor & { accessToken: string }): SupabaseClient {
	return getUserClient(actor.accessToken).schema("org") as unknown as SupabaseClient;
}

/** Resolve display parties for a set of user ids; a miss degrades to the "Unknown" placeholder. */
export async function fetchParties(
	actor: ReadActor & { accessToken: string },
	userIds: readonly string[],
): Promise<Map<string, PartyRow>> {
	const out = new Map<string, PartyRow>();
	const unique = [...new Set(userIds)].filter((id) => id.length > 0);
	if (unique.length === 0) return out;
	const cards = await fetchPartyRows(getUserClient(actor.accessToken), unique);
	if (cards) return partyRowsWithAvatars(cards);
	const { data, error } = await orgClient(actor)
		.from("users_public")
		.select("user_id, username, first_name, last_name")
		.in("user_id", unique);
	if (error) return out;
	for (const row of (data ?? []) as PartyRow[]) out.set(row.user_id, row);
	return out;
}

// #endregion

// #region Mapping

/** Everything {@link toConversationSummary} needs that a thread row does not carry. */
export interface ConversationContext {
	/** The viewer's own participant row — the source of every per-viewer flag. */
	viewer: ParticipantRow | undefined;
	/** The other participants' user ids. */
	otherIds: readonly string[];
	/** Display parties by user id. */
	parties: Map<string, PartyRow>;
	/** The newest non-deleted message, if any. */
	last: DmTailRow | undefined;
	/** A floor on the non-deleted messages the thread holds (1 once it has one) — the visibility gate. */
	messageCount: number;
	/** Wall clock for the activity label. */
	now: number;
	/** The viewer's own user id, for the "You: " preview prefix. */
	viewerId: string;
	/** The group's photo URL, resolved from `photo_file_id` (absent → no photo). */
	photoUrl?: string | null;
	/**
	 * When the viewer was added, set only for a group whose every message predates them (PRD-C33):
	 * they read none of it, so the row's activity is the moment they joined, not the group's start.
	 */
	addedAt?: string;
}

/**
 * Map a thread onto the inbox row projection.
 *
 * Four required fields have no live source and are returned neutral rather than guessed:
 * `relation` is pinned to `"dm"` (the member that means "a plain person-to-person thread with no
 * engagement context" — the only one that is TRUE of a row we have no engagement evidence for),
 * and `productId`/`productName`/`entityId`/`entityName` are `null`. `comms.dm_messages` does carry
 * `project_id` and `service_id`, but both are FK-less and sit on the MESSAGE rather than the thread,
 * so deriving a thread-level relation from them would mean "this conversation is about the service
 * someone mentioned once".
 *
 * Participants carry their photo as `org.get_party_cards` resolved it. A DM's own `avatar` is the
 * counterparty's photo; a group has no single face, so it stays `null` and draws its initials.
 */
export function toConversationSummary(
	row: ThreadRow,
	ctx: ConversationContext,
): ConversationSummary {
	const kind: ConversationKind = ConversationKind.catch("dm").parse(row.kind);
	const channel = kind === "entity_channel";

	const others = ctx.otherIds.map((id) => ({
		id,
		name: partyName(ctx.parties.get(id)),
		avatar: ctx.parties.get(id)?.avatar ?? null,
		handle: ctx.parties.get(id)?.username ?? null,
		roleLabel: null,
		// No presence column exists in either schema. `online` is required, so it is false — the
		// honest reading of "we have no evidence this person is here".
		online: false,
	}));

	const lastAt = ctx.last?.created_at ?? ctx.addedAt ?? row.created_at;
	const readAt = ctx.viewer?.last_read_at;
	// A message with no words previews as what it carries: `comms.send_message` writes `is_audio` and
	// `has_attachments` in the message's own transaction (CAS M15), so a memo or a file-only send
	// never previews as an empty "You:".
	const said = ctx.last
		? ctx.last.body.trim() ||
			(ctx.last.is_audio ? "Voice message" : ctx.last.has_attachments ? "Attachment" : "")
		: "";
	const preview = ctx.last
		? clamp(ctx.last.sender_user_id === ctx.viewerId ? `You: ${said}` : said, PREVIEW_MAX)
		: "";
	const folder = InboxFolder.safeParse(ctx.viewer?.inbox_folder).data ?? "primary";

	return {
		// The address, never the row id: a uuid does not route (Decision #88).
		id: row.ref,
		ref: row.ref,
		kind,
		// An entity channel's one relationship is to its owner; every other thread stays neutral.
		relation: (channel && row.owner_type === "business"
			? "business"
			: channel
			? "team"
			: "dm") as ConversationRelation,
		// A channel is its `#name`; a group its own name; a DM's title is the counterparty, because
		// storing a copy of their name on the thread would go stale the moment they renamed themselves
		// (the column's own comment).
		title: channel
			? `#${clamp(row.slug, 40) || "channel"}`
			: clamp(row.title, 160) || others[0]?.name || "Conversation",
		// A DM is drawn with the counterparty's photo; a group with its OWN photo, when it has one — it
		// has no single face to borrow.
		avatar: kind === "dm"
			? others[0]?.avatar ?? null
			: kind === "group"
			? ctx.photoUrl ?? null
			: null,
		participants: others,
		preview,
		lastActivityLabel: activityLabel(lastAt, ctx.now),
		lastActivityShort: compactActivityLabel(lastAt, ctx.now),
		updatedAt: lastAt,
		lastMessageAt: row.last_message_at ?? null,
		lastMessageId: row.last_message_id ?? null,
		// NULL `last_read_at` means never opened, which is deliberately distinct from "opened and read
		// nothing" — so a thread with any message in it is unread until the watermark exists. The
		// watermark moves when the viewer opens it (`comms.mark_dm_read`); a latest message of their
		// own is never news to them, so it does not make the thread unread.
		unread: ctx.messageCount > 0 &&
			ctx.last?.sender_user_id !== ctx.viewerId &&
			(!readAt || Date.parse(lastAt) > Date.parse(readAt)),
		starred: ctx.viewer?.is_starred ?? false,
		folder,
		archived: folder === "archived",
		muted: ctx.viewer?.is_muted ?? false,
		messageCount: ctx.messageCount,
		serviceId: null,
		serviceName: null,
		productId: null,
		productName: null,
		entityId: channel ? row.owner_entity_id ?? null : null,
		entityName: null,
	};
}

// #endregion

// #region Queries

/**
 * Every conversation the viewer participates in, mapped to the inbox projection.
 *
 * The read is four requests, whatever the number of threads (RED D-04):
 *
 *   1. the viewer's own `dm_participants` rows (which is also the membership filter),
 *   2. the threads they name, with their `cht-` refs and summaries,
 *   3. the identity-only roster for those threads (`comms.dm_thread_roster`),
 *   4. every thread's newest message, through ONE `comms.inbox_tails(ids, 1)` call.
 *
 * Steps 2–4 run together. Step 4 used to be one request per thread — deliberately not one global
 * window, because a window ordered ACROSS threads is filled by whichever conversations are busiest
 * and reports zero for the rest. `inbox_tails` takes each thread's own newest row (a LATERAL per
 * thread, through `dm_threads.last_message_id`), so it has neither cost. It reads the first 200 ids it
 * is given, so a longer inbox is read in 200-id chunks, side by side.
 *
 * Deleted messages never reach a preview: `inbox_tails` skips them, falling back to the thread's
 * newest undeleted message when its summary points at one that was deleted since.
 */
export async function fetchConversations(
	actor: ReadActor & { accessToken: string },
	now: number,
): Promise<ConversationSummary[]> {
	const { summaries, unmeasured, startedByViewer, addedAfterHistory } =
		await fetchParticipatingConversations(actor, now, "inbox");
	// The visibility rule applied at the source, exactly where the fixture path applies it — before
	// any partition, filter or sort. A thread surfaces in a LIST once it holds a message, or at once
	// for the person who STARTED it: they just asked for it, and a conversation that vanished from the
	// lane until they wrote in it read as one that had failed to start. Everyone else it was started
	// with still sees it only when there is something in it, so an empty thread never lands in a
	// stranger's inbox. A thread whose tail could not be READ is exempt: we do not know it is empty,
	// and a transient failure must not silently delete a conversation from someone's inbox. Nor is a
	// group the viewer was added to after its last message empty: it holds messages, just none from
	// their time in it (PRD-C33), so it surfaces at once rather than when somebody next writes.
	return summaries.filter((c) =>
		c.messageCount > 0 || unmeasured.has(c.id) || startedByViewer.has(c.id) ||
		addedAfterHistory.has(c.id)
	);
}

/**
 * The groups whose newest message predates the viewer's own joining: they were added after
 * everything in it was written, so the read policy hands them none of it (PRD-C33, Decision #509)
 * and the tail reads empty, though the thread is not. A founder, and anyone in a DM, an inquiry or a
 * channel, joined before every message their thread holds, so only a group newcomer is ever named.
 *
 * @param threads the threads read, with the thread summary's `last_message_at`.
 * @param joinedAt the viewer's own `joined_at` per thread id (from `comms.dm_thread_roster`).
 */
export function groupsAddedAfterHistory(
	threads: readonly { id: string; kind: string; last_message_at?: string | null }[],
	joinedAt: ReadonlyMap<string, string>,
): Set<string> {
	return new Set(
		threads.filter((t) => {
			const joined = joinedAt.get(t.id);
			return t.kind === "group" && !!t.last_message_at && !!joined &&
				Date.parse(t.last_message_at) < Date.parse(joined);
		}).map((t) => t.id),
	);
}

/**
 * Which threads a participation read covers: `inbox` is the personal inbox, which never lists an entity
 * channel (Decision #306 — those are opened from the workspace console); `any` is every thread the
 * viewer is in, for a read that addresses one thread directly.
 */
type ParticipationScope = "inbox" | "any";

/**
 * Every thread the viewer participates in — or the ONE thread `only` names — mapped to the inbox
 * projection, with NO visibility rule, plus the refs whose preview could not be read.
 * {@link fetchConversations} gates the inbox list on it; {@link fetchConversation} deliberately does
 * not (see there).
 */
async function fetchParticipatingConversations(
	actor: ReadActor & { accessToken: string },
	now: number,
	scope: ParticipationScope,
	only?: string,
): Promise<
	{
		summaries: ConversationSummary[];
		unmeasured: Set<string>;
		startedByViewer: Set<string>;
		addedAfterHistory: Set<string>;
	}
> {
	const db = commsClient(actor);

	// The inbox filters on the thread's kind in the same request (an inner embed), so a member of many
	// channels pays no tail read for rows it would then drop. A single-thread read narrows to the
	// viewer's one participant row (RED D-05).
	let participation = scope === "inbox"
		? db.from("dm_participants")
			.select(`${PARTICIPANT_COLUMNS}, dm_threads!inner(kind)`)
			.eq("user_id", actor.userId)
			.is("deleted_at", null)
			.neq("dm_threads.kind", "entity_channel")
		: db.from("dm_participants")
			.select(PARTICIPANT_COLUMNS)
			.eq("user_id", actor.userId)
			.is("deleted_at", null);
	if (only) participation = participation.eq("thread_id", only);
	const { data: mine, error: mineErr } = await participation;

	if (mineErr) throw new Error(`comms.dm_participants read failed: ${mineErr.message}`);
	const viewerRows = (mine ?? []) as ParticipantRow[];
	if (viewerRows.length === 0) {
		return {
			summaries: [],
			unmeasured: new Set(),
			startedByViewer: new Set(),
			addedAfterHistory: new Set(),
		};
	}

	const threadIds = viewerRows.map((r) => r.thread_id);

	const [threadsRes, rosterRes, tails] = await Promise.all([
		db.from("dm_threads")
			.select(THREAD_COLUMNS)
			.in("id", threadIds),
		// Identity only. The SELECT policy on `comms.dm_participants` is own-row-only precisely so a
		// co-participant's private state (`is_muted`, `is_archived`, `deleted_at`, `last_read_at`)
		// cannot be read; this definer function answers the roster question without it.
		db.rpc("dm_thread_roster", { p_thread_ids: threadIds }),
		fetchInboxTails(db, threadIds),
	]);

	if (threadsRes.error) {
		throw new Error(`comms.dm_threads read failed: ${threadsRes.error.message}`);
	}

	const threads = (threadsRes.data ?? []) as unknown as ThreadRow[];
	const roster = (rosterRes.error ? [] : (rosterRes.data ?? [])) as RosterRow[];

	const others = new Map<string, string[]>();
	const joinedAt = new Map<string, string>();
	for (const row of roster) {
		if (row.user_id === actor.userId) {
			joinedAt.set(row.thread_id, row.joined_at);
			continue;
		}
		const list = others.get(row.thread_id) ?? [];
		list.push(row.user_id);
		others.set(row.thread_id, list);
	}

	// By thread id, for each row's date; the inbox's visibility filter reads the refs below.
	const addedAfterHistoryIds = groupsAddedAfterHistory(threads, joinedAt);

	const viewerByThread = new Map(viewerRows.map((r) => [r.thread_id, r]));
	const [parties, photos] = await Promise.all([
		fetchParties(actor, [...others.values()].flat()),
		// The group photos in one round trip; `get_public_media` answers only for processed public files.
		fetchPublicMedia(getUserClient(actor.accessToken), threads.map((t) => t.photo_file_id)),
	]);

	const summaries = threads.map((row) => {
		const last = tails.newest.get(row.id);
		return toConversationSummary(row, {
			viewer: viewerByThread.get(row.id),
			otherIds: others.get(row.id) ?? [],
			parties,
			last,
			// A floor, not a count: the gate needs only "does it hold a message", and no reader renders
			// the number. A thread whose preview could not be read is unmeasured, never empty.
			messageCount: last ? 1 : 0,
			now,
			viewerId: actor.userId,
			photoUrl: row.photo_file_id ? mediaUrl(photos.get(row.photo_file_id), "sm") : null,
			addedAt: addedAfterHistoryIds.has(row.id) ? joinedAt.get(row.id) : undefined,
		});
	});
	const unmeasured = new Set(
		threads.filter((t) => tails.unmeasured.has(t.id)).map((t) => t.ref),
	);
	const startedByViewer = new Set(
		threads.filter((t) => t.created_by_user_id === actor.userId).map((t) => t.ref),
	);
	const addedAfterHistory = new Set(
		threads.filter((t) => addedAfterHistoryIds.has(t.id)).map((t) => t.ref),
	);
	return { summaries, unmeasured, startedByViewer, addedAfterHistory };
}

/** Every listed thread's newest undeleted message, and the threads whose preview could not be read. */
interface InboxTails {
	newest: Map<string, DmTailRow>;
	/**
	 * Threads whose read FAILED, as distinct from threads with no message. The two must not be
	 * conflated, because the visibility rule deletes a conversation that holds nothing: a thread we
	 * failed to read is not an empty thread, and hiding it would make a transient broker error look
	 * exactly like a conversation the user never had.
	 */
	unmeasured: Set<string>;
}

/**
 * The previews of `threadIds` through `comms.inbox_tails(ids, 1)` — one call for up to 200 threads,
 * and 200-id chunks side by side beyond that. SECURITY INVOKER, so RLS on `dm_threads` /
 * `dm_messages` is the guard. A failed chunk costs its threads their previews, never their place in
 * the inbox: they come back unmeasured.
 */
async function fetchInboxTails(
	db: SupabaseClient,
	threadIds: readonly string[],
): Promise<InboxTails> {
	const newest = new Map<string, DmTailRow>();
	const unmeasured = new Set<string>();
	const chunks: string[][] = [];
	for (let i = 0; i < threadIds.length; i += INBOX_TAILS_MAX_IDS) {
		chunks.push(threadIds.slice(i, i + INBOX_TAILS_MAX_IDS));
	}
	const answers = await Promise.all(
		chunks.map((ids) => db.rpc("inbox_tails", { p_thread_ids: ids, p_k: 1 })),
	);
	answers.forEach((answer, index) => {
		if (answer.error) {
			for (const id of chunks[index]) unmeasured.add(id);
			return;
		}
		for (const raw of (answer.data ?? []) as unknown[]) {
			const parsed = InboxTailRowSchema.safeParse(raw);
			if (!parsed.success || newest.has(parsed.data.thread_id)) continue;
			newest.set(parsed.data.thread_id, { ...parsed.data, deleted_at: null });
		}
	});
	return { newest, unmeasured };
}

/**
 * The per-message interaction state a page of messages carries.
 *
 * Assembled once for the whole page rather than per message: these are three keyed reads against
 * tables with no indexes, and doing them per row would turn a thirty-message page into ninety-one
 * round trips.
 */
export interface MessageInteractions {
	/** Reaction buckets by message id, already collapsed to (emoji, count, mine). */
	reactions: Map<string, { emoji: string; count: number; mine: boolean }[]>;
	/** Message ids that are pinned. A pin is channel-wide — the UNIQUE carries no user_id. */
	pinned: Set<string>;
	/** Message ids the VIEWER has favourited. Private per user. */
	favorited: Set<string>;
}

/** An empty interaction set, for the degraded path and for callers that do not need one. */
export const NO_INTERACTIONS: MessageInteractions = {
	reactions: new Map(),
	pinned: new Set(),
	favorited: new Set(),
};

/**
 * Read reactions, pins and favourites for a page of DM messages.
 *
 * These three tables had RLS switched off entirely while the schema granted `ALL ... TO
 * authenticated`; they now carry policies keyed on `comms.can_read_message()`, so this read is both
 * possible and bounded — the policy re-checks message access per row, so a caller cannot enumerate
 * reactions on a conversation they are not in by guessing message ids.
 *
 * The discriminator is the SCHEMA-QUALIFIED `'comms.dm_messages'`, which is what the CHECK
 * constraints on these tables use. `comms.channel_files` uses the bare `'dm'` for the same concept;
 * matching the wrong vocabulary returns zero rows rather than erroring, which is why it is written
 * as a named constant rather than inline three times.
 *
 * Every failure degrades to empty. A missing reaction bucket costs a pill; a thrown read costs the
 * whole conversation.
 */
export async function fetchMessageInteractions(
	actor: ReadActor & { accessToken: string },
	messageIds: readonly string[],
): Promise<MessageInteractions> {
	if (messageIds.length === 0) return NO_INTERACTIONS;
	const db = commsClient(actor);
	const ids = [...messageIds];

	const [reactionsRes, pinsRes, favesRes] = await Promise.all([
		db.from("message_reactions")
			.select("message_id, user_id, emoji")
			.eq("message_table", DM_MESSAGE_TABLE)
			.in("message_id", ids),
		db.from("message_pins")
			.select("message_id")
			.eq("message_table", DM_MESSAGE_TABLE)
			.in("message_id", ids),
		db.from("message_favorites")
			.select("message_id")
			.eq("message_table", DM_MESSAGE_TABLE)
			.eq("user_id", actor.userId)
			.in("message_id", ids),
	]);

	const reactions = new Map<string, { emoji: string; count: number; mine: boolean }[]>();
	if (!reactionsRes.error) {
		// Collapse (message, emoji) into buckets. `MessageReaction.count` is `.min(1)`, so a bucket
		// only exists once something is in it — a zero-count bucket is omitted, never stored as 0.
		const byMessage = new Map<string, Map<string, { count: number; mine: boolean }>>();
		for (const row of (reactionsRes.data ?? []) as ReactionRow[]) {
			const buckets = byMessage.get(row.message_id) ?? new Map();
			const bucket = buckets.get(row.emoji) ?? { count: 0, mine: false };
			bucket.count += 1;
			if (row.user_id === actor.userId) bucket.mine = true;
			buckets.set(row.emoji, bucket);
			byMessage.set(row.message_id, buckets);
		}
		for (const [messageId, buckets] of byMessage) {
			reactions.set(
				messageId,
				[...buckets.entries()].map(([emoji, b]) => ({ emoji, count: b.count, mine: b.mine })),
			);
		}
	}

	const pinned = new Set<string>();
	if (!pinsRes.error) {
		for (const row of (pinsRes.data ?? []) as { message_id: string }[]) pinned.add(row.message_id);
	}

	const favorited = new Set<string>();
	if (!favesRes.error) {
		for (const row of (favesRes.data ?? []) as { message_id: string }[]) {
			favorited.add(row.message_id);
		}
	}

	return { reactions, pinned, favorited };
}

/**
 * Map one `comms.dm_messages` row onto the chat feed's {@link ChatMessage} projection.
 *
 * Four fields are structurally unavailable and are returned empty rather than guessed, each for a
 * reason worth stating because each looks like an omission:
 *
 * - `attachments` are POPULATED from the page-level map the caller read with
 *   `fetchMessageAttachments` (`../projects/message-attachments.ts`): `comms.message_attachments` is
 *   polymorphic with **no foreign key on `message_id`**, so PostgREST cannot embed it and it is a
 *   second query keyed on the page's ids. The `has_attachments` flag on the row is a denormalised
 *   boolean that **no trigger maintains**, so it is never consulted. This used to be hard-coded empty,
 *   which is why every file sent in a conversation stored correctly and then rendered as nothing.
 * - `audio` is POPULATED from the same map: a voice memo's length and envelope live on its own
 *   `comms.message_attachments` row (CAS M18), and the loader returns it as the player instead of a
 *   tile. `is_audio` is never consulted, for the same reason as `has_attachments`.
 * - `reactions` / `pinned` / `favorited` are POPULATED, via {@link fetchMessageInteractions}. These
 *   three tables had RLS switched off entirely while the schema granted `ALL ... TO authenticated`;
 *   they now carry policies keyed on `comms.can_read_message()`, so the read is both possible and
 *   bounded. They arrive as a page-level lookup rather than per message: three keyed reads against
 *   unindexed tables, once, instead of three per row.
 * - `system` — there is no system-message table and `dm_messages` has no `type` column, so
 *   `ChatMessageType === "system"` is unreachable on this path.
 *
 * `text` is CLAMPED, not passed through: the column is unbounded `text` and the field is `max(8000)`,
 * and Zod throws rather than truncating — so one long message would fail the whole page.
 *
 * `delta` is the stored Delta only when it spells exactly that clamped text (`messageDeltaFor`): a
 * clamped body, or one `comms.tg_mask_dm_message_pii` rewrote, renders plain. `replyTo` is the
 * original's quote from `originals`; an original that is not there — withheld, deleted, or simply not
 * read — renders as unavailable rather than dropping the quote, which would make the reply read as a
 * non-sequitur.
 */
export function toChatMessage(
	row: DmMessageRow,
	parties: Map<string, PartyRow>,
	viewerId: string,
	now: number,
	interactions: MessageInteractions = NO_INTERACTIONS,
	originals: ReplyOriginals = NO_ORIGINALS,
	attachments: ReadonlyMap<string, MessageMedia> = NO_ATTACHMENTS,
): ChatMessage {
	const party = parties.get(row.sender_user_id);
	const text = clamp(row.body, MESSAGE_TEXT_MAX);
	const original = row.reply_to_id ? originals.get(row.reply_to_id) : undefined;
	const message: ChatMessage = {
		id: row.id,
		type: "user",
		createdAt: row.created_at,
		timeLabel: clockLabel(row.created_at),
		dayLabel: dayLabel(row.created_at, now),
		sender: {
			id: row.sender_user_id,
			name: partyName(party),
			avatar: party?.avatar ?? null,
			handle: party?.username ?? null,
		},
		isOwn: row.sender_user_id === viewerId,
		text,
		delta: messageDeltaFor(row.body_delta, text),
		replyTo: row.reply_to_id
			? replyFromRow(
				row.reply_to_id,
				original,
				// `MessageReply.senderName` is `max(120)`; `partyName` never returns an empty string.
				clamp(partyName(original ? parties.get(original.sender_user_id) : undefined), 120),
				viewerId,
			)
			: null,
		attachments: attachments.get(row.id)?.attachments ?? [],
		audio: attachments.get(row.id)?.audio ?? null,
		system: null,
		reactions: interactions.reactions.get(row.id) ?? [],
		pinned: interactions.pinned.has(row.id),
		favorited: interactions.favorited.has(row.id),
		quoteEventId: row.quote_event_id ?? null,
		editedAt: row.edited_at ?? null,
	};
	// Deleted for everyone (PROJECTS CH1): a tombstone, drawn here whatever the row still carries.
	return row.deleted_at ? tombstoneOf(message) : message;
}

/** A `h:mm AM` clock in UTC — `ChatMessage.timeLabel` is `max(20)`. */
function clockLabel(iso: string): string {
	const at = Date.parse(iso);
	if (Number.isNaN(at)) return "";
	const d = new Date(at);
	const hh = d.getUTCHours();
	const h12 = hh % 12 === 0 ? 12 : hh % 12;
	return `${h12}:${String(d.getUTCMinutes()).padStart(2, "0")} ${hh < 12 ? "AM" : "PM"}`;
}

/** A date-divider label in UTC — `ChatMessage.dayLabel` is `max(24)`. */
function dayLabel(iso: string, now: number): string {
	const at = Date.parse(iso);
	if (Number.isNaN(at)) return "";
	const days = Math.floor((now - at) / 86_400_000);
	if (days <= 0) return "Today";
	if (days === 1) return "Yesterday";
	const d = new Date(at);
	const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
	const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
	return `${WD[d.getUTCDay()]}, ${MO[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

/**
 * Assemble a {@link MessagePage} for one DM thread.
 *
 * `total` is reported as the number of messages ON THIS PAGE plus whatever is known to precede it,
 * which is NOT the thread's true total — there is no `message_count` column and counting every row
 * to render one page would be a full scan per navigation. The field drives an empty state (`0`), and
 * a non-zero under-count reaches no other reader, so the cheap answer is the honest one here; a
 * maintained counter column would be the real fix.
 */
export function toMessagePage(
	threadId: string,
	rows: DmMessageRow[],
	parties: Map<string, PartyRow>,
	viewerId: string,
	hasMore: boolean,
	now: number,
	interactions: MessageInteractions = NO_INTERACTIONS,
	originals: ReplyOriginals = NO_ORIGINALS,
	attachments: ReadonlyMap<string, MessageMedia> = NO_ATTACHMENTS,
	edits: MessageEditRules | null = null,
): MessagePage {
	const messages = rows.map((row) =>
		toChatMessage(row, parties, viewerId, now, interactions, originals, attachments)
	);
	const oldest = rows[0];
	return {
		channelId: threadId,
		messages,
		hasMore,
		// The cursor names the OLDEST row on the page, because this feed pages backwards.
		nextCursor: hasMore && oldest ? oldest.id : null,
		// `.max(3)` and it THROWS, so the truncation happens here rather than being left to a schema
		// that would reject the whole page. Most-recent-first, matching the sticky banner's own order:
		// `messages` is oldest-first, so the tail is the newest.
		pinned: messages.filter((m) => m.pinned).slice(-MAX_PINNED).reverse(),
		// A DM participant may pin — the policy on `comms.message_pins` allows anyone who can read the
		// message. In a project channel the product narrows this to an owner-granted capability, which
		// no column records; that narrower gate lives in the app layer.
		permissions: { canPin: true, ...(edits ? { edits } : {}) },
		total: messages.length + (hasMore ? 1 : 0),
	};
}

/**
 * One conversation by thread id, or `null` when the viewer is not a participant.
 *
 * It reads the viewer's ONE participant row for the thread, then the thread, its roster and
 * `inbox_tails([thread])` — never the whole inbox's fan-out to keep one row of it (RED D-05).
 *
 * Membership is the ONLY gate here — never the inbox's visibility rule. That rule decides what a
 * LIST shows (a thread nobody has written in stays out of the inbox), but a thread the viewer is in
 * and addresses directly exists whether or not it has a message yet. Gating this read on it made a
 * conversation started from the picker (which opens the thread with no message, then navigates to
 * its address) answer "Conversation not found" on its own page, its context panel 404, and the first
 * message impossible to send from the view the create had just opened.
 */
export async function fetchConversation(
	actor: ReadActor & { accessToken: string },
	threadId: string,
	now: number,
): Promise<ConversationSummary | null> {
	const { summaries } = await fetchParticipatingConversations(actor, now, "any", threadId);
	return summaries[0] ?? null;
}

/**
 * Resolve a cursor id into the `(created_at, id)` anchor the keyset predicate needs.
 *
 * The timestamp is read from the row itself rather than carried in the cursor, so it arrives at the
 * column's real microsecond precision. That is the whole reason the cursor is an id: any encoding
 * that round-tripped the instant through `Date` would truncate it to milliseconds and quietly break
 * the equality half of the keyset.
 *
 * A cursor naming a row that no longer exists (deleted, or never in this thread) resolves to `null`
 * and the read starts from the newest page — the same fail-open the fixture pager has, matched
 * deliberately so the two halves behave identically rather than one erroring where the other repeats.
 */
async function resolveCursorAnchor(
	db: SupabaseClient,
	threadId: string,
	cursorId: string | null | undefined,
): Promise<CursorAnchor | null> {
	if (!cursorId) return null;
	const { data, error } = await db
		.from("dm_messages")
		.select("id, created_at")
		.eq("thread_id", threadId)
		.eq("id", cursorId)
		.maybeSingle();
	if (error || !data) return null;
	const row = data as unknown as { id: string; created_at: string };
	return { createdAt: row.created_at, id: row.id };
}

/**
 * One page of a thread's messages, newest-last, paging BACKWARD.
 *
 * The direction matches the chat feed's contract: the first request omits the cursor and yields the
 * LATEST page, and scrolling up asks for strictly older. So the query orders DESCENDING (to take the
 * newest `limit` rows) and the result is reversed before returning, because the feed renders oldest
 * at the top.
 *
 * The keyset predicate is `created_at < cursor.createdAt OR (created_at = … AND id < …)`, expressed
 * through PostgREST's `.or()`. An `OFFSET` would drift under concurrent inserts — a message arriving
 * mid-scroll shifts every subsequent page by one and the reader sees a duplicate.
 *
 * The page comes back with the `originals` its replies quote ({@link fetchReplyOriginals}), and the
 * parties map names their authors as well as the page's own senders.
 */
export async function fetchThreadMessages(
	actor: ReadActor & { accessToken: string },
	threadId: string,
	before: string | null | undefined,
	limit?: number,
): Promise<{
	rows: DmMessageRow[];
	parties: Map<string, PartyRow>;
	hasMore: boolean;
	originals: ReplyOriginals;
}> {
	const db = commsClient(actor);
	const size = Math.min(Math.max(limit ?? DEFAULT_PAGE, 1), MAX_PAGE);
	const cursor = await resolveCursorAnchor(db, threadId, before);

	let query = db
		.from("dm_messages")
		.select(DM_MESSAGE_COLUMNS)
		.eq("thread_id", threadId);
	// Deleted messages are read too (PROJECTS CH1): each keeps its place as a tombstone, which
	// `toChatMessage` draws without a word of the body.

	if (cursor) {
		// `cursor.createdAt` is the value Postgres itself returned for that row, at full microsecond
		// precision — never a re-parsed or re-rendered one — so `created_at.eq` genuinely matches the
		// anchor and the `id` tie-break can fire.
		//
		// DOUBLE-QUOTED because PostgREST's `or=` grammar is `column.operator.value` with `,` `.` `:`
		// `(` `)` reserved as structure, and a timestamptz literal is full of them. Unquoted it
		// happens to parse (the split takes only the first two dots), but that is leaning on the
		// parser's leniency for a value made of the characters the grammar reserves.
		const at = `"${cursor.createdAt}"`;
		query = query.or(
			`created_at.lt.${at},and(created_at.eq.${at},id.lt.${cursor.id})`,
		);
	}

	// One extra row is requested so "is there an older page" is answered by the data rather than by
	// comparing the page size to the limit, which cannot tell a full last page from a full middle one.
	const { data, error } = await query
		.order("created_at", { ascending: false })
		.order("id", { ascending: false })
		.limit(size + 1);

	if (error) throw new Error(`comms.dm_messages read failed: ${error.message}`);

	const fetched = (data ?? []) as unknown as DmMessageRow[];
	const hasMore = fetched.length > size;
	const rows = (hasMore ? fetched.slice(0, size) : fetched).reverse();
	// The originals before the parties, because their authors are named in the quotes too.
	const originals = await fetchReplyOriginals(db, threadId, rows);
	const parties = await fetchParties(actor, [
		...rows.map((r) => r.sender_user_id),
		...[...originals.values()].map((r) => r.sender_user_id),
	]);
	return { rows, parties, hasMore, originals };
}

/**
 * A thread's messages after `after`, oldest first — what the long-poll answers with
 * (`GET /api/messaging/since`, Decision #339 ruling N2), the FORWARD twin of
 * {@link fetchThreadMessages}, with the same originals and parties.
 *
 * The keyset is the pager's, turned round, through the same cursor resolution
 * ({@link resolveCursorAnchor}, the anchor row's own microsecond `created_at`):
 * `created_at > anchor OR (= anchor AND id > anchor.id)`, ascending, at most `limit`, and `truncated`
 * past it so the client's next poll continues from the last row. With no anchor (`after` null: the
 * client holds nothing) it reads from the thread's first message. An anchor that names no row of this
 * thread — never here, not a uuid — falls back to the newest `limit`, the pager's own fail-open; the
 * client merges by id. Deleted messages are read too, as the pager reads them (PROJECTS CH1): a
 * message sent and deleted between two polls arrives as the tombstone a reload would draw.
 */
export async function fetchThreadMessagesAfter(
	actor: ReadActor & { accessToken: string },
	threadId: string,
	after: string | null,
	limit: number,
): Promise<{
	rows: DmMessageRow[];
	parties: Map<string, PartyRow>;
	originals: ReplyOriginals;
	truncated: boolean;
}> {
	const db = commsClient(actor);
	const size = Math.min(Math.max(limit, 1), MAX_PAGE);
	const anchor = after !== null && UUID_RE.test(after)
		? await resolveCursorAnchor(db, threadId, after)
		: null;
	const newest = after !== null && !anchor;

	let query = db
		.from("dm_messages")
		.select(DM_MESSAGE_COLUMNS)
		.eq("thread_id", threadId);
	if (anchor) {
		const at = `"${anchor.createdAt}"`;
		query = query.or(`created_at.gt.${at},and(created_at.eq.${at},id.gt.${anchor.id})`);
	}
	const { data, error } = await query
		.order("created_at", { ascending: !newest })
		.order("id", { ascending: !newest })
		.limit(size + 1);
	if (error) throw new Error(`comms.dm_messages read failed: ${error.message}`);

	const fetched = (data ?? []) as unknown as DmMessageRow[];
	const truncated = !newest && fetched.length > size;
	const page = fetched.slice(0, size);
	const rows = newest ? page.reverse() : page;
	if (rows.length === 0) {
		return { rows, parties: new Map(), originals: NO_ORIGINALS, truncated: false };
	}
	const originals = await fetchReplyOriginals(db, threadId, rows);
	const parties = await fetchParties(actor, [
		...rows.map((r) => r.sender_user_id),
		...[...originals.values()].map((r) => r.sender_user_id),
	]);
	return { rows, parties, originals, truncated };
}

/**
 * The originals a page's replies quote, keyed by id — rows already on the page first, the rest read
 * in ONE query.
 *
 * Scoped to `thread_id` although `comms.tg_guard_dm_message_reply` already keeps a reply inside its
 * own thread: the predicate is what a quote MEANS, and a read that is only correct because a trigger
 * elsewhere held is the kind that goes wrong silently. Soft-deleted rows are deliberately not filtered;
 * the quote mapper (`replyFromRow`) renders them unavailable, the same as a row that never came back.
 *
 * Secondary: a failed read costs the quotes their content, never the page.
 */
async function fetchReplyOriginals(
	db: SupabaseClient,
	threadId: string,
	rows: readonly DmMessageRow[],
): Promise<Map<string, DmMessageRow>> {
	const out = new Map<string, DmMessageRow>();
	const wanted = new Set(
		rows.map((r) => r.reply_to_id).filter((id): id is string => id !== null),
	);
	if (wanted.size === 0) return out;

	for (const row of rows) if (wanted.has(row.id)) out.set(row.id, row);
	const missing = [...wanted].filter((id) => !out.has(id));
	if (missing.length === 0) return out;

	const { data, error } = await db
		.from("dm_messages")
		.select(DM_MESSAGE_COLUMNS)
		.eq("thread_id", threadId)
		.in("id", missing);
	if (error) return out;
	for (const row of (data ?? []) as unknown as DmMessageRow[]) out.set(row.id, row);
	return out;
}

// #endregion
