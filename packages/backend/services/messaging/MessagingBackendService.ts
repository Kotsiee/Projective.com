import type {
	AddConversationMembers,
	BringDmIntoProjectInput,
	ChatRef,
	ChatSince,
	ContactList,
	ContactSuggestionParams,
	ConversationContext,
	ConversationDeleted,
	ConversationDetail,
	ConversationFolderSet,
	ConversationListPage,
	ConversationListParams,
	ConversationMembersAdded,
	ConversationReadMarked,
	ConversationSummary,
	CreateConversation,
	CreatedConversation,
	DmBroughtIntoProject,
	DmTakenOutOfProject,
	GroupPhotoInput,
	GroupPhotoSet,
	InboxFolder,
	MessageReactionSet,
	MessagingContact,
	MessagingRole,
	MessagingSettings,
	RankedContactList,
	ReactionChange,
	ReactionEmoji,
	SendMessageInput,
	SentMessage,
	SetGroupPhoto,
	TakeDmOutOfProjectInput,
} from "@projective/types/messaging";
import {
	conversationPath,
	dmHandleOf,
	SINCE_HOLD_MS,
	SINCE_MAX_MESSAGES,
	SINCE_RETRY_AFTER_S,
	type SinceTag,
	threadChatRef,
	uniqueContactIds,
} from "@projective/types/messaging";
import { isSlug } from "@projective/types/slugs";
import { maskPii, PII_FINANCIAL_CATEGORIES } from "@projective/types/comms";
import type {
	AttachmentSource,
	ChatMessage,
	FileListPage,
	FileListParams,
	MemberRosterPage,
	MessagePage,
} from "@projective/types/projects";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { isMessagingBackendLive, isProjectsBackendLive } from "../../core/supabase.ts";
import { refuseFixtures } from "../../core/fixture-road.ts";
import { type RateLimitRule, SlidingWindowLimiter } from "../../core/rate-limit.ts";
import {
	cachedRead,
	cacheKey,
	invalidatePrefix,
	messagingReadCache,
	projectsReadCache,
	tenantPrefix,
} from "../../core/cache.ts";
import { bumpCacheVersion, watchCacheVersion } from "../../core/kv.ts";
import { canReadLive, type ReadActor, tenantOf } from "../read-actor.ts";
import { bumpChat, chatScope, inboxScope, inboxVersionTag } from "./chat-versions.ts";
import {
	CORPUS_NOW,
	findContact,
	findContacts,
	findConversationDetail,
	findConversations,
	findConversationSummary,
	isCorpusConversation,
} from "./conversation-fixtures.ts";
import {
	type ConversationMessageParams,
	findConversationMessage,
	findConversationMessagePage,
} from "./messages-fixtures.ts";
import { replyFromMessage, replyRefusal } from "../projects/message-replies.ts";
import { fetchMessageAttachments } from "../projects/message-attachments.ts";
import {
	findAttachmentSources,
	findConversationFilePage,
	findConversationRoster,
} from "./workspace-fixtures.ts";
import { fetchAttachmentSources } from "./live-attachment-source.ts";
import { projectsDb, UUID_RE } from "../projects/live-support.ts";
import { findSettings } from "./settings-fixtures.ts";
import {
	commsClient,
	fetchConversation,
	fetchConversations,
	fetchMessageInteractions,
	fetchThreadMessages,
	fetchThreadMessagesAfter,
	toMessagePage,
} from "./live-queries.ts";
import {
	fetchChangesAfter,
	firstChangeMark,
	ROOM_CHANGES,
	THREAD_CHANGES,
} from "./live-changes.ts";
import { fetchContacts } from "./live-contacts.ts";
import { fetchMessagingSettings } from "./live-settings.ts";
import { saveLiveSettings } from "./live-settings-write.ts";
import { fetchConversationFilePage, fetchConversationRoster } from "./live-workspace.ts";
import { insertThreadMessage, projectStampOf, resolveSendThread } from "./live-writes.ts";
import {
	addLiveMembers,
	createLiveConversation,
	INQUIRY_CLOSED_MESSAGE,
} from "./live-conversation-writes.ts";
import { insertRoomMessage, resolveSendRoom } from "../projects/live-writes.ts";
import { fetchChannelMessagesAfter, fetchChannelNewestId } from "../projects/live-messages.ts";
import {
	bringLiveDmIntoProject,
	markLiveRoomRead,
	takeLiveDmOutOfProject,
} from "../projects/live-read-marks.ts";
import {
	findChannelMessage,
	findMessagePage,
	viewerSenderFor,
} from "../projects/messages-fixtures.ts";
import {
	appendChannelMessage,
	buildStubMessage,
	findSentMessage,
	overlayMessagePage,
	sentMessageCount,
	writeOwnerOf as projectWriteOwnerOf,
} from "../projects/write-store.ts";
import { renderGroupPhoto, setLiveGroupPhoto } from "./live-group-photo.ts";
import { fetchRankedContacts } from "./live-suggestions.ts";
import { findRankedContacts } from "./suggestion-fixtures.ts";
import {
	addCreatedMembers,
	overlayCreatedConversations,
	rememberCreatedDm,
	rememberCreatedGroup,
	setStubGroupPhoto,
	withStubPhoto,
} from "./conversation-store.ts";
import {
	appendConversationMessage,
	buildStubConversationMessage,
	findSentConversationMessage,
	overlayConversationPage,
	sentConversationCount,
	stubViewerSender,
	writeOwnerOf,
} from "./write-store.ts";
import { promoteStubOnSend, setStubFolder, withStubFolder } from "./folder-store.ts";
import { inPartition } from "./partition.ts";
import {
	resolveLiveThread,
	resolveThreadRef,
	threadMemberIds,
	threadNewestId,
	virtualSummary,
} from "./live-threads.ts";
import {
	deleteLiveConversation,
	markLiveRead,
	setLiveFolder,
	setLiveMuted,
	setLiveStarred,
} from "./live-folders.ts";
import { messageProjectIdOf, setMessagePin, setMessageReaction } from "./live-message-marks.ts";
import { deleteLiveMessage, editLiveMessage, liveMessageEditRules } from "./live-message-edits.ts";
import {
	overlayStubMessageChanges,
	recordStubMessageChange,
	stubMessageChangesAfter,
	withStubMessageChange,
} from "./edit-store.ts";
import {
	DEFAULT_MESSAGE_EDIT_RULES,
	type EditMessage,
	type MessageChange,
	messageEditOffer,
	messageEditRefusalText,
} from "@projective/types/messaging";
import { touchProjects, touchProjectsOf } from "../projects/freshness.ts";
import { postRequestMessage, type RequestPosted } from "./live-requests.ts";
import {
	countRefusal,
	maskSendProfanity,
	NO_PROFANITY_MASK,
	type ProfanityPorts,
	profanityPorts,
	screenSend,
	sendIsProtected,
	type SendScreenPorts,
	UNPROTECTED,
} from "./send-screen.ts";
import { fetchConversationContext } from "./live-context.ts";
import { findConversationContext } from "./context-fixtures.ts";
import {
	type AttachmentScreenPorts,
	NOT_SCREENED,
	roomScreenScope,
	screenAttachments,
	threadScreenScope,
} from "./attachment-screen.ts";

/**
 * MessagingBackendService — the FAT half of the global inbox (`/messages`) read layer
 * (thin-routes/fat-services, root CLAUDE.md §2 · SYSTEM_ARCHITECTURE §Backend Services). It owns the
 * conversation LIST, single-conversation metadata, the per-conversation message page, the contact
 * picker and the Message Settings projection, returning a transport-agnostic {@link ServiceResult}.
 * The thin `/api/messaging/*` routes parse + guard + delegate here; islands never reach it.
 *
 * ## Gating
 *
 * Every method now tests {@link isMessagingBackendLive} (`MESSAGING_BACKEND_LIVE`, default off).
 * Previously ONE of the seven did — `conversations` — and even that one fell through to the same
 * fixtures on both sides of the branch, so flipping the flag changed nothing at all. Six methods had
 * no gate whatsoever. That is why the flag is now tested in one place per method and the live branch
 * is a real query rather than a comment.
 *
 * ## Reads are per-actor, and so is the cache
 *
 * Live reads run under the caller's own JWT (see `../read-actor.ts`), so two callers asking the
 * identical question are asking two different questions. Every cached entry is therefore keyed by
 * {@link tenantOf}, which cannot produce a key without an identity — see `../../core/cache.ts` on
 * why that is enforced by the type rather than by convention.
 *
 * The inbox, conversation and message reads also carry the VIEWER's inbox version in their key
 * (`chat-versions.ts`, Decision #339 ruling N2; RED D-22). A send drops the sender's own entries at
 * once and bumps every participant's version in the shared store, so a recipient's next read misses in every
 * isolate within a second; without a store the 30 s TTL carries the change.
 *
 * ## Live updates: one long-poll, no Realtime
 *
 * No browser holds a Realtime socket (ruling N2). An open chat asks
 * {@link MessagingBackendService.since} whether anything followed the newest message it holds; an
 * up-to-date request waits on the chat's shared version, which the send door bumps after its insert
 * commits, and is answered the moment a message lands or after the hold.
 *
 * ## Fixtures are for the fixture backend only (CAS M24)
 *
 * The fixture corpus answers only while the gate is OFF (`dev:mock`, tests). With the gate ON, a
 * request that cannot read live — a guest, or a signed-in actor without a usable token — is a `401`
 * ({@link sessionRequired}), and a live read that throws is a `503` ({@link liveUnavailable}). Both
 * used to fall back to the fixtures, which put a fabricated inbox in front of a real person: invented
 * people and messages under their own name, and `dm-{handle}` ids that could resolve to real
 * accounts on the next send. A failure is logged through {@link liveFailed} so a broken live path is
 * visible in a log.
 *
 * ## One send door, and conversations addressed by `cht-`
 *
 * {@link MessagingBackendService.sendMessage} is the ONE door every message goes through, wherever it
 * is posted (Decision #339 ruling N1; CAS M3): a thread (`comms.dm_messages`) or a project room
 * (`comms.project_messages`), named by a `ChatRef`. Both send routes are thin wrappers over it, so the
 * send rate limit (CAS M23) and the trust track's Tier 1 pre-filter (SEC §2.3) each have one home.
 * A live conversation is addressed by its `cht-` ref; a `dm-{handle}` names the pair (and 303s to its
 * thread once one exists, {@link MessagingBackendService.route}); a bare uuid addresses nothing.
 *
 * ## Every method reaches Postgres
 *
 * All seven now have a live branch behind the gate. The contradictions that previously blocked four
 * of them are resolved in the mapping layer, not by widening a schema, so several fields come back
 * NEUTRAL rather than invented — each is documented where it is produced:
 *  - `files` — sourced from `comms.message_attachments` joined to `dm_messages`, NOT from
 *    `comms.channel_files`, because `FileItem` re-mandates `messageId`/`messageText`/`sender` as
 *    non-null and `channel_files` has no `message_id`. A file attached at channel level with no
 *    message is therefore out of scope for this projection.
 *  - `members` — `MemberRosterPage` pins `format` and `channelKind` to values meaningless for a DM
 *    but required by the shared projects SSOT; they match the fixtures so the two paths agree.
 *    Presence has no column anywhere and is always `offline`.
 *  - `contacts` — `relation` has no column in `comms`, so every contact is the neutral `dm`, the one
 *    member that is TRUE of a thread with no engagement evidence.
 *  - `settings` — the four per-event booleans map onto the sparse `notification_category_prefs` +
 *    `notification_type_mutes` pair, where a missing row and a NULL column both mean "inherit";
 *    `muteAll` maps onto the three-state `muted_until`. Auto-response service/product NAMES are
 *    unresolvable (`marketplace` is not exposed to PostgREST) and come back null.
 */

// #region Live-path helpers

/**
 * Record that a live call failed. The caller answers with a failure status, never the fixtures.
 *
 * Deliberately `console.warn` rather than a silent swallow: a permanently broken live path must not
 * be indistinguishable from a working one — which is precisely how five tables came to be
 * default-denied without anybody noticing.
 */
function liveFailed(method: string, error: unknown): void {
	const reason = error instanceof Error ? error.message : String(error);
	console.warn(`[MessagingBackendService.${method}] live call failed: ${reason}`);
}

/** The live backend is on, but this request has no identity Postgres can check (CAS M24). */
function sessionRequired<T>(): ServiceResult<T> {
	return fail(401, { message: "Sign in again to use your messages." });
}

/** The live backend is on, but it could not answer this read (CAS M24). */
function liveUnavailable<T>(): ServiceResult<T> {
	return fail(503, { message: "Messages are unavailable right now. Please try again." });
}

/** A live read's answer: the value (`null` for "no such row"), or the failure to answer with. */
type LiveAnswer<T> = { value: T | null } | { refused: ServiceResult<never> };

/** The reference clock for pre-formatted labels on the live path. */
function clock(): number {
	return Date.now();
}

