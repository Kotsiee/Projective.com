import { z } from "zod";
import { timestamp, uuid } from "../comms/common.ts";
import { InboxFolder } from "./folders.ts";
import { ThreadRefSchema } from "./send.ts";

/**
 * messaging.conversations — the Zod SSOT for the global inbox (`/messages`) READ projections: the
 * conversation LIST the middle-nav sidebar renders, and the single-conversation metadata the
 * conversation view (`/messages/[conversationId]`) reads. The message BODIES inside a conversation
 * reuse the projections in {@link ../projects/messages.ts} (`ChatMessage`/`MessagePage`) — a project
 * channel and the global inbox are unified by `chatId` (PRODUCT_SPEC §Unified Messaging), so a DM
 * opened inside a project and from the inbox resolve to one continuous history; only the entry point
 * differs.
 *
 * These are read projections over the eventual `messages.conversations` /
 * `messages.conversation_participants` tables, NOT table rows — only enum / array / string / number /
 * boolean primitives + shallow nested objects, so the schema stays stable across Zod majors (matching
 * {@link ProjectDetailSchema}). Timestamps are carried raw (`updatedAt`, the sort key) AND
 * pre-formatted (`lastActivityLabel`) so SSR and the client render identical clocks with no
 * locale/timezone hydration drift. The richer full-row schemas land alongside their own writes later
 * (root CLAUDE.md §1).
 */

// #region Actor view + conversation kind
/**
 * Which side of the marketplace the acting user is browsing their inbox as — it selects the advanced
 * filter SET the sidebar shows (freelancer-side vs client/business-side) and whether auto-responses
 * are offered. A single account can be both a provider and a buyer, so this is a VIEW toggle, not an
 * identity: the Dev Context Switcher's `messagingRole` axis drives it during development.
 */
export const MessagingRole = z.enum(["freelancer", "client", "business"]);
export type MessagingRole = z.infer<typeof MessagingRole>;

/**
 * The structural kind of a conversation thread — `comms.conversation_kind`, member for member.
 * `entity_channel` is a team's or business's named room (Decision #306): opened from the workspace
 * console, never listed in the personal inbox.
 */
export const ConversationKind = z.enum(["dm", "group", "service_inquiry", "entity_channel"]);
export type ConversationKind = z.infer<typeof ConversationKind>;

/**
 * The PRIMARY relationship a conversation represents — the axis the advanced filters select on. One
 * conversation has exactly one primary relation; the freelancer-side and client-side filter sets each
 * pick a subset of these:
 *  - Freelancer view: `client` · `co_freelancer` · `team` · `team_member` (+ Service/Product refs).
 *  - Client/Business view: `business` · `business_member` · `hired_freelancer` · `dm`.
 *  - `dm` is a plain person-to-person thread with no engagement context (shown in every view).
 */
export const ConversationRelation = z.enum([
	"dm",
	"client",
	"co_freelancer",
	"team",
	"team_member",
	"business",
	"business_member",
	"hired_freelancer",
]);
export type ConversationRelation = z.infer<typeof ConversationRelation>;
// #endregion

// #region Participant
/** One participant in a conversation — the identity a group roster / DM header renders. */
export const ConversationParticipantSchema = z.object({
	/** Stable participant id (the party handle in fixtures). */
	id: z.string().min(1).max(80),
	name: z.string().min(1).max(120),
	/** Avatar URL (Unsplash face crops in fixtures, §C.4) or null → initials fallback. */
	avatar: z.string().max(400).nullable(),
	/** The `@handle` the avatar + name link to (canonical `/[handle]`, Decision #3); null → no link. */
	handle: z.string().max(40).nullable(),
	/** A short role label for the roster (e.g. "Client", "Freelancer", "Team member"); null → none. */
	roleLabel: z.string().max(40).nullable(),
	/** Whether the participant is currently online (drives a presence dot). */
	online: z.boolean(),
});
export type ConversationParticipant = z.infer<typeof ConversationParticipantSchema>;
// #endregion