/**
 * Run a cached live read, or return `undefined` to mean "the gate is off; use the fixtures".
 *
 * With the gate on the answer is always a {@link LiveAnswer}: the value — whose `null` means the
 * database was asked and said no, a real 404 — or a `401` / `503` refusal the caller returns as is.
 * Never the fixtures (CAS M24).
 */
async function liveRead<T>(
	method: string,
	actor: ReadActor | undefined,
	namespace: string,
	key: unknown,
	run: (actor: ReadActor & { accessToken: string }) => Promise<T | null>,
): Promise<LiveAnswer<T> | undefined> {
	if (!isMessagingBackendLive()) {
		const off = roadClosed(false);
		return off ? { refused: off } : undefined;
	}
	if (!actor || !canReadLive(actor)) return { refused: sessionRequired() };
	try {
		return {
			value: await cachedRead(
				messagingReadCache,
				cacheKey(tenantOf(actor), namespace, key),
				() => run(actor),
			),
		};
	} catch (error) {
		liveFailed(method, error);
		return { refused: liveUnavailable() };
	}
}

/**
 * Read through the messaging cache under the viewer's inbox version, so a participant's send (which
 * bumps it) makes the next read miss in every isolate. When the store cannot say the version in time the
 * read goes straight through rather than risk an entry the bump outdated.
 */
async function inboxCached<T>(
	actor: ReadActor,
	namespace: string,
	params: Record<string, unknown>,
	run: () => Promise<T>,
): Promise<T> {
	const v = await inboxVersionTag(actor.userId);
	if (v === null) return await run();
	return await cachedRead(
		messagingReadCache,
		cacheKey(tenantOf(actor), namespace, { ...params, v }),
		run,
	);
}

/**
 * One conversation on the live path, by its `cht-` ref or by `dm-{handle}`. A handle resolves to the
 * pair's existing thread, or to a VIRTUAL conversation (the person, no thread) — reading never mints
 * one. `null` is a genuine miss: a uuid, an unknown handle, oneself, or a thread the viewer is not in.
 */
async function liveConversation(
	actor: ReadActor & { accessToken: string },
	id: string,
	now: number,
): Promise<ConversationSummary | null> {
	const ref = await resolveThreadRef(actor, id);
	if (!ref) return null;
	if (ref.kind === "virtual") return virtualSummary(id, ref, now);
	return await fetchConversation(actor, ref.threadId, now);
}

/** The viewer's stored stub folders, as a summary mapper. */
function stubOverlay(actor: ReadActor): (c: ConversationSummary) => ConversationSummary {
	const owner = writeOwnerOf(actor);
	return (c) => withStubPhoto(withStubFolder(owner, c));
}

/** Whether a stub conversation falls under a protected engagement (it carries a request). */
function stubIsProtected(summary: ConversationSummary): boolean {
	return findConversationContext(summary, CORPUS_NOW).engagements.some((e) =>
		e.status === "pending" || e.status === "accepted"
	);
}

// #endregion

/** What a `/messages/{address}` route renders: the conversation, or where its address moved to. */
export interface ConversationRoute {
	detail: ConversationDetail;
	/** `/messages/cht-…` when the address was a `dm-{handle}` whose pair has a thread; else null. */
	location: string | null;
}

// #region Send door
/**
 * At most thirty messages a minute per sender, per process (CAS M23). Bounds a stuck double-press or
 * a scripted burst at the one door every message passes; the database throttle against direct
 * PostgREST writes is the trust track's (SEC G6).
 */
export const MESSAGE_SEND_RULE: RateLimitRule = { max: 30, windowMs: 60_000 };

const sendLimiter = new SlidingWindowLimiter(MESSAGE_SEND_RULE);

/** Overrides for {@link MessagingBackendService.sendMessage}; tests pass them. */
export interface SendDeps {
	/** The send rate limiter; defaults to the process-wide one. */
	limiter?: SlidingWindowLimiter;
}

/**
 * Where a message goes, once the door has authorised it: the write into the store that owns it, and
 * the caches that write makes stale. `insert` never throws — a failed write is its own 502. `bump`
 * drops the sender's own entries before its first await, then bumps the shared versions (the chat's, and
 * every participant's inbox the writer knows); it never rejects.
 */
interface SendTarget {
	/**
	 * Tier 1's view of this conversation (`send-screen.ts`): whether it is in its protected phase, as
	 * `comms.fn_send_is_protected` answers for the store the insert writes, and where a refusal is
	 * counted.
	 */
	screen: SendScreenPorts;
	/**
	 * The profanity mask's view of this conversation (`send-screen.ts`, Decision #683): whether it is
	 * pre-engagement, as `comms.fn_send_is_pre_engagement` answers, and the hosted check while it is on.
	 */
	profanity: ProfanityPorts;
	/**
	 * The pre-hire attachment screen's view of this conversation (`attachment-screen.ts`,
	 * Decision #684): which tiers its pictures and videos are screened for before the insert. A
	 * project room is only when a minor is part of it.
	 */
	media: AttachmentScreenPorts;
	insert: (input: SendMessageInput) => Promise<ServiceResult<SentMessage>>;
	/**
	 * After a send commits: evict the sender's reads, bump the project's version (ST6), and bump
	 * the chat's and its participants' shared versions (ruling N2). Never rejects.
	 */
	bump: () => Promise<void>;
}

/**
 * How long a send's answer waits on its version bumps. They normally settle in a few milliseconds; a slow
 * store costs the sender at most this, and the bumps finish behind the answer.
 */
const BUMP_WAIT_MS = 250;

/** Wait for `work`, but for at most `ms`. Never rejects. */
async function settleWithin(work: Promise<void>, ms: number): Promise<void> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		await Promise.race([
			work.catch(() => {}),
			new Promise<void>((resolve) => timer = setTimeout(resolve, ms)),
		]);
	} finally {
		clearTimeout(timer);
	}
}

/** The store key of a fixture room: the fixture backend has no channel id to name it by. */
function stubRoomKey(projectId: string, channelId: string): string {
	return `${projectId}/${channelId}`;
}

/** A send the door refused before anything was written. */
type Refused = { refused: ServiceResult<never> };

/**
 * The 503 a gated-off method answers in production instead of its fixture road (LD4,
 * `core/fixture-road.ts`), else `null`: with `live` false, development keeps the fixture road.
 */
function roadClosed(live: boolean): ServiceResult<never> | null {
	return live ? null : refuseFixtures("messaging");
}

/** The 429 a sender over {@link MESSAGE_SEND_RULE} receives; `details.retryAt` says when to retry. */
function admitSend(actor: ReadActor, deps: SendDeps): ServiceResult<never> | null {
	const now = Date.now();
	const decision = (deps.limiter ?? sendLimiter).take(actor.userId, now);
	if (decision.allowed) return null;
	return fail(429, {
		message: "You're sending messages too quickly. Wait a moment, then try again.",
		details: { retryAt: new Date(now + decision.retryAfterMs).toISOString() },
	});
}

/** A write's refusal, in the database's own words. */
function refusedWith(refusal: {
	status: number;
	message: string;
	errors?: Record<string, string>;
	details?: Record<string, string | number | boolean | null>;
}): ServiceResult<never> {
	return fail(refusal.status, {
		message: refusal.message,
		errors: refusal.errors,
		details: refusal.details,
	});
}

/** Drop every cached read of this tenant in `cache` — the sender's view of what they just changed. */
function bumpTenant(cache: typeof messagingReadCache | typeof projectsReadCache, actor: ReadActor) {
	invalidatePrefix(cache, tenantPrefix(tenantOf(actor)));
}

/**
 * Authorise a send: resolve the ref to the thread or room it names, as the caller, or refuse — a 401
 * without a usable session, a 404 for an address the caller cannot reach (a uuid, a thread they are
 * not in, a room they cannot see), the DM shield's refusal, or a 502 when the lookup itself failed.
 */
async function sendTargetOf(actor: ReadActor, ref: ChatRef): Promise<SendTarget | Refused> {
	return ref.kind === "thread" ? await threadTargetOf(actor, ref) : await roomTargetOf(actor, ref);
}

/** The `comms.dm_messages` half of {@link sendTargetOf}. */
async function threadTargetOf(
	actor: ReadActor,
	ref: Extract<ChatRef, { kind: "thread" }>,
): Promise<SendTarget | Refused> {
	const off = roadClosed(isMessagingBackendLive());
	if (off) return { refused: off };
	if (isMessagingBackendLive()) {
		if (!canReadLive(actor)) return { refused: sessionRequired() };
		const failed = () =>
			fail(502, { message: "That message could not be sent — please try again." });
		try {
			const [resolved, projectId] = await Promise.all([
				resolveSendThread(actor, ref.ref),
				projectStampOf(actor, ref.project),
			]);
			if (resolved === null) {
				return { refused: fail(404, { message: `No conversation found for "${ref.ref}".` }) };
			}
			if ("refusal" in resolved) return { refused: refusedWith(resolved.refusal) };
			const { thread } = resolved;
			return {
				screen: {
					phase: () => sendIsProtected(actor, "thread", thread.id, projectId),
					count: (categories) => countRefusal(actor, "message", categories),
				},
				profanity: profanityPorts(actor, "thread", thread.id),
				media: { scope: () => threadScreenScope(actor, thread.id) },
				async insert(input) {
					try {
						const outcome = await insertThreadMessage(actor, thread, input, projectId);
						if (outcome === null) return fail(404, { message: "No such conversation." });
						if ("refusal" in outcome) return refusedWith(outcome.refusal);
						return ok({ message: outcome.data, ref: thread.ref }, { message: "Message sent." });
					} catch (error) {
						liveFailed("sendMessage", error);
						return failed();
					}
				},
				async bump() {
					bumpTenant(messagingReadCache, actor);
					// A stamped message changes the project's Private Messages group too, for both sides.
					if (ref.project) bumpTenant(projectsReadCache, actor);
					// The thread's own scope wakes its open polls; every participant's inbox scope makes
					// their next inbox read miss (Decision #339 ruling N2; RED D-22).
					const members = await threadMemberIds(actor, thread.id).catch(() => []);
					await Promise.all([
						bumpChat(thread.ref, [actor.userId, ...members]),
						ref.project ? touchProjects([ref.project]) : undefined,
					]);
				},
			};
		} catch (error) {
			liveFailed("sendMessage", error);
			return { refused: failed() };
		}
	}

	const conversationId = ref.ref;
	if (!findConversationMessagePage({ conversationId })) {
		return { refused: fail(404, { message: "No such conversation." }) };
	}
	const summary = findConversationSummary(conversationId);
	return {
		// The stub twin of the phase door: the predicate its own mask reads (`stubThreadSend`).
		screen: {
			phase: () => Promise.resolve(summary !== null && stubIsProtected(summary)),
			count: () => Promise.resolve(),
		},
		// The fixtures hold no escrow to tell a pre-engagement thread by; the live door masks.
		profanity: NO_PROFANITY_MASK,
		// Fixture files have no stored bytes to screen; the live thread is where the scope is read.
		media: NOT_SCREENED,
		insert: (input) => Promise.resolve(stubThreadSend(actor, conversationId, input)),
		// The stub store is per sender, so the only inbox a fixture send changes is the sender's own.
		bump: () => bumpChat(conversationId, [actor.userId]),
	};
}

/**
 * The fixture backend's thread send. A reply's original must be a message of THIS conversation —
 * its fixture history or the viewer's own sent overlay — or the send is the one `replyRefusal`,
 * resolved BEFORE the folder promotion below, so a refused send changes nothing, as a refused insert
 * changes nothing live.
 */
function stubThreadSend(
	actor: ReadActor,
	conversationId: string,
	input: SendMessageInput,
): ServiceResult<SentMessage> {
	const owner = writeOwnerOf(actor);
	const replyTo = input.replyToId === null ? null : replyFromMessage(
		findConversationMessage(conversationId, input.replyToId) ??
			findSentConversationMessage(owner, conversationId, input.replyToId),
	);
	if (input.replyToId !== null && !replyTo) return refusedWith(replyRefusal());
	const summary = findConversationSummary(conversationId);
	// The stub twins of the BEFORE INSERT triggers on comms.dm_messages: the protected phase's
	// contact filter (which drops the formatting of a body it rewrites — `buildStubConversationMessage`
	// keeps a Delta only while it spells the stored text), and a reply moving the sender's own copy
	// of a request into Primary.
	const masked = maskPii(
		input.text,
		summary && stubIsProtected(summary) ? undefined : PII_FINANCIAL_CATEGORIES,
	).masked;
	if (summary) promoteStubOnSend(owner, summary.id, withStubFolder(owner, summary).folder);
	const message = buildStubConversationMessage(
		{ ...input, conversationId, text: masked },
		stubViewerSender(),
		sentConversationCount(owner, conversationId),
		Date.now(),
		replyTo,
	);
	appendConversationMessage(owner, conversationId, message);
	// A first message to somebody the corpus has no thread for (a profile's Message control) is
	// what CREATES the conversation, so it is remembered here — or it would post fine and never
	// join the inbox list. Only a synthesised DM: a corpus thread already lists, and remembering it
	// would replace its row with a poorer summary. Idempotent, so a second message is free.
	const handle = dmHandleOf(conversationId);
	if (handle && !isCorpusConversation(conversationId)) {
		const contact = findContact(handle);
		if (contact) rememberCreatedDm(actor, contact);
	}
	return ok({ message }, { message: "Message sent." });
}

/**
 * The `comms.project_messages` half of {@link sendTargetOf} — the project chat's write, moved here
 * from `ProjectBackendService.sendMessage` with its validation and refusals, behind its own gate
 * (`PROJECTS_BACKEND_LIVE`, the store's).
 */
async function roomTargetOf(
	actor: ReadActor,
	ref: Extract<ChatRef, { kind: "room" }>,
): Promise<SendTarget | Refused> {
	const projectId = ref.ref;
	const channelId = ref.channel;
	const off = roadClosed(isProjectsBackendLive());
	if (off) return { refused: off };
	if (isProjectsBackendLive()) {
		if (!canReadLive(actor)) {
			return {
				refused: fail(401, { message: "Your session has expired — sign in again to save this." }),
			};
		}
		const failed = () =>
			fail(502, { message: "That change could not be saved — please try again." });
		try {
			const room = await resolveSendRoom(actor, projectId, channelId);
			if (!room) {
				return { refused: fail(404, { message: `No channel found for "${channelId}".` }) };
			}
			return {
				screen: {
					phase: () => sendIsProtected(actor, "room", room),
					count: (categories) => countRefusal(actor, "message", categories),
				},
				profanity: profanityPorts(actor, "room", room),
				// The creative safe harbor: a project room is screened only when a minor is part of it
				// (Decision #148, #684).
				media: { scope: () => roomScreenScope(actor, room) },
				async insert(input) {
					try {
						const outcome = await insertRoomMessage(actor, room, input);
						if (outcome === null) {
							return fail(404, { message: `No channel found for "${channelId}".` });
						}
						if ("refusal" in outcome) return refusedWith(outcome.refusal);
						return ok({ message: outcome.data }, { message: "Message sent." });
					} catch (error) {
						liveFailed("sendMessage", error);
						return failed();
					}
				},
				// A room lists in no inbox: its own scope wakes its open polls, and the project's version
				// re-keys every member's cached page (ST6).
				async bump() {
					bumpTenant(projectsReadCache, actor);
					await Promise.all([touchProjects([projectId]), bumpChat(room, [])]);
				},
			};
		} catch (error) {
			liveFailed("sendMessage", error);
			return { refused: failed() };
		}
	}

	if (!findMessagePage({ projectId, channelId })) {
		return { refused: fail(404, { message: "No such project channel." }) };
	}
	return {
		// The fixture room masks nothing (`stubRoomSend`), so Tier 1 has no phase to refuse in either.
		screen: UNPROTECTED,
		profanity: NO_PROFANITY_MASK,
		media: NOT_SCREENED,
		insert: (input) => Promise.resolve(stubRoomSend(actor, projectId, channelId, input)),
		bump() {
			bumpTenant(projectsReadCache, actor);
			return bumpChat(stubRoomKey(projectId, channelId), []);
		},
	};
}

/**
 * The fixture backend's room send. A reply's original is resolved under the live rule — a message of
 * THIS channel, or the one `replyRefusal` (422 on `replyToId`): the channel's whole fixture history,
 * then the viewer's own sent overlay, which together are everything the stub feed can show; a system
 * notice is not repliable, having no live counterpart to point at.
 */
function stubRoomSend(
	actor: ReadActor,
	projectId: string,
	channelId: string,
	input: SendMessageInput,
): ServiceResult<SentMessage> {
	const owner = projectWriteOwnerOf(actor);
	const replyTo = input.replyToId === null ? null : replyFromMessage(
		findChannelMessage(projectId, channelId, input.replyToId) ??
			findSentMessage(owner, projectId, channelId, input.replyToId),
	);
	if (input.replyToId !== null && !replyTo) return refusedWith(replyRefusal());
	const message = buildStubMessage(
		{ ...input, projectId, channelId },
		viewerSenderFor(projectId, channelId),
		sentMessageCount(owner, projectId, channelId),
		Date.now(),
		replyTo,
	);
	appendChannelMessage(owner, projectId, channelId, message);
	return ok({ message }, { message: "Message sent." });
}
// #endregion

// #region Live updates (the long-poll)
/** Overrides for {@link MessagingBackendService.since}: the request's signal, and a test's short hold. */
export interface SinceOptions {
	/** How long an up-to-date poll is held before it answers unchanged; {@link SINCE_HOLD_MS}. */
	holdMs?: number;
	/** Aborts the hold — the client went away (the route passes the request's own signal). */
	signal?: AbortSignal;
}

/** What one poll came to; the route answers `200` with `since` when `changed`, else `304`. */
export interface SinceAnswer {
	/** Whether the chat moved past the client's tag: a new message, or a message changed in place. */
	changed: boolean;
	/** What moved (nothing when unchanged), and the newest id and change mark to poll from next. */
	since: ChatSince;
	/** Seconds the client waits before its next poll when the server could not hold this one (no store). */
	retryAfter: number | null;
}

/** The messages after a client's newest, as one look reads them. */
type SinceMessages = { messages: ChatMessage[]; truncated: boolean };

/**
 * The changes after a client's mark — edits and tombstones, and messages whose reactions moved
 * (PRD-E20) — and the mark to read from next.
 */
type SinceChanges = {
	changes: MessageChange[];
	reactions: ReactionChange[];
	mark: string | null;
	truncated: boolean;
};

/**
 * One chat, as the long-poll reads it: the version scope its writes bump, its newest message id
 * (`undefined` once the viewer can no longer read it), the messages after an anchor, the messages
 * changed in place after a mark (PROJECTS CH1's edits and tombstones, and reactions added or taken
 * back), and the viewer's caches that news in it makes stale. The reads THROW on a query failure.
 */
interface SinceSource {
	scope: readonly string[];
	newest(): Promise<string | null | undefined>;
	after(anchor: string | null): Promise<SinceMessages>;
	/** The changes after `mark`; a client naming none is read from the source's own first mark. */
	changes(mark: string | null): Promise<SinceChanges>;
	stale(): void;
}

/** A conversation's address that names nothing this viewer can read. */
const NO_CONVERSATION: Refused = { refused: fail(404, { message: "No such conversation." }) };

/**
 * The messages of an in-memory feed after `anchor`, at most {@link SINCE_MAX_MESSAGES}: the fixture
 * twin of the forward keyset, with the same fail-open — an anchor not in the list answers its newest.
 */
function listAfter(list: readonly ChatMessage[], anchor: string | null): SinceMessages {
	const at = anchor === null ? -1 : list.findIndex((m) => m.id === anchor);
	if (anchor !== null && at === -1) {
		return { messages: list.slice(-SINCE_MAX_MESSAGES), truncated: false };
	}
	const rest = list.slice(at + 1);
	return {
		messages: rest.slice(0, SINCE_MAX_MESSAGES),
		truncated: rest.length > SINCE_MAX_MESSAGES,
	};
}

/**
 * The fixture backend's changes to the messages of `feed` after mark `s<n>` (any other mark, or none,
 * reads from the start: re-applying a change is harmless), and the viewer's sequence as the next mark.
 * Reactions are live only (`setReaction` is a 503 on fixtures), so none ever moves here.
 */
function stubChangesAfter(
	actor: ReadActor,
	feed: readonly ChatMessage[],
	mark: string | null,
): SinceChanges {
	const after = mark && /^s\d+$/.test(mark) ? Number(mark.slice(1)) : 0;
	const { changes, seq } = stubMessageChangesAfter(actor, after, new Set(feed.map((m) => m.id)));
	const kept = changes.slice(0, SINCE_MAX_MESSAGES);
	return {
		changes: kept,
		reactions: [],
		mark: seq > 0 ? `s${seq}` : null,
		truncated: changes.length > SINCE_MAX_MESSAGES,
	};
}

/**
 * The mark a live change read starts from: the client's own, or for a client naming none (or a
 * fixture mark), {@link firstChangeMark}.
 */
function liveMarkOf(mark: string | null): string {
	return mark && mark.endsWith("Z") ? mark : firstChangeMark();
}

/** The messages of a live thread after `anchor`, mapped exactly as the feed's page maps them. */
async function threadMessagesAfter(
	actor: ReadActor & { accessToken: string },
	threadId: string,
	ref: string,
	anchor: string | null,
): Promise<SinceMessages> {
	const { rows, parties, originals, truncated } = await fetchThreadMessagesAfter(
		actor,
		threadId,
		anchor,
		SINCE_MAX_MESSAGES,
	);
	if (rows.length === 0) return { messages: [], truncated: false };
	const ids = rows.map((r) => r.id);
	const [interactions, attachments] = await Promise.all([
		fetchMessageInteractions(actor, ids),
		fetchMessageAttachments(actor, "comms.dm_messages", ids),
	]);
	const page = toMessagePage(
		ref,
		rows,
		parties,
		actor.userId,
		false,
		clock(),
		interactions,
		originals,
		attachments,
	);
	return { messages: page.messages, truncated };
}

/** A live thread's changes after `mark`, as the caller may read them. */
function threadChangesAfter(
	actor: ReadActor & { accessToken: string },
	threadId: string,
	mark: string | null,
): Promise<SinceChanges> {
	return fetchChangesAfter(
		commsClient(actor),
		THREAD_CHANGES,
		threadId,
		liveMarkOf(mark),
		actor.userId,
	);
}

/** The `comms.dm_messages` half of {@link sinceSourceOf}. */
async function threadSinceSource(
	actor: ReadActor,
	ref: Extract<ChatRef, { kind: "thread" }>,
): Promise<SinceSource | Refused> {
	if (!isMessagingBackendLive()) {
		const off = roadClosed(false);
		if (off) return { refused: off };
		const conversationId = ref.ref;
		// The feed exactly as the viewer's page draws it: their sent messages and their own changes.
		const feed = () => {
			const page = findConversationMessagePage({ conversationId });
			return page
				? overlayStubMessageChanges(overlayConversationPage(page, true, actor), actor).messages
				: [];
		};
		if (!findConversationMessagePage({ conversationId })) return NO_CONVERSATION;
		return {
			scope: chatScope(conversationId),
			newest: () => Promise.resolve(feed().at(-1)?.id ?? null),
			after: (anchor) => Promise.resolve(listAfter(feed(), anchor)),
			changes: (mark) => Promise.resolve(stubChangesAfter(actor, feed(), mark)),
			stale() {},
		};
	}
	if (!canReadLive(actor)) return { refused: sessionRequired() };
	const live = actor;
	const resolved = await resolveThreadRef(live, ref.ref);
	if (!resolved) return NO_CONVERSATION;
	const stale = () => {
		bumpTenant(messagingReadCache, live);
		if (ref.project) bumpTenant(projectsReadCache, live);
	};
	if (resolved.kind === "thread") {
		return {
			scope: chatScope(resolved.ref),
			newest: () => threadNewestId(live, resolved.threadId),
			after: (anchor) => threadMessagesAfter(live, resolved.threadId, resolved.ref, anchor),
			changes: (mark) => threadChangesAfter(live, resolved.threadId, mark),
			stale,
		};
	}
	// A pair with no thread yet: whoever writes first creates it, and that bumps every participant's
	// inbox, this viewer's included — so the wait is on the viewer's inbox, and each look re-resolves.
	const thread = () => resolveLiveThread(live, ref.ref);
	return {
		scope: inboxScope(live.userId),
		async newest() {
			const t = await thread();
			return t ? await threadNewestId(live, t.id) : null;
		},
		async after(anchor) {
			const t = await thread();
			return t
				? await threadMessagesAfter(live, t.id, t.ref, anchor)
				: { messages: [], truncated: false };
		},
		async changes(mark) {
			const t = await thread();
			return t
				? await threadChangesAfter(live, t.id, mark)
				: { changes: [], reactions: [], mark: liveMarkOf(mark), truncated: false };
		},
		stale,
	};
}