// #region Conversation picture
/**
 * The picture shown for a GROUP conversation with no photo of its own, and for one whose photo fails
 * to load. A DM's picture is a person, so it follows the person rule (`DEFAULT_AVATAR_URL`,
 * Decision #127) instead. Served from `apps/web/static/test_images/banner_5.jpg`.
 *
 * TEMPORARY: a stock image stands in until a designed group default exists — repointing or removing
 * it is a one-line change here.
 */
export const CONVERSATION_PICTURE_FALLBACK_URL = "/test_images/banner_5.jpg";
// #endregion

// #region Conversation summary (inbox row)
/**
 * One conversation row in the `/messages` sidebar list. The **visibility rule** (task §2A) is encoded
 * as `messageCount` — a conversation surfaces in a LIST once at least one message has been sent
 * (`messageCount > 0`), except to the person who started it, whose list shows it at once (empty).
 * A direct read of one conversation the viewer is in is never gated on it.
 */
export const ConversationSummarySchema = z.object({
	/** Route param + unified thread id (e.g. `dm-mara`, `grp-northwind`). */
	id: z.string().min(1).max(80),
	/**
	 * The thread's `cht-` address (`comms.dm_threads.ref`, Decision #339 ruling N1). Absent where the
	 * conversation has no thread row: a fixture, or a `dm-{handle}` nobody has written in yet.
	 */
	ref: ThreadRefSchema.optional(),
	kind: ConversationKind,
	relation: ConversationRelation,
	/** Group name, or the DM counterparty's name. */
	title: z.string().min(1).max(160),
	/**
	 * The group's own photo, or the DM counterparty's avatar; null → the fallback for its kind
	 * ({@link CONVERSATION_PICTURE_FALLBACK_URL} for a group, the person default for a DM).
	 */
	avatar: z.string().max(400).nullable(),
	/** The other participants (excluding the acting viewer). */
	participants: z.array(ConversationParticipantSchema),
	/** Last-message snippet for the row preview (may be prefixed "You: "). */
	preview: z.string().max(200),
	/** Pre-formatted last-activity label, e.g. "2:30 PM" / "Yesterday" / "Mon, Jul 14". */
	lastActivityLabel: z.string().max(24),
	/** The compact label the row's action slot shows (`now` · `5m` · `3h` · `2d` · `3w` · `1y`). */
	lastActivityShort: z.string().max(8),
	/** ISO last-activity timestamp — the default `recent` sort key. */
	updatedAt: z.string(),
	/**
	 * The thread summary (`comms.dm_threads.last_message_at` / `last_message_id`): its newest message,
	 * both null while it holds none. Absent where there is no thread row, as for {@link ref}.
	 */
	lastMessageAt: timestamp.nullable().optional(),
	lastMessageId: uuid.nullable().optional(),
	/** Unseen activity — a pulsing dot, never a count (DESIGN_SYSTEM.md Part D). */
	unread: z.boolean(),
	/** Whether the viewer starred (favourited) this conversation. */
	starred: z.boolean(),
	/** The viewer's inbox folder for this conversation (`comms.dm_participants.inbox_folder`). */
	folder: InboxFolder,
	/** `folder === "archived"` — kept as its own field for the readers that ask it directly. */
	archived: z.boolean(),
	/** Whether the viewer muted this conversation's notifications. */
	muted: z.boolean(),
	/** How many messages exist — the visibility gate (`> 0` to appear). */
	messageCount: z.number().int().min(0),
	/** The service this inquiry/engagement is about (Freelancer "Service" filter); null → none. */
	serviceId: z.string().max(80).nullable(),
	serviceName: z.string().max(120).nullable(),
	/** The product this inquiry is about (Freelancer "Product" filter); null → none. */
	productId: z.string().max(80).nullable(),
	productName: z.string().max(120).nullable(),
	/** The team/business the conversation belongs to (Teams / Businesses filters); null → none. */
	entityId: z.string().max(80).nullable(),
	entityName: z.string().max(120).nullable(),
});
export type ConversationSummary = z.infer<typeof ConversationSummarySchema>;
// #endregion

// #region Conversation detail (the conversation view header)
/**
 * The single-conversation metadata the conversation view header + Members tab read. The message page
 * itself is fetched separately (reusing {@link MessagePageSchema}) so the header paints before the
 * (virtualized) stream resolves.
 */