/** The `comms.project_messages` half of {@link sinceSourceOf}. */
async function roomSinceSource(
	actor: ReadActor,
	ref: Extract<ChatRef, { kind: "room" }>,
): Promise<SinceSource | Refused> {
	const projectId = ref.ref;
	const channelId = ref.channel;
	const noRoom: Refused = { refused: fail(404, { message: "No such project channel." }) };
	if (!isProjectsBackendLive()) {
		const off = roadClosed(false);
		if (off) return { refused: off };
		const feed = () => {
			const page = findMessagePage({ projectId, channelId });
			return page
				? overlayStubMessageChanges(overlayMessagePage(page, projectId, true, actor), actor)
					.messages
				: [];
		};
		if (!findMessagePage({ projectId, channelId })) return noRoom;
		return {
			scope: chatScope(stubRoomKey(projectId, channelId)),
			newest: () => Promise.resolve(feed().at(-1)?.id ?? null),
			after: (anchor) => Promise.resolve(listAfter(feed(), anchor)),
			changes: (mark) => Promise.resolve(stubChangesAfter(actor, feed(), mark)),
			stale() {},
		};
	}
	if (!canReadLive(actor)) {
		return { refused: fail(401, { message: "Your session has expired — sign in again." }) };
	}
	const live = actor;
	// The room a project segment names cannot change under a poll; RLS still gates every read below.
	const room = await cachedRead(
		messagingReadCache,
		cacheKey(tenantOf(live), "messaging.since.room", { projectId, channelId }),
		() => resolveSendRoom(live, projectId, channelId),
	);
	if (!room) return noRoom;
	return {
		scope: chatScope(room),
		newest: () => fetchChannelNewestId(live, room),
		after: (anchor) => fetchChannelMessagesAfter(live, room, anchor, SINCE_MAX_MESSAGES),
		changes: (mark) =>
			fetchChangesAfter(commsClient(live), ROOM_CHANGES, room, liveMarkOf(mark), live.userId),
		stale: () => bumpTenant(projectsReadCache, live),
	};
}

/** Resolve the chat a poll names, as the caller, or refuse it — the send door's own resolution. */
function sinceSourceOf(actor: ReadActor, ref: ChatRef): Promise<SinceSource | Refused> {
	return ref.kind === "thread" ? threadSinceSource(actor, ref) : roomSinceSource(actor, ref);
}

/**
 * One look at a chat against the client's tag; `null` once the viewer cannot read it. The newest id
 * and the changes are read side by side; the messages after the anchor only when the newest moved.
 * A change (or a reaction change) to a message the answer also carries is dropped, because the
 * message is already as the change left it.
 */
async function lookSince(
	source: SinceSource,
	tag: SinceTag | null,
): Promise<{ changed: boolean; since: ChatSince } | null> {
	const anchor = tag?.newest ?? null;
	const [newest, moved] = await Promise.all([source.newest(), source.changes(tag?.mark ?? null)]);
	if (newest === undefined) return null;
	const { messages, truncated } = newest === anchor || newest === null
		? { messages: [], truncated: false }
		: await source.after(anchor);
	const carried = new Set(messages.map((m) => m.id));
	const changes = moved.changes.filter((c) => !carried.has(c.id));
	const reactions = moved.reactions.filter((r) => !carried.has(r.id));
	const changed = newest !== anchor || moved.changes.length > 0 || moved.reactions.length > 0;
	// A truncated answer continues from its last message, so the next poll picks up the rest.
	const next = truncated ? messages[messages.length - 1]?.id ?? newest : newest;
	return {
		changed,
		since: {
			messages,
			changes,
			reactions,
			truncated: truncated || moved.truncated,
			newest: next,
			mark: moved.mark,
		},
	};
}
// #endregion

/**
 * The fixture path's group photo: the conversation is a fixture, but the picture is real — it is cut
 * from the caller's own media library into the public bucket (media has no fixture path), then hung
 * on the fixture group for this process. `null` on success, else the failure to answer with.
 */
async function applyStubGroupPhoto(
	conversationId: string,
	photo: GroupPhotoInput,
	actor: ReadActor,
): Promise<ServiceResult<GroupPhotoSet> | null> {
	if (!canReadLive(actor)) {
		return fail(401, { message: "Sign in to use your media library." });
	}
	try {
		const rendered = await renderGroupPhoto(actor, photo);
		if ("refusal" in rendered) {
			return fail(rendered.refusal.status, {
				message: rendered.refusal.message,
				errors: rendered.refusal.errors,
			});
		}
		setStubGroupPhoto(conversationId, rendered.data.url);
		return null;
	} catch (error) {
		liveFailed("groupPhoto.stub", error);
		return fail(503, { message: "The photo couldn't be processed right now. Try again." });
	}
}

// #region Editing and deleting a message (PROJECTS CH1)
/** The two acts an author has on a sent message. */
type MessageAct = "edit" | "delete";

/**
 * The one path both acts take. Live, through the door the message's own store is gated by (a thread
 * by `MESSAGING_BACKEND_LIVE`, a room by `PROJECTS_BACKEND_LIVE`, exactly as the send is): the door
 * finds the message by id and decides everything, and the ref only says whose caches to drop. The
 * fixture path finds the message in the chat the ref names and refuses with {@link messageEditOffer},
 * the doors' rule, against the seeded window.
 */
async function changeMessage(
	actor: ReadActor,
	messageId: string,
	ref: ChatRef,
	act: MessageAct,
	input: Pick<EditMessage, "text" | "delta"> | null,
): Promise<ServiceResult<{ change: MessageChange }>> {
	if (actor.userId.length === 0) return fail(401, { message: "Sign in to change a message." });
	const done = act === "edit" ? "Message edited." : "Message deleted.";
	const live = ref.kind === "thread" ? isMessagingBackendLive() : isProjectsBackendLive();
	const off = roadClosed(live);
	if (off) return off;
	if (live) {
		if (!canReadLive(actor)) return sessionRequired();
		try {
			const outcome = act === "edit" && input
				? await editLiveMessage(actor, messageId, input)
				: await deleteLiveMessage(actor, messageId);
			if (outcome === null) return fail(404, { message: "No such message." });
			if ("refusal" in outcome) return refusedWith(outcome.refusal);
			await settleWithin(bumpAfterChange(actor, ref), BUMP_WAIT_MS);
			return ok({ change: outcome.data }, { message: done });
		} catch (error) {
			liveFailed(act === "edit" ? "editMessage" : "deleteMessage", error);
			return fail(502, {
				message: act === "edit"
					? "That edit could not be saved — please try again."
					: "That message could not be deleted — please try again.",
			});
		}
	}

	const found = ref.kind === "thread"
		? findConversationMessage(ref.ref, messageId) ??
			findSentConversationMessage(writeOwnerOf(actor), ref.ref, messageId)
		: findChannelMessage(ref.ref, ref.channel, messageId) ??
			findSentMessage(projectWriteOwnerOf(actor), ref.ref, ref.channel, messageId);
	if (!found) return fail(404, { message: "No such message." });
	const message = withStubMessageChange(actor, found);
	const offer = messageEditOffer(message, DEFAULT_MESSAGE_EDIT_RULES, Date.now());
	const refusal = act === "edit" ? offer.edit : offer.delete;
	if (refusal) {
		return fail(refusal === "not_own" ? 403 : 409, {
			message: messageEditRefusalText(refusal, DEFAULT_MESSAGE_EDIT_RULES),
		});
	}
	const change: MessageChange = act === "edit" && input
		? stubEdit(ref, message, input)
		: { id: message.id, text: "", delta: null, editedAt: message.editedAt ?? null, deleted: true };
	recordStubMessageChange(actor, change);
	bumpTenant(ref.kind === "thread" ? messagingReadCache : projectsReadCache, actor);
	// The viewer's other tab polls this chat too; the stub store is theirs alone.
	await settleWithin(
		bumpChat(ref.kind === "thread" ? ref.ref : stubRoomKey(ref.ref, ref.channel), [actor.userId]),
		BUMP_WAIT_MS,
	);
	return ok({ change }, { message: done });
}

/**
 * The fixture edit: the stub send's own contact filter for a protected thread (which drops the
 * formatting of a body it rewrites, as `comms.tg_mask_dm_message_pii` does), and no write at all for
 * an edit that changes nothing, as the door writes none.
 */
function stubEdit(
	ref: ChatRef,
	message: ChatMessage,
	input: Pick<EditMessage, "text" | "delta">,
): MessageChange {
	const summary = ref.kind === "thread" ? findConversationSummary(ref.ref) : null;
	const text = maskPii(
		input.text,
		summary && stubIsProtected(summary) ? undefined : PII_FINANCIAL_CATEGORIES,
	).masked;
	const delta = text === input.text ? input.delta : null;
	const same = text === message.text && JSON.stringify(delta) === JSON.stringify(message.delta);
	return {
		id: message.id,
		text,
		delta,
		editedAt: same ? message.editedAt ?? null : new Date().toISOString(),
		deleted: false,
	};
}

/**
 * After an edit or a delete commits: drop the author's cached reads of the chat, bump the project's
 * version when it has one (ST6), and bump the chat's own scope and each participant's inbox scope, so
 * every open poll of the chat wakes and carries the change (Decision #339 ruling N2). The chat is the
 * one the client named; the door found the message by its id, so a ref naming another chat only wakes
 * the wrong polls, and the right ones still find the change at their next look. Never rejects.
 */
async function bumpAfterChange(
	actor: ReadActor & { accessToken: string },
	ref: ChatRef,
): Promise<void> {
	if (ref.kind === "thread") {
		bumpTenant(messagingReadCache, actor);
		if (ref.project) bumpTenant(projectsReadCache, actor);
		const chat = async () => {
			const thread = await resolveThreadRef(actor, ref.ref).catch(() => null);
			if (thread?.kind !== "thread") return;
			const members = await threadMemberIds(actor, thread.threadId).catch(() => []);
			await bumpChat(thread.ref, [actor.userId, ...members]);
		};
		await Promise.all([chat(), ref.project ? touchProjects([ref.project]) : undefined]);
		return;
	}
	bumpTenant(projectsReadCache, actor);
	const room = async () => {
		const channel = await resolveSendRoom(actor, ref.ref, ref.channel).catch(() => null);
		if (channel) await bumpChat(channel, []);
	};
	await Promise.all([room(), touchProjects([ref.ref])]);
}
// #endregion

export class MessagingBackendService {
	/**
	 * A filtered, paged page of the viewer's conversations (the inbox sidebar list).
	 *
	 * Live, the ROWS are cached once per tenant and the params are applied after (RED D-13): a key
	 * that carried the params made every page, folder, search and filter of one inbox refetch the
	 * whole inbox. A send, a move or a read mark drops the tenant's entries, rows included, and the key
	 * carries the viewer's inbox version, so another participant's send makes it miss too (D-22).
	 */
	static async conversations(
		params: ConversationListParams,
		actor: ReadActor,
	): Promise<ServiceResult<{ page: ConversationListPage }>> {
		if (!isMessagingBackendLive()) {
			const off = roadClosed(false);
			if (off) return off;
			// Created-this-process conversations join the corpus page once they carry a message.
			return ok({
				page: overlayCreatedConversations(
					findConversations(params, stubOverlay(actor)),
					params,
					actor,
				),
			});
		}
		if (!canReadLive(actor)) return sessionRequired();
		try {
			const rows = await inboxCached(
				actor,
				"messaging.conversations",
				{},
				() => fetchConversations(actor, clock()),
			);
			return ok({ page: applyConversationParams(rows, params) });
		} catch (error) {
			liveFailed("conversations", error);
			return liveUnavailable();
		}
	}

	/** The single-conversation metadata for the conversation view header + Members tab. */
	static async conversation(
		id: string,
		actor: ReadActor,
	): Promise<ServiceResult<{ detail: ConversationDetail }>> {
		const off = roadClosed(isMessagingBackendLive());
		if (off) return off;
		if (isMessagingBackendLive()) {
			if (!canReadLive(actor)) return sessionRequired();
			try {
				const summary = await inboxCached(
					actor,
					"messaging.conversation",
					{ id },
					() => liveConversation(actor, id, clock()),
				);
				if (summary) return ok({ detail: toDetail(summary) });
				// A live miss is a genuine 404 — the viewer is not a participant, or the thread does not
				// exist. Falling through to the fixtures here would answer a real "no" with a fabricated
				// "yes", which is the one degradation that would be a disclosure rather than a courtesy.
				return fail(404, { message: "No such conversation." });
			} catch (error) {
				liveFailed("conversation", error);
				return liveUnavailable();
			}
		}
		const detail = findConversationDetail(id, stubOverlay(actor));
		if (!detail) return fail(404, { message: "No such conversation." });
		return ok({ detail });
	}

	/**
	 * What `/messages/{address}` answers (Decision #339 ruling N1; CAS M25 / D9): the conversation, at
	 * its `cht-` address; a `303` to the pair's `cht-` thread for a `dm-{handle}` that has one
	 * (`location`); a `dm-{handle}` with no thread yet renders the VIRTUAL conversation, whose first
	 * message creates it; and anything else — a uuid, a thread the viewer is not in, an unknown
	 * handle — is a real `404`. The fixture backend keeps its own ids and never redirects.
	 */
	static async route(
		address: string,
		actor: ReadActor,
	): Promise<ServiceResult<ConversationRoute>> {
		const read = await MessagingBackendService.conversation(address, actor);
		if (!read.ok || !read.data) return fail(read.status, { message: read.message });
		const { detail } = read.data;
		if (detail.id !== address && isSlug(detail.id, "thread")) {
			return ok({ detail, location: conversationPath(detail.id) }, { status: 303 });
		}
		return ok({ detail, location: null });
	}