export const ConversationDetailSchema = z.object({
	id: z.string().min(1).max(80),
	/** The thread's `cht-` address; absent where there is no thread row (see the summary's `ref`). */
	ref: ThreadRefSchema.optional(),
	kind: ConversationKind,
	relation: ConversationRelation,
	title: z.string().min(1).max(160),
	avatar: z.string().max(400).nullable(),
	/** A short sub-line under the title (e.g. the party's handle, or "5 members"). */
	sub: z.string().max(160),
	/** The thread summary's newest message, both null while it holds none (see the summary's). */
	lastMessageAt: timestamp.nullable().optional(),
	lastMessageId: uuid.nullable().optional(),
	participants: z.array(ConversationParticipantSchema),
	starred: z.boolean(),
	muted: z.boolean(),
	archived: z.boolean(),
	/** The viewer's inbox folder for this conversation. */
	folder: InboxFolder,
	/**
	 * Whether the viewer may add members (converting a DM → group, task §2B). Re-derived server-side —
	 * anyone may add to a group they belong to; a DM's two parties may invite others to spin up a group.
	 */
	canAddMembers: z.boolean(),
	serviceId: z.string().max(80).nullable(),
	serviceName: z.string().max(120).nullable(),
});
export type ConversationDetail = z.infer<typeof ConversationDetailSchema>;
// #endregion

// #region Thread rows (comms.dm_threads and its RPCs)
/**
 * `comms.dm_threads`' address and summary columns, as a participant reads them (Decision #339 ruling
 * N1): the `cht-` ref the conversation routes by, and its newest message, which the inbox sorts and
 * previews by. An empty thread is `last_message_id === null`.
 */
export const DmThreadSummaryRowSchema = z.object({
	id: uuid,
	kind: ConversationKind,
	ref: ThreadRefSchema,
	last_message_at: timestamp.nullable(),
	last_message_id: uuid.nullable(),
});
export type DmThreadSummaryRow = z.infer<typeof DmThreadSummaryRowSchema>;

/**
 * `comms.dm_threads`' marketplace window (T&S P2b; Decision #622 (C)), as the database stamps it. A
 * conversation whose people were not connected when it opened, or that a marketplace act (a Contact on
 * a live listing, a hiring request, a quote) reopened between unconnected people, is protected until
 * `marketplace_window_until`, closing early at the pair's first escrow funding after
 * `marketplace_window_armed_at`. Both are null on a conversation between connected people and on every
 * entity channel, and set together (`ck_dm_threads_window_pair`). Derived: no client writes either
 * (`trg_dm_threads_derived`), and the app never decides the phase from them, because the send door
 * asks `comms.fn_send_is_protected`.
 */
export const DmThreadMarketplaceWindowRowSchema = z.object({
	marketplace_window_armed_at: timestamp.nullable(),
	marketplace_window_until: timestamp.nullable(),
}).refine(
	(row) => (row.marketplace_window_armed_at === null) === (row.marketplace_window_until === null),
	{ message: "A marketplace window is armed and bounded together." },
);
export type DmThreadMarketplaceWindowRow = z.infer<typeof DmThreadMarketplaceWindowRowSchema>;

/**
 * The protected phase's two dials in `security.platform_params` (00005001), each with the value the
 * database reads when the row is missing or ill-shaped (T&S P2b; Decision #340 ruling T1, #622 (B),
 * (C)). The marketplace window also sets how old both follows must be for a mutual follow to count as
 * connected. Pinned to the migrations by `protected-phase.contract.test.ts`.
 */
export const PROTECTED_PHASE_DIALS = {
	protected_marketplace_window_days: 30,
	protected_cooling_off_days: 30,
} as const;

/** One row of `comms.inbox_tails` (00001300), column for column: a preview message of one thread. */
export const InboxTailRowSchema = z.object({
	thread_id: uuid,
	id: uuid,
	sender_user_id: uuid,
	body: z.string(),
	has_attachments: z.boolean(),
	is_audio: z.boolean(),
	created_at: timestamp,
});
export type InboxTailRow = z.infer<typeof InboxTailRowSchema>;