	/** A bottom-anchored page of a conversation's messages (the chat feed). */
	static async messages(
		params: ConversationMessageParams,
		actor: ReadActor,
	): Promise<ServiceResult<{ page: MessagePage }>> {
		const off = roadClosed(isMessagingBackendLive());
		if (off) return off;
		if (isMessagingBackendLive()) {
			if (!canReadLive(actor)) return sessionRequired();
			try {
				const page = await inboxCached(actor, "messaging.messages", { ...params }, async () => {
					const ref = await resolveThreadRef(actor, params.conversationId);
					if (!ref) return null;
					// A conversation with nobody's message in it yet: the empty feed + composer, never the
					// fixtures — a fabricated history under a real person's name would be a lie.
					if (ref.kind === "virtual") {
						return toMessagePage(
							params.conversationId,
							[],
							new Map(),
							actor.userId,
							false,
							clock(),
						);
					}
					const { rows, parties, hasMore, originals } = await fetchThreadMessages(
						actor,
						ref.threadId,
						params.before,
						params.limit,
					);
					// Reactions, pins and favourites, and the files attached, for the whole page — issued
					// after the rows because both need their ids, and side by side because neither needs
					// the other.
					const ids = rows.map((r) => r.id);
					const [interactions, attachments, edits] = await Promise.all([
						fetchMessageInteractions(actor, ids),
						fetchMessageAttachments(actor, "comms.dm_messages", ids),
						// What the thread lets its authors do (PROJECTS CH1); a failed read offers nothing.
						liveMessageEditRules(actor, ref.threadId).catch(() => null),
					]);
					return toMessagePage(
						params.conversationId,
						rows,
						parties,
						actor.userId,
						hasMore,
						clock(),
						interactions,
						originals,
						attachments,
						edits,
					);
				});
				if (!page) return fail(404, { message: "No such conversation." });
				return ok({ page });
			} catch (error) {
				liveFailed("messages", error);
				return liveUnavailable();
			}
		}
		const page = findConversationMessagePage(params);
		if (!page) return fail(404, { message: "No such conversation." });
		// The stub store folds this viewer's sent messages onto the latest page — the fixture pool is
		// never mutated, so without this a message sent a moment ago would vanish on reload.
		return ok({
			page: overlayStubMessageChanges(overlayConversationPage(page, !params.before, actor), actor),
		});
	}

	/**
	 * The ONE send door (Decision #339 ruling N1; CAS M3): post one message wherever `ref` names — a
	 * thread into `comms.dm_messages`, a project room into `comms.project_messages`. Both send routes,
	 * the profile's floating messenger, the pop-out chat, the project chat, a hire's intro and a new
	 * conversation's opening message all come through here. The two stores stay separate; this is
	 * where a message is dispatched to the one that owns it.
	 *
	 * The shape is kept plain on purpose — parse, authorise, screen, insert, bump — so the trust
	 * track's pre-filter (SEC §2.3) has exactly one place to go. Screening is Tier 1
	 * (`send-screen.ts`; Decision #147, Decision #340 rulings T2.1 and T4, Decision #683): a bank or
	 * payment detail is refused in every phase, and a contact detail sent into a protected conversation
	 * (`comms.fn_send_is_protected`), each with a `422` naming what was found; nothing is stored and the
	 * refusal is counted. Outside the phase a contact detail is sent as written. A message sent while the
	 * conversation is pre-engagement (`comms.fn_send_is_pre_engagement`) has its profanity masked before
	 * the insert, never refused.
	 *
	 *  1. **Parse** — an identity (401) and the per-sender rate limit, thirty a minute (CAS M23, a 429
	 *     with `details.retryAt`). The routes have already parsed the payload with Zod.
	 *  2. **Authorise** — the ref resolves, as the caller, to a thread they are in (a `cht-` ref; a
	 *     `dm-{handle}`, whose first message creates the pair's thread through
	 *     `get_or_create_dm_thread`) or to a room they can see; anything else — a uuid included — is a
	 *     404.
	 *  3. **Insert** — RLS pins the author and membership again. A reply's original must be a message
	 *     of THIS conversation on every branch, or the send is the one `replyRefusal` (422 on
	 *     `replyToId`). A live write that THROWS is a 502, never a fall-through to the stub: storing the
	 *     message in memory and answering `ok` for a row Postgres never accepted is the one outcome
	 *     worse than reporting a failure.
	 *  4. **Bump and notify** — after the insert commits: the sender's read caches at once, then the
	 *     shared versions (the chat's own scope, which wakes every open poll of it, and each participant's
	 *     inbox scope; Decision #339 ruling N2), waited on for at most {@link BUMP_WAIT_MS}.
	 *     `message.*` notifications are the database's (MS4).
	 *
	 * A thread's answer carries its `cht-` ref, so a page opened on `/messages/dm-<handle>` can move to
	 * the thread its first message created. On the fixture backend each store's stub answers and keeps
	 * its own ids; the stub appends to the per-process store its feed folds back onto the latest page.
	 */
	static async sendMessage(
		actor: ReadActor,
		ref: ChatRef,
		input: SendMessageInput,
		deps: SendDeps = {},
	): Promise<ServiceResult<SentMessage>> {
		if (actor.userId.length === 0) {
			return fail(401, { message: "Sign in to send a message." });
		}
		const limited = admitSend(actor, deps);
		if (limited) return limited;

		const target = await sendTargetOf(actor, ref);
		if ("refused" in target) return target.refused;

		// Tier 1 (SEC §2.3; Decision #340, ruling T2.1): a contact detail sent into a protected
		// conversation is refused here, before either store is written, and counted (ruling T4).
		const screened = await screenSend(input.text, target.screen);
		if (screened) return refusedWith(screened);

		// The pre-hire attachment screen (Decision #684): before a hire, a picture or video is screened
		// for exposed nudity, and on a first contact for suggestive media too, before either store is
		// written.
		const blocked = await screenAttachments(
			actor,
			[...input.attachmentIds, ...input.linkedFileIds],
			target.media,
		);
		if (blocked) return refusedWith(blocked);

		// The pre-engagement profanity mask (Decision #683): stored masked, never refused.
		const outbound = await maskSendProfanity(input, target.profanity);
		const sent = await target.insert(outbound);
		if (sent.ok) await settleWithin(target.bump(), BUMP_WAIT_MS);
		return sent;
	}

	/**
	 * The live-update long-poll (`GET /api/messaging/since`; Decision #339 ruling N2, CAS M6): has the
	 * chat `ref` names moved past `tag` — the newest message id the client holds, and the newest change
	 * it has been sent (its mark)?
	 *
	 *  1. **Resolve** the chat as the caller, exactly as the send door does: a guest is a 401, a
	 *     conversation or room they cannot read (a uuid, a thread they are not in) a 404.
	 *  2. **Watch** the chat's shared version, BEFORE the first read, so a write that commits between the
	 *     read and the wait still wakes it.
	 *  3. **Look**: the newest id is one indexed read (`dm_threads.last_message_id`; for a room, its
	 *     newest row), and beside it the messages changed in place after the mark — edited, or deleted
	 *     for everyone (PROJECTS CH1), or reacted to (a reaction added or taken back, PRD-E20) — three
	 *     index probes (`live-changes.ts`). If either moved, answer at once: the messages after the
	 *     anchor (at most fifty, oldest first, through the pager's own cursor resolution) and the
	 *     changes (at most fifty, as each message now stands; a reaction change as the message's
	 *     buckets for this viewer), `truncated` past either.
	 *  4. **Hold** an up-to-date request on the watch for up to `holdMs` (25 s), re-read once on wake
	 *     or timeout, and answer changed or unchanged. Without a store nothing can be waited on: the answer
	 *     is immediate and says to poll again in {@link SINCE_RETRY_AFTER_S} seconds.
	 *
	 * News in the chat also drops the viewer's own cached reads, so the inbox lane's re-read that
	 * follows sees it. A write made outside the doors (an auto-reply trigger, SQL) bumps nothing: the
	 * hold's closing re-read and the client's next poll find it.
	 */
	static async since(
		actor: ReadActor,
		ref: ChatRef,
		tag: SinceTag | null,
		options: SinceOptions = {},
	): Promise<ServiceResult<SinceAnswer>> {
		if (actor.userId.length === 0) {
			return fail(401, { message: "Sign in to read your messages." });
		}
		let watch: Awaited<ReturnType<typeof watchCacheVersion>> = null;
		try {
			const source = await sinceSourceOf(actor, ref);
			if ("refused" in source) return source.refused;
			watch = await watchCacheVersion(source.scope);
			let look = await lookSince(source, tag);
			if (look && !look.changed && watch && !options.signal?.aborted) {
				await watch.changed(options.holdMs ?? SINCE_HOLD_MS, options.signal);
				if (!options.signal?.aborted) look = await lookSince(source, tag);
			}
			if (!look) return NO_CONVERSATION.refused;
			if (look.changed) source.stale();
			return ok({
				changed: look.changed,
				since: look.since,
				retryAfter: watch ? null : SINCE_RETRY_AFTER_S,
			});
		} catch (error) {
			liveFailed("since", error);
			return liveUnavailable();
		} finally {
			watch?.close();
		}
	}

	/**
	 * Move a conversation between the viewer's own folders (Primary · Requests · Archived) —
	 * `POST /api/messaging/conversations/[id]/folder`. Live, through `comms.set_dm_inbox_folder`, which
	 * writes only the caller's own participant row; a conversation with no thread yet has nothing to
	 * file and is a 404. A thrown write is a 502, never a fall-through to the stub.
	 */
	static async setFolder(
		conversationId: string,
		folder: InboxFolder,
		actor: ReadActor,
	): Promise<ServiceResult<ConversationFolderSet>> {
		if (actor.userId.length === 0) {
			return fail(401, { message: "Sign in to organise your conversations." });
		}
		const off = roadClosed(isMessagingBackendLive());
		if (off) return off;
		if (isMessagingBackendLive()) {
			if (!canReadLive(actor)) return sessionRequired();
			try {
				const outcome = await setLiveFolder(actor, conversationId, folder);
				if (outcome === null) return fail(404, { message: "No such conversation." });
				if ("refusal" in outcome) {
					return fail(outcome.refusal.status, {
						message: outcome.refusal.message,
						errors: outcome.refusal.errors,
					});
				}
				invalidatePrefix(messagingReadCache, tenantPrefix(tenantOf(actor)));
				return ok(outcome.data, { message: "Conversation moved." });
			} catch (error) {
				liveFailed("setFolder", error);
				return fail(502, { message: "That conversation could not be moved — please try again." });
			}
		}
		if (!findConversationSummary(conversationId)) {
			return fail(404, { message: "No such conversation." });
		}
		setStubFolder(writeOwnerOf(actor), conversationId, folder);
		return ok({ id: conversationId, folder }, { message: "Conversation moved." });
	}

	/**
	 * Star or unstar a conversation for the viewer — the conversation half of `/api/saved`
	 * (`SavedBackendService` dispatches here). Live only, through `comms.set_dm_starred`; there is no
	 * stub, so a conversation with no live thread is a 404 and an unreachable database a 503.
	 */
	static async setStarred(
		conversationId: string,
		starred: boolean,
		actor: ReadActor,
	): Promise<ServiceResult<{ starred: boolean }>> {
		if (!canReadLive(actor)) return fail(401, { message: "Sign in to star conversations." });
		if (!isMessagingBackendLive()) {
			return fail(503, { message: "Starring needs the live backend." });
		}
		try {
			const outcome = await setLiveStarred(actor, conversationId, starred);
			if (outcome === null) return fail(404, { message: "No such conversation." });
			if ("refusal" in outcome) {
				return fail(outcome.refusal.status, { message: outcome.refusal.message });
			}
			invalidatePrefix(messagingReadCache, tenantPrefix(tenantOf(actor)));
			return ok(outcome.data, { message: starred ? "Conversation starred." : "Star removed." });
		} catch (error) {
			liveFailed("setStarred", error);
			return fail(502, { message: "That star could not be saved — please try again." });
		}
	}

	/**
	 * Mute or unmute a conversation for the viewer (`POST /api/messaging/conversations/[id]/mute`,
	 * Decision #308; ruling N3 (d)): one row on the server, so the mute holds on every device and a
	 * muted thread sends no message notice (MS4). Live only, through `comms.set_dm_muted`, as starring
	 * is; a conversation with no live thread is a 404 and the fixture backend a 503. The viewer's own
	 * inbox version is bumped, so their other tabs and devices read the mute on their next look.
	 */
	static async setMuted(
		conversationId: string,
		muted: boolean,
		actor: ReadActor,
	): Promise<ServiceResult<{ muted: boolean }>> {
		if (!canReadLive(actor)) return fail(401, { message: "Sign in to mute conversations." });
		if (!isMessagingBackendLive()) return fail(503, { message: "Muting needs the live backend." });
		try {
			const outcome = await setLiveMuted(actor, conversationId, muted);
			if (outcome === null) return fail(404, { message: "No such conversation." });
			if ("refusal" in outcome) {
				return fail(outcome.refusal.status, { message: outcome.refusal.message });
			}
			bumpTenant(messagingReadCache, actor);
			await settleWithin(bumpCacheVersion(inboxScope(actor.userId)), BUMP_WAIT_MS);
			return ok(outcome.data, { message: muted ? "Muted." : "Unmuted." });
		} catch (error) {
			liveFailed("setMuted", error);
			return fail(502, { message: "That mute could not be saved — please try again." });
		}
	}

	/**
	 * Delete a conversation for the viewer only (`POST /api/messaging/conversations/[id]/delete`, COMMS
	 * MS5; CAS M12). Live only, through `comms.set_dm_deleted`, as muting is: the viewer's own
	 * participant row is stamped `deleted_at`, nothing is hard-deleted, and nobody else's copy changes.
	 * The rule for coming back is PRODUCT_SPEC §Messaging: a one-to-one conversation returns with the
	 * other person's next message (or when the viewer opens it again), a group only when a member adds
	 * the viewer back, and an entity channel cannot be deleted (a 409 in the door's words: leaving it
	 * means leaving its workspace). The viewer's inbox and project reads drop it at once, here and, through
	 * their inbox version, on every other device.
	 */
	static async deleteConversation(
		conversationId: string,
		actor: ReadActor,
	): Promise<ServiceResult<ConversationDeleted>> {
		if (!canReadLive(actor)) return fail(401, { message: "Sign in to delete conversations." });
		if (!isMessagingBackendLive()) {
			return fail(503, { message: "Deleting a conversation needs the live backend." });
		}
		try {
			const outcome = await deleteLiveConversation(actor, conversationId);
			if (outcome === null) return fail(404, { message: "No such conversation." });
			if ("refusal" in outcome) {
				return fail(outcome.refusal.status, { message: outcome.refusal.message });
			}
			bumpTenant(messagingReadCache, actor);
			bumpTenant(projectsReadCache, actor);
			await settleWithin(bumpCacheVersion(inboxScope(actor.userId)), BUMP_WAIT_MS);
			return ok({ id: outcome.data.id, deleted: true }, { message: "Conversation deleted." });
		} catch (error) {
			liveFailed("deleteConversation", error);
			return fail(502, { message: "That conversation could not be deleted — please try again." });
		}
	}

	/**
	 * Mark a conversation read for the viewer (CAS M10) — `POST /api/messaging/conversations/[id]/read`,
	 * which the chat island sends once the thread has painted in a visible tab. Never called while a
	 * page renders (PRD-C11): a GET cannot tell a person who saw the thread from a prefetch. Live only,
	 * through `comms.mark_dm_read`; the fixture backend keeps its corpus's own unread flags, so there it
	 * is a no-op. The tenant's cached reads are dropped only when the watermark actually moved, so
	 * re-opening a read conversation costs the cache nothing: the inbox's, and the projects' too,
	 * because a thread stamped with a project is also a Private Messages row there (PROJECTS CH3).
	 */
	static async markRead(
		conversationId: string,
		actor: ReadActor,
	): Promise<ServiceResult<ConversationReadMarked>> {
		if (!isMessagingBackendLive()) return ok({ moved: false });
		if (!canReadLive(actor)) return sessionRequired();
		try {
			const outcome = await markLiveRead(actor, conversationId);
			if (outcome === null) return fail(404, { message: "No such conversation." });
			if ("refusal" in outcome) {
				return fail(outcome.refusal.status, { message: outcome.refusal.message });
			}
			if (outcome.data.moved) {
				bumpTenant(messagingReadCache, actor);
				bumpTenant(projectsReadCache, actor);
			}
			return ok(outcome.data);
		} catch (error) {
			liveFailed("markRead", error);
			return fail(502, { message: "That conversation could not be marked read." });
		}
	}

	/**
	 * Mark the conversation a project chat shows read for the viewer (PROJECTS CH3; PRD-E13, PRD-E17)
	 * — `POST /api/projects/messages/read`, which the project chat island sends once the page has
	 * painted in a visible tab, exactly as the inbox's island does (CAS M10; a GET writes nothing,
	 * PRD-C11). The ref is the send's own (`projectChatRef`): a thread (a `cht-` channel inside the
	 * project) moves the same `comms.mark_dm_read` watermark {@link markRead} does, so the inbox's dot
	 * clears too; a room moves the viewer's own mark in it (`comms.mark_room_read`), resolved through
	 * the send's own room rule. Only the reader's own cached reads change, so nothing else is bumped.
	 * The fixture backend keeps its corpus's own unread flags, so there it is a no-op, as on a thread.
	 */
	static async markChatRead(
		ref: ChatRef,
		actor: ReadActor,
	): Promise<ServiceResult<ConversationReadMarked>> {
		if (ref.kind === "thread") return await this.markRead(ref.ref, actor);
		if (!isProjectsBackendLive()) return ok({ moved: false });
		if (!canReadLive(actor)) return sessionRequired();
		try {
			const outcome = await markLiveRoomRead(actor, ref.ref, ref.channel);
			if (outcome === null) return fail(404, { message: "No such project channel." });
			if ("refusal" in outcome) {
				return fail(outcome.refusal.status, { message: outcome.refusal.message });
			}
			if (outcome.data.moved) bumpTenant(projectsReadCache, actor);
			return ok(outcome.data);
		} catch (error) {
			liveFailed("markChatRead", error);
			return fail(502, { message: "That room could not be marked read." });
		}
	}

	/**
	 * Open the viewer's conversation with a project member inside the project (PROJECTS CH3, Decision
	 * #560; the Members "Message" action, `POST /api/projects/messages/dm`): the pair's DM is found or
	 * opened and brought into the project's Private Messages group when it is not there, and the other
	 * person is told once (`comms.bring_dm_into_project`). Answers the thread's `cht-` address, which the
	 * caller opens at `/projects/:slug/cht-…`. Both parties' project reads change, so the project's
	 * version is bumped as a send's is. Live only: the fixture backend has no thread to bring in, so it
	 * answers 503 and the roster opens the inbox's conversation instead.
	 */
	static async bringDmIntoProject(
		input: BringDmIntoProjectInput,
		actor: ReadActor,
	): Promise<ServiceResult<DmBroughtIntoProject>> {
		if (!isMessagingBackendLive()) {
			return fail(503, {
				message: "Project conversations need the live backend.",
				details: { reason: "not_live" },
			});
		}
		if (!canReadLive(actor)) return sessionRequired();
		try {
			const outcome = await bringLiveDmIntoProject(actor, input.projectId, input.handle);
			if (outcome === null) return fail(404, { message: "No such project or person." });
			if ("refusal" in outcome) return refusedWith(outcome.refusal);
			if (outcome.data.moved) {
				bumpTenant(messagingReadCache, actor);
				bumpTenant(projectsReadCache, actor);
				await touchProjects([input.projectId]);
			}
			return ok(outcome.data, {
				message: outcome.data.moved ? "Conversation brought into the project." : undefined,
			});
		} catch (error) {
			liveFailed("bringDmIntoProject", error);
			return fail(502, { message: "That conversation could not be opened in the project." });
		}
	}

	/**
	 * Take a conversation out of the project's Private Messages group for both people (PROJECTS CH3,
	 * Decision #560; `DELETE /api/projects/messages/dm`, the room header's "Take out of this project").
	 * Its messages, and their project stamps, are untouched; it stays in `/messages`. Live only.
	 */
	static async takeDmOutOfProject(
		input: TakeDmOutOfProjectInput,
		actor: ReadActor,
	): Promise<ServiceResult<DmTakenOutOfProject>> {
		if (!isMessagingBackendLive()) {
			return fail(503, {
				message: "Project conversations need the live backend.",
				details: { reason: "not_live" },
			});
		}
		if (!canReadLive(actor)) return sessionRequired();
		try {
			const outcome = await takeLiveDmOutOfProject(actor, input.projectId, input.conversationId);
			if (outcome === null) return fail(404, { message: "No such conversation in this project." });
			if ("refusal" in outcome) return refusedWith(outcome.refusal);
			if (outcome.data.moved) {
				bumpTenant(projectsReadCache, actor);
				await touchProjects([input.projectId]);
			}
			return ok(outcome.data, {
				message: outcome.data.moved ? "Conversation taken out of the project." : undefined,
			});
		} catch (error) {
			liveFailed("takeDmOutOfProject", error);
			return fail(502, { message: "That conversation could not be taken out of the project." });
		}
	}

	/**
	 * Pin or unpin a message for everyone in its room (`POST|DELETE /api/messages/[id]/pin`), a DM's
	 * or a project room's alike. Live only (`comms.message_pins`).
	 */
	static async setPinned(
		messageId: string,
		pinned: boolean,
		actor: ReadActor,
	): Promise<ServiceResult<{ pinned: boolean }>> {
		if (!canReadLive(actor)) return fail(401, { message: "Sign in to pin messages." });
		if (!isMessagingBackendLive()) return fail(503, { message: "Pinning needs the live backend." });
		try {
			const outcome = await setMessagePin(actor, messageId, pinned);
			if (outcome === null) return fail(404, { message: "No such message." });
			if ("refusal" in outcome) {
				return fail(outcome.refusal.status, { message: outcome.refusal.message });
			}
			const tenant = tenantPrefix(tenantOf(actor));
			invalidatePrefix(messagingReadCache, tenant);
			invalidatePrefix(projectsReadCache, tenant);
			const projectId = await messageProjectIdOf(actor, messageId).catch(() => null);
			if (projectId) await touchProjectsOf(projectsDb(actor), { projectIds: [projectId] });
			return ok(outcome.data, { message: pinned ? "Message pinned." : "Message unpinned." });
		} catch (error) {
			liveFailed("setPinned", error);
			return fail(502, { message: "That pin could not be saved — please try again." });
		}
	}

	/**
	 * Add or take back the viewer's own reaction (`POST|DELETE /api/messages/[id]/reactions`, COMMS MS5;
	 * CAS M16), in a conversation or a project room alike. Live only, as pins are, through the door the
	 * message's own store is gated by (a thread by `MESSAGING_BACKEND_LIVE`, a room by
	 * `PROJECTS_BACKEND_LIVE`, exactly as an edit is): `comms.message_reactions` under the viewer's JWT,
	 * whose policies admit only their own reaction on a message they can read, and whose CHECK admits only
	 * `REACTION_EMOJI`. Once it commits, the chat is bumped as an edit bumps it (`bumpAfterChange`), so
	 * every participant's next read carries the counts. The message's author is told by the table's own
	 * trigger (`message.reaction`, in-app, collapsed per message).
	 */
	static async setReaction(
		messageId: string,
		ref: ChatRef,
		emoji: ReactionEmoji,
		reacted: boolean,
		actor: ReadActor,
	): Promise<ServiceResult<MessageReactionSet>> {
		if (!canReadLive(actor)) return fail(401, { message: "Sign in to react to messages." });
		const live = ref.kind === "thread" ? isMessagingBackendLive() : isProjectsBackendLive();
		if (!live) return fail(503, { message: "Reactions need the live backend." });
		try {
			const outcome = await setMessageReaction(actor, messageId, emoji, reacted);
			if (outcome === null) return fail(404, { message: "No such message." });
			if ("refusal" in outcome) return refusedWith(outcome.refusal);
			await settleWithin(bumpAfterChange(actor, ref), BUMP_WAIT_MS);
			return ok(outcome.data, { message: reacted ? "Reaction added." : "Reaction removed." });
		} catch (error) {
			liveFailed("setReaction", error);
			return fail(502, { message: "That reaction could not be saved — please try again." });
		}
	}

	/**
	 * The author edits a message's words and formatting (`PATCH /api/messages/[id]`, PROJECTS CH1),
	 * within the room's edit window, in a room or a DM alike. Answers what the message now reads.
	 */
	static async editMessage(
		messageId: string,
		ref: ChatRef,
		input: Pick<EditMessage, "text" | "delta">,
		actor: ReadActor,
	): Promise<ServiceResult<{ change: MessageChange }>> {
		return await changeMessage(actor, messageId, ref, "edit", input);
	}

	/**
	 * The author deletes a message for everyone (`DELETE /api/messages/[id]`, PROJECTS CH1): its place
	 * stays as a tombstone, its words are kept as evidence nobody but the vault and operators reads.
	 */
	static async deleteMessage(
		messageId: string,
		ref: ChatRef,
		actor: ReadActor,
	): Promise<ServiceResult<{ change: MessageChange }>> {
		return await changeMessage(actor, messageId, ref, "delete", null);
	}