/** What `comms.get_or_create_dm_thread` answers: the pair's thread and its `cht-` address. */
export const OpenedDmThreadSchema = z.object({
	thread_id: uuid,
	thread_ref: ThreadRefSchema,
});
export type OpenedDmThread = z.infer<typeof OpenedDmThreadSchema>;
// #endregion

// #region List page + params
/** A page of inbox conversations, most-recently-active first. */
export const ConversationListPageSchema = z.object({
	conversations: z.array(ConversationSummarySchema),
	/** Whether more pages exist (drives load-on-scroll). */
	hasMore: z.boolean(),
	/** The cursor for the next page; null at the end. */
	nextCursor: z.string().max(80).nullable(),
	/** Total conversations matching the query (before paging) — powers the "N results" label. */
	total: z.number().int().min(0),
});
export type ConversationListPage = z.infer<typeof ConversationListPageSchema>;

/** The saved/archived/starred inbox partition the list is scoped to. */
export const ConversationView = z.enum(["inbox", "starred", "archived"]);
export type ConversationView = z.infer<typeof ConversationView>;

/**
 * The advanced filter selection — each array is an OR-set; a conversation must match at least one
 * value in EACH non-empty array (AND across facets). Empty/absent arrays impose no constraint.
 */
export const ConversationFilterSchema = z.object({
	/** Primary relations to include (the role-specific filter chips). */
	relations: z.array(ConversationRelation).optional(),
	/** Service ids (Freelancer "Service" filter). */
	serviceIds: z.array(z.string().max(80)).optional(),
	/** Product ids (Freelancer "Product" filter). */
	productIds: z.array(z.string().max(80)).optional(),
	/** Team/business entity ids (Teams / Businesses filters). */
	entityIds: z.array(z.string().max(80)).optional(),
	/** Participant ids/handles (Client / Co-Freelancer / Member / Hired-Freelancer person filters). */
	memberIds: z.array(z.string().max(80)).optional(),
});
export type ConversationFilter = z.infer<typeof ConversationFilterSchema>;

/** Query params for the conversation list read. */
export const ConversationListParamsSchema = z.object({
	/** Free-text search over title / participant names / preview. */
	q: z.string().max(200).optional(),
	/** Which partition — the default `inbox` excludes archived; `starred`/`archived` scope to those. */
	view: ConversationView.optional(),
	/** Only conversations in this folder of the viewer's (absent → every folder). */
	folder: InboxFolder.optional(),
	/** Only conversations with unseen activity. */
	unread: z.boolean().optional(),
	/** The acting view (freelancer/client/business) — selects the default relation universe. */
	role: MessagingRole.optional(),
	filter: ConversationFilterSchema.optional(),
	/** Opaque page cursor (the last conversation id of the previous page). */
	cursor: z.string().max(80).nullable().optional(),
	/** Page size (default resolved server-side). */
	limit: z.number().int().min(1).max(100).optional(),
});
export type ConversationListParams = z.infer<typeof ConversationListParamsSchema>;
// #endregion

// #region Contact picker (new conversation / add members)
/**
 * One selectable contact in the New Conversation / Add Members picker (task §2B) — the viewer's
 * connections/following. Selecting one starts a DM; selecting several starts (or extends into) a group.
 */
export const MessagingContactSchema = z.object({
	id: z.string().min(1).max(80),
	name: z.string().min(1).max(120),
	avatar: z.string().max(400).nullable(),
	handle: z.string().max(40).nullable(),
	/** A short context label (e.g. "Client · Aurora Rebrand", "Northwind Studio"). */
	context: z.string().max(120).nullable(),
	/** The relationship bucket the contact groups under in the picker. */
	relation: ConversationRelation,
	online: z.boolean(),
});
export type MessagingContact = z.infer<typeof MessagingContactSchema>;

/** A page of pickable contacts. */
export const ContactListSchema = z.object({
	contacts: z.array(MessagingContactSchema),
	total: z.number().int().min(0),
});
export type ContactList = z.infer<typeof ContactListSchema>;
// #endregion