	/**
	 * The conversation context drawer's read: the counterpart of a DM and what the two are
	 * negotiating, with the actions the viewer may take (`GET /api/messaging/conversations/[id]/context`).
	 * A group has no counterpart and no engagement context.
	 */
	static async context(
		conversationId: string,
		actor: ReadActor,
	): Promise<ServiceResult<{ context: ConversationContext }>> {
		if (actor.userId.length === 0) {
			return fail(401, { message: "Sign in to read a conversation." });
		}
		const off = roadClosed(isMessagingBackendLive());
		if (off) return off;
		if (isMessagingBackendLive()) {
			if (!canReadLive(actor)) return sessionRequired();
			try {
				const summary = await liveConversation(actor, conversationId, clock());
				if (!summary) return fail(404, { message: "No such conversation." });
				return ok({ context: await fetchConversationContext(actor, summary, clock()) });
			} catch (error) {
				liveFailed("context", error);
				return fail(502, { message: "This conversation's details could not be loaded." });
			}
		}
		const summary = findConversationSummary(conversationId);
		if (!summary) return fail(404, { message: "No such conversation." });
		return ok({ context: findConversationContext(summary, CORPUS_NOW) });
	}

	/**
	 * Post a hiring request's opening message — an invitation's intro or an application's cover note
	 * — into the pair's DM, filed in the recipient's Requests folder unless the two follow each other
	 * (`comms.send_request_message`). The projects service calls this once per request, after the
	 * invitation or application itself is recorded; the RPC refuses a request with no open engagement.
	 *
	 * Live only: the caller passes the recipient's user id and the project's uuid, which only the live
	 * path has. Returns `null` when the live path is not running.
	 */
	static async requestMessage(
		recipientUserId: string,
		body: string,
		projectId: string,
		actor: ReadActor,
	): Promise<RequestPosted | null> {
		if (!isMessagingBackendLive() || !canReadLive(actor)) return null;
		const posted = await postRequestMessage(actor, recipientUserId, body, projectId);
		invalidatePrefix(messagingReadCache, tenantPrefix(tenantOf(actor)));
		// A message written outside the send door still wakes the thread's open polls and the
		// recipient's inbox (Decision #339 ruling N2).
		await settleWithin(
			bumpChat(posted.threadRef ?? posted.threadId, [actor.userId, recipientUserId]),
			BUMP_WAIT_MS,
		);
		return posted;
	}

	/**
	 * The RANKED people picker (New message · New group · Add members · Share with…): the viewer's
	 * relationships ordered shared-workspace → mutual follow → follow → collaboration → conversation,
	 * each by recency, or — with a query — the same people narrowed plus directory hits.
	 *
	 * The ranking rule lives in the Zod SSOT (`deriveContactRank`) and both branches feed it
	 * EVIDENCE: the live path from `org.*_members`, `org.profile_follows`, `projects.*` and the
	 * viewer's threads; the stub from the same casts the rest of the app renders. A brand-new
	 * account with no relationships gets an EMPTY suggestion list, which is the true answer and is
	 * why a `[]` here never falls through to the fixtures.
	 */
	static async suggestions(
		params: ContactSuggestionParams,
		actor?: ReadActor,
	): Promise<ServiceResult<{ contacts: RankedContactList }>> {
		const live = await liveRead(
			"suggestions",
			actor,
			"messaging.suggestions",
			params,
			(a) => fetchRankedContacts(a, params, clock()),
		);
		if (live) {
			if ("refused" in live) return live.refused;
			if (live.value) return ok({ contacts: live.value });
			return sessionRequired();
		}
		return ok({ contacts: findRankedContacts(params) });
	}

	/**
	 * START a conversation from picked contacts — one → the pair's DM (reopened if it exists),
	 * several or a named group → a new group — posting an optional opening message in the same act.
	 *
	 * On the live path the threads are minted by definer RPCs (`get_or_create_dm_thread`,
	 * `create_group_thread`) and the answer is the thread's `cht-` ref, which every `/messages` route
	 * addresses it by. The opening message goes through the one send door like any other, so it is
	 * rate-limited and pre-filtered with the rest; a message that does not land costs the message
	 * (`messageAccepted: false`), never the conversation, except a refused link share, which is the
	 * sender's to fix. A live write that THROWS is a 502, never a fall-through to the stub — a
	 * conversation stored in memory and reported `ok` for rows Postgres never accepted is the one
	 * outcome worse than a failure. The stub mints into the per-process conversation store, which
	 * `findConversationSummary` consults first, so the new group resolves through detail, messages
	 * and send exactly as a live one would.
	 */
	static async createConversation(
		input: CreateConversation,
		actor: ReadActor,
	): Promise<ServiceResult<CreatedConversation>> {
		if (actor.userId.length === 0) {
			return fail(401, { message: "Sign in to start a conversation." });
		}

		const off = roadClosed(isMessagingBackendLive());
		if (off) return off;
		if (isMessagingBackendLive()) {
			if (!canReadLive(actor)) return sessionRequired();
			try {
				const outcome = await createLiveConversation(actor, input, clock());
				if (outcome === null) {
					return fail(404, {
						message: "Nobody by that name could be found.",
						errors: { contactIds: "not_found" },
					});
				}
				if ("refusal" in outcome) {
					return fail(outcome.refusal.status, {
						message: outcome.refusal.message,
						errors: outcome.refusal.errors,
					});
				}
				const { thread, kind, created } = outcome.data;
				invalidatePrefix(messagingReadCache, tenantPrefix(tenantOf(actor)));

				let messageAccepted = false;
				const text = (input.message ?? "").trim();
				const attachmentIds = input.attachmentIds ?? [];
				const linkedFileIds = input.linkedFileIds ?? [];
				if (text.length > 0 || attachmentIds.length + linkedFileIds.length > 0) {
					const sent = await MessagingBackendService.sendMessage(actor, threadChatRef(thread.ref), {
						text,
						delta: null,
						replyToId: null,
						attachmentIds,
						linkedFileIds,
						audio: null,
					});
					// A refused link share is the sender's to fix ("send a copy instead"), so it is
					// reported in its own words; the thread exists either way.
					if (!sent.ok && sent.errors?.linkedFileIds) {
						return fail(sent.status, { message: sent.message, errors: sent.errors });
					}
					messageAccepted = sent.ok;
				}

				let photoApplied: boolean | undefined;
				if (input.photo && kind === "group") {
					// The group exists first, so a photo that fails costs the photo, never the group: the
					// caller opens it and says so, and the photo can be set again from its header.
					try {
						const set = await setLiveGroupPhoto(actor, thread.ref, input.photo);
						photoApplied = !!set && "data" in set;
					} catch (error) {
						liveFailed("createConversation.photo", error);
						photoApplied = false;
					}
					invalidatePrefix(messagingReadCache, tenantPrefix(tenantOf(actor)));
				}
				const opened: CreatedConversation = { id: thread.ref, kind, created, messageAccepted };
				return ok(
					photoApplied === undefined ? opened : { ...opened, photoApplied },
					{ message: "Conversation started." },
				);
			} catch (error) {
				liveFailed("createConversation", error);
				return fail(502, { message: "That conversation could not be started — please try again." });
			}
		}

		const ids = uniqueContactIds(input.contactIds);
		const members = ids
			.map((id) => findContact(id))
			.filter((c): c is MessagingContact => c !== null);
		if (members.length === 0) {
			return fail(404, {
				message: "Nobody by that name could be found.",
				errors: { contactIds: "not_found" },
			});
		}

		const wantsGroup = members.length > 1 || (input.groupName ?? "").trim().length > 0;
		let summary: ConversationSummary;
		let created: boolean;
		if (wantsGroup) {
			summary = rememberCreatedGroup(actor, input.groupName, members);
			created = true;
		} else {
			const existing = findConversationSummary(`dm-${members[0].handle ?? members[0].id}`);
			// A thread the corpus does not hold, or holds EMPTY (a profile-corpus person the viewer has never
			// messaged, synthesised on the fly), is remembered in the store so it joins its starter's inbox list
			// at once (and anyone else's once it holds a message). A corpus thread with messages is
			// reopened as-is.
			summary = existing && existing.messageCount > 0
				? existing
				: rememberCreatedDm(actor, members[0]);
			created = existing === null || existing.messageCount === 0;
		}

		let messageAccepted = false;
		const text = (input.message ?? "").trim();
		const attachmentIds = input.attachmentIds ?? [];
		const linkedFileIds = input.linkedFileIds ?? [];
		if (text.length > 0 || attachmentIds.length + linkedFileIds.length > 0) {
			const sent = await MessagingBackendService.sendMessage(actor, threadChatRef(summary.id), {
				text,
				delta: null,
				replyToId: null,
				attachmentIds,
				linkedFileIds,
				audio: null,
			});
			messageAccepted = sent.ok;
		}

		let photoApplied: boolean | undefined;
		if (input.photo && summary.kind === "group") {
			photoApplied = await applyStubGroupPhoto(summary.id, input.photo, actor) === null;
		}

		return ok(
			{
				id: summary.id,
				kind: summary.kind,
				created,
				messageAccepted,
				...(photoApplied === undefined ? {} : { photoApplied }),
			},
			{ message: "Conversation started." },
		);
	}

	/**
	 * Set or clear a GROUP conversation's photo (`POST /api/messaging/conversations/[id]/photo`). Any
	 * member may. The picture is cut server-side from one of the caller's own library stills, the
	 * same way a profile photo is; `photo: null` removes it and the group falls back to the stand-in.
	 */
	static async setGroupPhoto(
		conversationId: string,
		input: SetGroupPhoto,
		actor: ReadActor,
	): Promise<ServiceResult<GroupPhotoSet>> {
		if (actor.userId.length === 0) {
			return fail(401, { message: "Sign in to change a group's photo." });
		}

		const off = roadClosed(isMessagingBackendLive());
		if (off) return off;
		if (isMessagingBackendLive()) {
			if (!canReadLive(actor)) return sessionRequired();
			try {
				const outcome = await setLiveGroupPhoto(actor, conversationId, input.photo);
				if (outcome === null) return fail(404, { message: "No such conversation." });
				if ("refusal" in outcome) {
					return fail(outcome.refusal.status, {
						message: outcome.refusal.message,
						errors: outcome.refusal.errors,
					});
				}
				invalidatePrefix(messagingReadCache, tenantPrefix(tenantOf(actor)));
				return ok(outcome.data, {
					message: input.photo ? "Group photo updated." : "Group photo removed.",
				});
			} catch (error) {
				liveFailed("setGroupPhoto", error);
				return fail(502, { message: "The group photo couldn't be changed — please try again." });
			}
		}

		const summary = findConversationSummary(conversationId);
		if (!summary) return fail(404, { message: "No such conversation." });
		if (summary.kind !== "group") {
			return fail(422, { message: "Only a group conversation has its own photo." });
		}
		if (!input.photo) {
			setStubGroupPhoto(conversationId, null);
			return ok({ id: conversationId, avatar: null }, { message: "Group photo removed." });
		}
		const refused = await applyStubGroupPhoto(conversationId, input.photo, actor);
		if (refused) return refused;
		const avatar = withStubPhoto(summary).avatar;
		return ok({ id: conversationId, avatar }, { message: "Group photo updated." });
	}

	/**
	 * ADD people to a conversation the viewer is in. A DM with a third person becomes a group; the
	 * answer carries the conversation's (possibly changed) kind so the caller can re-render it.
	 */
	static async addMembers(
		input: AddConversationMembers,
		actor: ReadActor,
	): Promise<ServiceResult<ConversationMembersAdded>> {
		if (actor.userId.length === 0) {
			return fail(401, { message: "Sign in to add people to a conversation." });
		}

		const off = roadClosed(isMessagingBackendLive());
		if (off) return off;
		if (isMessagingBackendLive()) {
			if (!canReadLive(actor)) return sessionRequired();
			try {
				const outcome = await addLiveMembers(actor, input);
				if (outcome === null) {
					return fail(404, { message: `No conversation found for "${input.conversationId}".` });
				}
				if ("refusal" in outcome) {
					return fail(outcome.refusal.status, {
						message: outcome.refusal.message,
						errors: outcome.refusal.errors,
					});
				}
				invalidatePrefix(messagingReadCache, tenantPrefix(tenantOf(actor)));
				return ok(outcome.data, { message: "Members added." });
			} catch (error) {
				liveFailed("addMembers", error);
				return fail(502, { message: "Those people could not be added — please try again." });
			}
		}

		const base = findConversationSummary(input.conversationId);
		if (!base) {
			return fail(404, { message: `No conversation found for "${input.conversationId}".` });
		}
		if (base.kind === "entity_channel") {
			return fail(422, { message: "A channel's members are its workspace's members." });
		}
		if (base.kind === "service_inquiry") {
			return fail(422, {
				message: INQUIRY_CLOSED_MESSAGE,
				errors: { conversationId: "inquiry_closed" },
			});
		}
		const members = uniqueContactIds(input.contactIds)
			.map((id) => findContact(id))
			.filter((c): c is MessagingContact => c !== null);
		if (members.length === 0) {
			return fail(422, {
				message: "Pick at least one other person.",
				errors: { contactIds: "required" },
			});
		}
		const { summary, added } = addCreatedMembers(actor, base, members);
		return ok({ id: summary.id, kind: summary.kind, added }, { message: "Members added." });
	}

	/**
	 * A page of the conversation's shared attachments — the SAME {@link FileListPage} projection the
	 * engagement File Explorer reads, so `/messages/[id]/files` mounts the identical island.
	 *
	 * Gated but fixture-backed: see the class docblock on why `FileItem` cannot be satisfied from
	 * `comms.channel_files`.
	 */
	static async files(
		params: FileListParams,
		actor?: ReadActor,
	): Promise<ServiceResult<{ page: FileListPage }>> {
		const live = await liveRead(
			"files",
			actor,
			"messaging.files",
			params,
			async (a) => {
				const thread = await resolveLiveThread(a, params.channelId || params.projectId);
				return thread ? await fetchConversationFilePage(a, params, thread) : null;
			},
		);
		if (live) {
			if ("refused" in live) return live.refused;
			if (!live.value) return fail(404, { message: "No such conversation." });
			return ok({ page: live.value });
		}
		const page = findConversationFilePage(params);
		if (!page) return fail(404, { message: "No such conversation." });
		return ok({ page });
	}

	/**
	 * The messages an asset was posted in — the preview modal's source-message section and its "Go to
	 * message" target — newest first, across DMs and project rooms.
	 *
	 * Live, every row is RLS-scoped to the caller (`view_attachments_if_member`, then each message
	 * table's own policy) and soft-deleted messages are excluded, so an empty list means "never posted
	 * anywhere you can read". `conversationId` narrows to one thread or room: a `cht-` ref or a
	 * `dm-{handle}` resolves to its thread first (none the caller is in → nothing), a project room's
	 * uuid is matched as is (an identity compared, never a route), and any other shape (a route
	 * segment such as `stg-…`) leaves the list unnarrowed. Anonymous callers get an empty list. The
	 * fixture branch searches one fixture conversation, where tiles carry no `files.items` id.
	 */
	static async attachmentSource(
		assetId: string,
		actor: ReadActor,
		opts: { conversationId?: string | null } = {},
	): Promise<ServiceResult<{ sources: AttachmentSource[] }>> {
		if (assetId.length === 0) return fail(400, { message: "Missing asset id." });
		if (actor.userId.length === 0) return ok({ sources: [] });
		const scope = opts.conversationId?.trim() || null;
		const live = await liveRead(
			"attachmentSource",
			actor,
			"messaging.attachmentSource",
			{ assetId, scope },
			async (a) => {
				let conversationId: string | null = null;
				if (scope && (isSlug(scope, "thread") || dmHandleOf(scope))) {
					const thread = await resolveLiveThread(a, scope);
					if (!thread) return [];
					conversationId = thread.id;
				} else if (scope && UUID_RE.test(scope)) {
					conversationId = scope;
				}
				return await fetchAttachmentSources(a, assetId, { conversationId }, clock());
			},
		);
		if (live) {
			if ("refused" in live) return live.refused;
			return ok({ sources: live.value ?? [] });
		}
		return ok({ sources: findAttachmentSources(assetId, scope) });
	}

	/**
	 * The conversation's participant roster — the SAME {@link MemberRosterPage} projection the
	 * engagement Members tab reads. Gated but fixture-backed; see the class docblock.
	 */
	static async members(
		conversationId: string,
		actor?: ReadActor,
	): Promise<ServiceResult<{ page: MemberRosterPage }>> {
		const live = await liveRead(
			"members",
			actor,
			"messaging.members",
			{ conversationId },
			async (a) => {
				const thread = await resolveLiveThread(a, conversationId);
				return thread ? await fetchConversationRoster(a, thread) : null;
			},
		);
		if (live) {
			if ("refused" in live) return live.refused;
			if (!live.value) return fail(404, { message: "No such conversation." });
			return ok({ page: live.value });
		}
		const page = findConversationRoster(conversationId);
		if (!page) return fail(404, { message: "No such conversation." });
		return ok({ page });
	}

	/** The pickable contacts for New Conversation / Add Members. Gated but fixture-backed. */
	static async contacts(
		role: MessagingRole | undefined,
		q: string | undefined,
		actor?: ReadActor,
	): Promise<ServiceResult<{ contacts: ContactList }>> {
		const live = await liveRead(
			"contacts",
			actor,
			"messaging.contacts",
			{ role, q },
			(a) => fetchContacts(a, role, q),
		);
		// A contact list has no "no such row" state — an empty result is a real answer — so only the
		// gate being off sends this to the fixtures.
		if (live) {
			if ("refused" in live) return live.refused;
			if (live.value) return ok({ contacts: live.value });
			return sessionRequired();
		}
		return ok({ contacts: findContacts(role, q) });
	}

	/** The Message Settings projection for the acting view. Gated but fixture-backed. */
	static async settings(
		role: MessagingRole,
		actor?: ReadActor,
	): Promise<ServiceResult<{ settings: MessagingSettings }>> {
		const live = await liveRead(
			"settings",
			actor,
			"messaging.settings",
			{ role },
			(a) => fetchMessagingSettings(a, role),
		);
		if (live) {
			if ("refused" in live) return live.refused;
			// `null` is the read's "no identity" answer, which `liveRead` has already ruled out.
			if (live.value) return ok({ settings: live.value });
			return sessionRequired();
		}
		return ok({ settings: findSettings(role) });
	}

	// #region Settings write

	/**
	 * Persist the viewer's Message Settings — `POST /api/messaging/settings` — and return what is now
	 * stored: the FRESH read, not an echo, because the write cannot hold every combination the modal
	 * can express (`groupActivity` and `serviceInquiries` share one switch; see
	 * `live-settings-write.ts`), and the modal must show what will actually happen.
	 *
	 * Live, through `saveLiveSettings` under the caller's own JWT; the tenant's messaging read cache is
	 * invalidated on EVERY outcome of a live attempt, because a refused or failed save may already have
	 * landed its earlier writes. With the gate on but no usable token the answer is a 401 — saying
	 * "saved" to a session that cannot write would be a lie the client's token refresh can fix. With
	 * the gate off there is nothing to persist to; the stub acknowledges with the settings it was given.
	 */
	static async saveSettings(
		settings: MessagingSettings,
		actor: ReadActor,
	): Promise<ServiceResult<{ settings: MessagingSettings }>> {
		if (actor.userId.length === 0) {
			return fail(401, { message: "Sign in to save your message settings." });
		}
		if (!isMessagingBackendLive()) {
			return roadClosed(false) ?? ok({ settings }, { message: "Settings saved." });
		}
		if (!canReadLive(actor)) {
			return fail(401, { message: "Your session has expired. Please sign in again." });
		}

		try {
			const refusal = await saveLiveSettings(actor, settings);
			if (refusal) {
				invalidatePrefix(messagingReadCache, tenantPrefix(tenantOf(actor)));
				return fail(refusal.status, { message: refusal.message, errors: refusal.errors });
			}
		} catch (error) {
			invalidatePrefix(messagingReadCache, tenantPrefix(tenantOf(actor)));
			liveFailed("saveSettings", error);
			return fail(502, { message: "Your settings could not be saved — please try again." });
		}
		invalidatePrefix(messagingReadCache, tenantPrefix(tenantOf(actor)));

		try {
			const stored = await fetchMessagingSettings(actor);
			if (stored) return ok({ settings: stored }, { message: "Settings saved." });
		} catch (error) {
			// Every write landed; only the confirming read failed. Saying "not saved" would be false.
			liveFailed("saveSettings", error);
		}
		return ok({ settings }, { message: "Settings saved." });
	}

	// #endregion
}

// #region Projections

/**
 * Narrow an inbox row to the conversation-view header's {@link ConversationDetail}.
 *
 * Written as an explicit field list rather than a spread-and-cast. The two shapes are NOT one a
 * superset of the other — `ConversationDetail` requires `sub`, which no summary carries, and drops
 * eleven fields the summary has — so a cast would have compiled while omitting a required field and
 * failed at parse time instead. The type checker caught exactly that here.
 *
 * `sub` is the short line under the title: a member count for a group (the only fact a group's
 * header can state without naming people who may not want naming), and the counterparty's `@handle`
 * for a DM, which is also the link target the header renders.
 */
function toDetail(summary: ConversationSummaryLike): ConversationDetail {
	const other = summary.participants[0];
	const sub = summary.kind === "group" || summary.kind === "entity_channel"
		? `${summary.participants.length + 1} members`
		: other?.handle
		? `@${other.handle}`
		: other?.name ?? "";

	return {
		id: summary.id,
		...(summary.ref ? { ref: summary.ref } : {}),
		kind: summary.kind,
		relation: summary.relation,
		title: summary.title,
		avatar: summary.avatar,
		sub: sub.slice(0, 160),
		...(summary.lastMessageAt !== undefined
			? { lastMessageAt: summary.lastMessageAt, lastMessageId: summary.lastMessageId ?? null }
			: {}),
		participants: summary.participants,
		starred: summary.starred,
		muted: summary.muted,
		archived: summary.archived,
		folder: summary.folder,
		// No column governs this. Until the membership-management rules land, a group is treated as
		// open to the members already in it and a DM as closed — the conservative reading, since
		// silently widening a two-person thread is the change that cannot be undone.
		canAddMembers: summary.kind === "group",
		serviceId: summary.serviceId,
		serviceName: summary.serviceName,
	};
}

// #endregion

// #region Params application

/**
 * Apply the inbox's search / partition / filter / paging rules to a live row set.
 *
 * These are the SAME rules the fixture pager applies, restated over an explicit array because the
 * fixture version closes over its own module-level corpus. They are deliberately applied in the
 * fixture's order — visibility, then partition, then unread, then search — because `total` is
 * defined as the count AFTER the partition and BEFORE paging, and reordering would change the
 * number the sidebar prints without changing any row it shows.
 *
 * The `messageCount > 0` visibility rule is already applied at the source by `fetchConversations`,
 * matching where the fixture path applies it.
 */
function applyConversationParams(
	rows: readonly ConversationSummaryLike[],
	params: ConversationListParams,
): ConversationListPage {
	let out = [...rows];

	// The folder and partition rule shared with the fixture path (`partition.ts`). With neither set
	// the full set is returned — every folder — so the lane can count and partition locally.
	out = out.filter((c) => inPartition(c, params));

	if (params.unread) out = out.filter((c) => c.unread);

	const q = params.q?.trim().toLowerCase();
	if (q) {
		out = out.filter((c) =>
			c.title.toLowerCase().includes(q) ||
			c.preview.toLowerCase().includes(q) ||
			c.participants.some((p) => p.name.toLowerCase().includes(q))
		);
	}

	// All FIVE facets, matching `conversation-fixtures.ts` predicate for predicate. Applying only
	// `relations` and dropping the rest would render a filter that appears to work and does not —
	// the user narrows by service and sees conversations about every other service.
	//
	// Note what that means on the live path today: `serviceId`, `productId` and `entityId` have no
	// column in `comms` and are returned `null`, so narrowing by one of them correctly matches
	// NOTHING. An empty result is the truthful answer to "which conversations are about this
	// service" when the database cannot say; showing unfiltered rows would not be.
	const f = params.filter;
	if (f) {
		if (f.relations?.length) {
			const wanted = new Set(f.relations);
			out = out.filter((c) => wanted.has(c.relation));
		}
		if (f.serviceIds?.length) {
			const wanted = new Set(f.serviceIds);
			out = out.filter((c) => c.serviceId !== null && wanted.has(c.serviceId));
		}
		if (f.productIds?.length) {
			const wanted = new Set(f.productIds);
			out = out.filter((c) => c.productId !== null && wanted.has(c.productId));
		}
		if (f.entityIds?.length) {
			const wanted = new Set(f.entityIds);
			out = out.filter((c) => c.entityId !== null && wanted.has(c.entityId));
		}
		if (f.memberIds?.length) {
			// A member matches by participant id OR by handle — the picker yields whichever it holds.
			const wanted = new Set(f.memberIds);
			out = out.filter((c) =>
				c.participants.some((p) => wanted.has(p.id) || (p.handle ? wanted.has(p.handle) : false))
			);
		}
	}

	out.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));

	const total = out.length;
	const limit = Math.min(Math.max(params.limit ?? 30, 1), 100);
	// The cursor is the id of the LAST row of the previous page, and paging resumes strictly after
	// it. A cursor naming a row that has since been filtered out resolves to -1 and restarts at 0 —
	// the fixture pager's documented fail-open, matched here so the two behave identically.
	const start = params.cursor ? out.findIndex((c) => c.id === params.cursor) + 1 : 0;
	const slice = out.slice(start, start + limit);
	const last = slice[slice.length - 1];

	return {
		conversations: slice as ConversationListPage["conversations"],
		total,
		hasMore: start + slice.length < total,
		nextCursor: start + slice.length < total && last ? last.id : null,
	};
}

/** The structural slice of a summary {@link applyConversationParams} reads. */
type ConversationSummaryLike = ConversationListPage["conversations"][number];

// #endregion
