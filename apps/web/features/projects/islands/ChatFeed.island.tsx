import type { JSX } from "preact";
import { useSignal, useSignalEffect } from "@preact/signals";
import { useCallback, useEffect, useLayoutEffect, useRef } from "preact/hooks";
import "../styles/chat-feed.css";
import { useIntersectionObserver, useIsMobile, useVirtualScroll } from "@projective/ui/hooks";
import { InlineNotice, useSkeletonGate } from "@projective/ui/feedback";
import { OFFLINE_NOTICE_TEXT } from "@web/utils/offline.ts";
import { logger } from "@web/utils/logger.ts";
import { useOfflineStall } from "@web/utils/use-offline-stall.ts";
import type { ChatMessage, MessagePage } from "../types/projects-types.ts";
import {
	buildRows,
	estimateRowSize,
	type FeedRow,
	rowIndexOfMessage,
} from "../core/message-model.ts";
import { MessagesService } from "../core/MessagesService.ts";
import {
	CHAT_ACTIVITY_EVENT,
	type ChatActivityDetail,
	MESSAGE_SENT_EVENT,
	type MessageSentDetail,
} from "@web/utils/lane-events.ts";
import { MessagingService } from "@features/messaging/core/MessagingService.ts";
import {
	mergeArrivals,
	pollOutcomeOf,
	reviseMessages,
	reactionsReachViewer,
	reviseReactions,
	startLivePoll,
} from "@features/messaging/core/live-poll.ts";
import { playChatSound } from "@features/messaging/core/chat-sound.ts";
import { ChatMessageSchema } from "@projective/types/projects";
import { ProjectSkeleton } from "../components/ProjectSkeletons.tsx";
import { MessageBubble } from "../components/MessageBubble.tsx";
import {
	claimEchoes,
	deliveryOf,
	ownSenderOf,
	pendingFor,
	pendingStateKey,
} from "../core/chat-outbox.ts";
import { SystemMessage } from "../components/SystemMessage.tsx";
import { PinnedBanner } from "../components/PinnedBanner.tsx";
import { ChatEmptyState } from "../components/ChatEmptyState.tsx";
import { MessageSelectionBar } from "../components/MessageSelectionBar.tsx";
import { ReactionBubble } from "../components/ReactionBubble.tsx";
import {
	ChatAttachmentPreview,
	type ChatPreviewRequest,
} from "../components/ChatAttachmentPreview.tsx";
import { useMessageSelection } from "../hooks/useMessageSelection.ts";
import { useChatFind } from "../hooks/useChatFind.ts";
import { ChatFindBar } from "../components/ChatFindBar.tsx";
import { useFindTarget } from "@features/shortcuts/hooks/useFindTarget.ts";
import { chatFeedScope } from "../core/chat-attachments.ts";
import { messageAnchorOf, withoutMessageAnchor } from "../core/chat-context.ts";
import { toggleSaved } from "@features/saved/core/saved-state.ts";
import { toggleMessagePin } from "@features/messaging/core/message-pins.ts";
import {
	hasMyReaction,
	toggleMessageReaction,
	withMyReaction,
} from "@features/messaging/core/message-reactions.ts";
import { isReactionEmoji } from "@projective/types/messaging";
import {
	deleteMessage,
	editMessage,
	type MessageChat,
} from "@features/messaging/core/message-edits.ts";
import {
	applyMessageChange,
	type MessageChange,
	type ReactionChange,
	messageEditOffer,
	messageEditRefusalText,
	messageEtag,
} from "@projective/types/messaging";
import type { MessageDelta, MessageEditRules } from "@projective/types/projects";
import { readDevSeam, subscribeDevSeam } from "@web/utils/dev-seam.ts";
import { DeleteMessageDialog } from "../components/DeleteMessageDialog.tsx";
import { ReportDialog } from "@features/reports/components/ReportDialog.tsx";
import type { ReportSubject } from "@features/reports/core/report-form.ts";

/**
 * ChatFeed — the bottom-up, virtualized message stream for a channel's Chat tab
 * (`/projects/[projectId]/[channelId]/chat`). The one island the Chat page mounts; every message
 * component renders inside it (one hydration boundary, root CLAUDE.md §2).
 *
 * Scroll + virtualization (task §1):
 *   - It virtualizes against the NATIVE WINDOW scroll ({@link useVirtualScroll} `useWindow`, Decision
 *     #31) — never an inner scroll container — rendering only the rows in view (+ overscan) over a
 *     full-height sizer, so DOM cost stays fixed for an unbounded history. Variable message heights are
 *     measured at runtime; rows are keyed by message id so a head-prepend never corrupts the offset table.
 *   - It OPENS at the bottom (newest) and loads OLDER history as the viewer scrolls up: a top sentinel
 *     (IntersectionObserver) fetches the previous page via the thin {@link MessagesService}, prepends it,
 *     and a layout-effect re-anchors the scroll by the exact height the document grew, so the viewed
 *     message stays put (no jump).
 *
 * Highlight mode, selection, the unfocused-composer shortcuts and the touch gestures come from
 * {@link useMessageSelection} as the `page` surface; this island supplies how a message is revealed
 * in a window-virtualized list, and renders the count pill (or, on a phone, the header action bar)
 * and the long-press reaction bubble. A reply is handed to the footer composer on
 * `MESSAGE_REPLY_EVENT`, and a reply's quote jumps to its original — loading earlier pages first when
 * the original is above the loaded window.
 *
 * Ctrl/Cmd+F, or the channel header's Find, opens the thread's message finder ({@link useChatFind},
 * Decision #418) in place of the browser's find, which cannot see rows the virtualizer has not drawn.
 *
 * An address carrying `?m=<messageId>` (or a legacy `#m-` fragment) opens on that message instead of
 * the newest. A bubble's attachment tile opens the file preview over the feed
 * ({@link ChatAttachmentPreview}), whose "Go to message" jumps to the message here.
 *
 * THIN: first paint is the SSR-resolved latest page; the island owns view state (loaded window, pins,
 * reactions/favourites) and paginates via the API. A pin, a reaction and a favourite are server writes
 * (`/api/messages/[id]/pin`, `/api/messages/[id]/reactions`, the saved system), drawn at once and rolled
 * back with the server's reason when refused.
 *
 * LIVE: while the tab is visible it holds one long-poll of `GET /api/messaging/since` open (Decision
 * #339, ruling N2; CAS M6), so a message someone else sends appears without a reload, and an edit or a
 * delete for everyone (PROJECTS CH1) redraws its bubble — see the "Live updates" region. There is no
 * Realtime socket in the browser.
 */

export interface ChatFeedProps {
	projectId: string;
	channelId: string;
	/**
	 * The feed is an inbox conversation (`/messages`), whose id is `channelId`: an edit or a delete then
	 * names the conversation, as its send does, rather than a project and a channel (PROJECTS CH1).
	 */
	conversation?: boolean;
	/** SSR-resolved latest page, or null when the channel resolved to nothing. */
	initial: MessagePage | null;
	/**
	 * Optional custom older-page loader. When set, load-on-scroll-up calls this instead of the default
	 * project-channel pager (`MessagesService.page`) — so the SAME feed drives both a project channel
	 * (`/projects/…/chat`) and a global inbox conversation (`/messages/[id]/chat`, unified by `chatId`).
	 * Returns the strictly-older page for the cursor, or `null` on failure — exhaustion is a page whose
	 * `hasMore` is false, never a `null`, because the feed reports a `null` to the reader as an error.
	 */
	loadOlder?: (cursor: string) => Promise<MessagePage | null>;
	/**
	 * Called when the live poll lands messages from someone else in a visible tab — the conversation
	 * wrapper marks the thread read with it, since the reader is looking at them.
	 */
	onArrived?: (messages: ChatMessage[]) => void;
	/**
	 * Called when the live poll lands a reaction the viewer may have been told about — the wrapper marks
	 * the chat read with it too, so what is on screen does not light the Messages dot.
	 */
	onReacted?: () => void;
}

/** How close to the bottom (px) the reader must be for an arriving message to re-pin the feed. */
const PIN_SLACK_PX = 160;

/** Sticky chrome to clear when jumping to a message (top bar + header band + pinned banner). */
const JUMP_CLEARANCE = 150;
/** How many earlier pages a reply quote may load while looking for its original. */
const JUMP_PAGE_BUDGET = 8;
const JUMP_SETTLE_MS = [60, 220, 480];
const JUMP_PIN_MS = [900, 1500];
const JUMP_CANCEL_EVENTS = ["wheel", "touchstart", "keydown"] as const;
const STILL_FLASH_MS = 1800;

function highlightMs(): number {
	const raw = getComputedStyle(document.documentElement).getPropertyValue("--dur-highlight").trim();
	const ms = raw.endsWith("ms") ? parseFloat(raw) : parseFloat(raw) * 1000;
	return Number.isFinite(ms) ? ms : 0;
}

function nextFrame(): Promise<void> {
	return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function stripMessageAnchor(): void {
	const next = withoutMessageAnchor(location.pathname, location.search, location.hash);
	const state = history.state && typeof history.state === "object" ? history.state : {};
	history.replaceState({ ...state, fClientNav: false }, "", next);
}

export default function ChatFeed(
	{ projectId, channelId, conversation, initial, loadOlder: customLoadOlder, onArrived, onReacted }:
		ChatFeedProps,
): JSX.Element {
	// #region State
	const messages = useSignal<ChatMessage[]>(initial?.messages ?? []);
	const hasMore = useSignal<boolean>(initial?.hasMore ?? false);
	const cursor = useSignal<string | null>(initial?.nextCursor ?? null);
	const loadingOlder = useSignal(false);
	/**
	 * The last older-page load failed while the browser was ONLINE — a server or payload fault, which
	 * the offline stall deliberately does not speak for. Gates `loadOlder` the way `stall.blocked`
	 * does, so a sentinel still in view cannot turn a failing endpoint into a request loop; only the
	 * reader's Retry lifts it.
	 */
	const olderFailed = useSignal(false);
	/**
	 * The placeholder gate, kept separate from {@link loadingOlder} on purpose: that flag is the
	 * re-entrancy guard and has to flip the instant a fetch starts, while this one only decides
	 * whether the wait has lasted long enough to be worth drawing.
	 */
	const skeleton = useSkeletonGate();
	const highlightId = useSignal<string | null>(null);
	const preview = useSignal<ChatPreviewRequest | null>(null);
	const canPin = initial?.permissions.canPin ?? false;
	const mobile = useIsMobile();
	const scope = chatFeedScope(projectId, channelId);

	const rootRef = useRef<HTMLDivElement>(null);
	const viewportRef = useRef<HTMLDivElement>(null);
	const sentinelRef = useRef<HTMLDivElement>(null);
	// The document scrollHeight captured just before a prepend, to re-anchor after the reflow.
	const anchorRef = useRef<number | null>(null);
	// #endregion

	// The sends still in flight from this page (Decision #684), drawn below the stored history.
	const pending = pendingFor(channelId, ownSenderOf(messages.value));
	const rows = buildRows(pending.length > 0 ? [...messages.value, ...pending] : messages.value);
	const pinned = messages.value.filter((m) => m.pinned).slice(-3).reverse();

	// #region Virtualization (window scroll, variable heights, id-keyed)
	const vs = useVirtualScroll({
		count: rows.length,
		itemSize: (i) => estimateRowSize(rows[i]),
		useWindow: true,
		parentRef: viewportRef,
		getItemKey: (i) => rows[i].key,
		overscan: 6,
	});
	const vsRef = useRef(vs);
	vsRef.current = vs;

	/**
	 * Re-measure a row whenever its height changes after it mounted.
	 *
	 * The virtualizer measures a row when it is first drawn and never again, and a row's height moves
	 * after that more often than it looks: a long message's Show more, an image finishing loading, a
	 * reaction row appearing. Without this the next row keeps its old offset and the grown one slides
	 * underneath it. One observer for the whole feed; a row is observed while it is drawn.
	 */
	const resizeRef = useRef<ResizeObserver | null>(null);
	const measureRef = useRef(vs.measureElement);
	measureRef.current = vs.measureElement;
	useEffect(() => () => resizeRef.current?.disconnect(), []);
	const measureRow = useCallback((el: HTMLElement | null) => {
		if (!el) return;
		measureRef.current(el);
		// Created on the first row rather than in an effect: the rows drawn by the first render mount
		// before any effect runs, and would otherwise never be observed.
		if (!resizeRef.current && typeof ResizeObserver !== "undefined") {
			resizeRef.current = new ResizeObserver((entries) => {
				for (const entry of entries) {
					// A row the virtualizer has scrolled away is let go rather than held for the session.
					if (!entry.target.isConnected) resizeRef.current?.unobserve(entry.target);
					else measureRef.current(entry.target as HTMLElement);
				}
			});
		}
		resizeRef.current?.observe(el);
	}, []);
	// #endregion

	// #region Load older (top sentinel → prepend → re-anchor)
	const topVisible = useIntersectionObserver({
		targetRef: sentinelRef,
		rootMargin: "600px 0px 0px 0px",
	}).visible;

	const inflightOlder = useRef<Promise<boolean> | null>(null);

	/**
	 * Fetch the next-older page. Resolves whether a page actually landed. `retry` is the reader's
	 * explicit Retry, the one caller allowed past a standing online failure. A call made while a page
	 * is already on its way shares that fetch, so a jump paging back never mistakes the sentinel's
	 * load for the end of history.
	 */
	function loadOlder(retry = false): Promise<boolean> {
		if (inflightOlder.current) return inflightOlder.current;
		// A stalled feed waits for Retry (or the reconnection): the top sentinel stays in view after a
		// failed page, and without this guard every intersection change would re-fire the request.
		if (
			stall.blocked.value || (olderFailed.value && !retry) || !hasMore.value || !cursor.value
		) {
			return Promise.resolve(false);
		}
		const run = fetchOlder(cursor.value).finally(() => {
			inflightOlder.current = null;
		});
		inflightOlder.current = run;
		return run;
	}

	async function fetchOlder(before: string): Promise<boolean> {
		loadingOlder.value = true;
		skeleton.begin();
		const doc = document.scrollingElement ?? document.documentElement;
		anchorRef.current = doc.scrollHeight;
		let landed = false;
		try {
			const page = customLoadOlder
				? await customLoadOlder(before)
				: await MessagesService.page(projectId, channelId, before).then((res) =>
					res.ok && res.data ? res.data.page : null
				);
			if (page) {
				landed = true;
				messages.value = [...page.messages, ...messages.value];
				hasMore.value = page.hasMore;
				cursor.value = page.nextCursor;
			} else {
				anchorRef.current = null;
			}
		} catch (err) {
			anchorRef.current = null;
			logger.error("Chat feed: loading earlier messages threw", { channelId, err });
		} finally {
			loadingOlder.value = false;
			skeleton.end();
			// An offline failure is the stall's to report; any other failure is this feed's own.
			const offline = stall.settle(landed);
			olderFailed.value = !landed && !offline;
			if (olderFailed.value) {
				logger.error("Chat feed: earlier messages failed to load", { channelId });
			}
		}
		return landed;
	}
	/** The offline stall for the OLDER edge — this feed loads upward, so its notice sits at the top. */
	const stall = useOfflineStall(async () => {
		await loadOlder();
	});

	useSignalEffect(() => {
		if (topVisible.value) void loadOlder();
	});

	// After a prepend grows the document above the viewport, add the delta back so the view stays put.
	useLayoutEffect(() => {
		if (anchorRef.current == null) return;
		const doc = document.scrollingElement ?? document.documentElement;
		const delta = doc.scrollHeight - anchorRef.current;
		anchorRef.current = null;
		if (delta !== 0) globalThis.scrollBy(0, delta);
	}, [messages.value.length]);
	// #endregion

	// #region Open at the bottom (re-pin as measurements settle)
	// The feed opens on the NEWEST message. Every navigation is a full page load, so this mounts fresh
	// each time; we pin to the end immediately and again as the variable-height rows measure in, on the
	// SAME window scroller the feed virtualizes against (`vs.scrollToEnd`, `useWindow`). An address
	// naming a message skips the re-pins, which would carry the reader away from it.
	useEffect(() => {
		vs.scrollToEnd("auto");
		const target = messageAnchorOf(location.search, location.hash);
		if (target) {
			stripMessageAnchor();
			void jumpTo(target, true);
			return;
		}
		const timers = [60, 220, 480].map((ms) => setTimeout(() => vs.scrollToEnd("auto"), ms));
		return () => timers.forEach(clearTimeout);
	}, []);
	// #endregion

	// #region Appending what the composer just sent
	/**
	 * The composer lives in the footer BAND and this feed in the body, so they are separate hydration
	 * roots that cannot call each other. It announces a persisted message on `window`; this appends it
	 * and re-pins to the bottom, which is what makes a send visible without a reload.
	 *
	 * Guarded three ways, because the event is global: the channel must match (a pop-out chat on
	 * another conversation is on the same page), the payload must actually parse as a message (it
	 * crosses an untyped `CustomEvent` boundary), and an id already present is ignored — a re-send or
	 * a second listener must not double the row.
	 */
	useEffect(() => {
		function onSent(event: Event): void {
			const detail = (event as CustomEvent<MessageSentDetail>).detail;
			if (!detail || detail.channelId !== channelId) return;
			const parsed = ChatMessageSchema.safeParse(detail.message);
			if (!parsed.success) return;
			if (messages.value.some((m) => m.id === parsed.data.id)) return;
			messages.value = [...messages.value, parsed.data];
			// After the row has been laid out, not before — the feed virtualizes against the window, so
			// pinning in the same tick scrolls to where the end USED to be.
			requestAnimationFrame(() => vs.scrollToEnd("auto"));
		}
		globalThis.addEventListener(MESSAGE_SENT_EVENT, onSent);
		return () => globalThis.removeEventListener(MESSAGE_SENT_EVENT, onSent);
	}, [channelId]);

	// A send is drawn the moment it is pressed (the outbox), so the feed pins to it then, not on storing;
	// a send that then fails or is blocked grows its row, so a reader at the end is kept there to see why.
	const pendingKey = pendingStateKey(channelId);
	const pendingCount = useRef(pending.length);
	useEffect(() => {
		const grew = pending.length > pendingCount.current;
		pendingCount.current = pending.length;
		const doc = document.scrollingElement ?? document.documentElement;
		const atEnd = globalThis.innerHeight + globalThis.scrollY >= doc.scrollHeight - PIN_SLACK_PX;
		if (grew || (pending.length > 0 && atEnd)) {
			requestAnimationFrame(() => vsRef.current.scrollToEnd("auto"));
		}
	}, [pendingKey]);
	// #endregion

	// #region Live updates (the long-poll)
	const onArrivedRef = useRef(onArrived);
	onArrivedRef.current = onArrived;
	const onReactedRef = useRef(onReacted);
	onReactedRef.current = onReacted;
	/** The viewer's reaction writes still in flight: message id → emoji → asked to be in it. */
	const pendingReactions = useRef(new Map<string, Map<string, boolean>>());

	/**
	 * Land what a poll brought: merged by id (so the sender's own message, already appended on send, is
	 * not doubled) and in time order. The window re-pins to the bottom only when the reader was already
	 * there — someone reading history is not carried away from it. Someone else's message is announced
	 * in the feed's polite live region, plays the chat sound (when the setting is on) and reaches
	 * `onArrived`; any arrival tells the inbox lane to re-read.
	 */
	function receive(arrivals: ChatMessage[]): void {
		// The viewer's own send can come back here before its answer: it replaces the local copy.
		claimEchoes(channelId, arrivals);
		const merged = mergeArrivals(messages.peek(), arrivals);
		if (!merged) return;
		const doc = document.scrollingElement ?? document.documentElement;
		const atBottom = globalThis.innerHeight + globalThis.scrollY >= doc.scrollHeight - PIN_SLACK_PX;
		messages.value = merged.messages;
		if (atBottom) requestAnimationFrame(() => vsRef.current.scrollToEnd("auto"));
		const theirs = merged.added.filter((m) => !m.isOwn);
		if (theirs.length > 0) {
			const from = theirs[0].sender?.name;
			sel.status.value = theirs.length > 1
				? `${theirs.length} new messages`
				: from
				? `New message from ${from}`
				: "New message";
			void playChatSound();
			onArrivedRef.current?.(theirs);
		}
		globalThis.dispatchEvent(
			new CustomEvent<ChatActivityDetail>(CHAT_ACTIVITY_EVENT, { detail: { channelId } }),
		);
	}

	/**
	 * Redraw what a poll changed in place: an edit's new words, or a tombstone where a message was
	 * deleted for everyone. Changes are never announced and never chime; a message the viewer was
	 * editing that its author deleted elsewhere closes its editor. The inbox lane re-reads too, since
	 * the conversation's preview may have been the message that changed.
	 */
	function revise(changes: MessageChange[]): void {
		const revised = reviseMessages(messages.peek(), changes);
		if (!revised) return;
		messages.value = revised.messages;
		const editing = editingId.peek();
		if (editing && revised.deleted.includes(editing)) editingId.value = null;
		globalThis.dispatchEvent(
			new CustomEvent<ChatActivityDetail>(CHAT_ACTIVITY_EVENT, { detail: { channelId } }),
		);
	}

	/**
	 * Redraw the chips of messages someone reacted to or took a reaction back from (PRD-E20), in the
	 * order already drawn, keeping the viewer's own tap that has not answered yet. Never announced; one
	 * the viewer may have been told about reaches `onReacted`.
	 */
	function reviseChips(changes: ReactionChange[]): void {
		const revised = reviseReactions(messages.peek(), changes, pendingReactions.current);
		if (revised) messages.value = revised;
		if (reactionsReachViewer(messages.peek(), changes)) onReactedRef.current?.();
	}

	/*
	 * One request in flight while the tab is visible, carrying the tag of the last answer (before the
	 * first, the newest message held). The server answers the moment a message lands in this chat or
	 * one is edited or deleted, or after its hold; hiding the tab aborts it and showing the tab polls at
	 * once; failures back off to a minute (`startLivePoll`). A feed whose address resolved to nothing
	 * has nothing to poll.
	 */
	useEffect(() => {
		if (!initial || typeof document === "undefined") return;
		const chat = conversation || scope.kind === "conversation"
			? { ref: channelId }
			: { ref: projectId, channel: channelId };
		const held = messages.peek().at(-1)?.id;
		let etag: string | null = held ? messageEtag(held) : null;
		const poll = startLivePoll({
			intervalMs: 0,
			visibility: document,
			async request(signal) {
				const answer = await MessagingService.since(chat, etag, signal);
				if (answer.kind === "changed") {
					etag = answer.etag ?? etag;
					receive(answer.data.messages);
					revise(answer.data.changes);
					reviseChips(answer.data.reactions ?? []);
				} else if (answer.kind === "unchanged") {
					etag = answer.etag ?? etag;
				}
				return pollOutcomeOf(answer);
			},
		});
		return () => poll.stop();
	}, [projectId, channelId]);
	// #endregion

	// #region Reveal (keyboard cursor) — window-virtualized
	/**
	 * Bring a message fully into the readable band — below the sticky header chrome and above the
	 * footer composer — moving the window only as far as needed. A row the virtualizer has not drawn
	 * is scrolled to by index instead, which also draws it.
	 */
	function reveal(id: string): void {
		const el = rootRef.current?.querySelector<HTMLElement>(
			`[data-message-id="${CSS.escape(id)}"]`,
		);
		if (!el) {
			const idx = rowIndexOfMessage(buildRows(messages.value), id);
			if (idx >= 0) vs.scrollToIndex(idx, -JUMP_CLEARANCE);
			return;
		}
		const rect = el.getBoundingClientRect();
		const footer = document.querySelector(".ui-middle-nav__footer")?.getBoundingClientRect();
		const bottom = footer && footer.top > 0 ? footer.top : globalThis.innerHeight;
		if (rect.top < JUMP_CLEARANCE) globalThis.scrollBy(0, rect.top - JUMP_CLEARANCE);
		else if (rect.bottom > bottom) globalThis.scrollBy(0, rect.bottom - bottom + 12);
	}

	const sel = useMessageSelection({
		surface: "page",
		channelId,
		rootRef,
		messages,
		reveal,
		scrollBy: (dy) => globalThis.scrollBy(0, dy),
	});
	// #endregion

	// #region Message finder (Ctrl/Cmd+F)
	const find = useChatFind({
		messages,
		hasMore,
		loadOlder: () => loadOlder(),
		jumpTo: (id) => void jumpTo(id),
		viewportRef,
		status: sel.status,
	});
	useFindTarget({ scopeRef: rootRef, open: find.show });
	// #endregion

	// #region Message actions (optimistic, immutable)
	function updateMessage(id: string, fn: (m: ChatMessage) => ChatMessage): void {
		messages.value = messages.value.map((m) => (m.id === id ? fn(m) : m));
	}
	/** An action taken from the highlight-mode menu or the header bar ends highlight mode. */
	function done(): void {
		if (sel.active.value) sel.exit();
	}
	/** Favourite (save) a message through the saved system (Decision #180), optimistic with rollback. */
	async function toggleFavorite(id: string): Promise<void> {
		const m = messages.value.find((x) => x.id === id);
		done();
		if (!m) return;
		const out = await toggleSaved("message", id, !m.favorited, (v) => updateMessage(id, (x) => ({ ...x, favorited: v })));
		if (out.message) sel.status.value = out.message;
	}
	/** Pin or unpin for the whole room (`/api/messages/[id]/pin`), optimistic with rollback. */
	async function togglePin(id: string): Promise<void> {
		const m = messages.value.find((x) => x.id === id);
		done();
		if (!m) return;
		const out = await toggleMessagePin(id, !m.pinned, (v) => updateMessage(id, (x) => ({ ...x, pinned: v })));
		if (out.message) sel.status.value = out.message;
	}
	/**
	 * Add or take back the viewer's reaction (`/api/messages/[id]/reactions`, COMMS MS5), optimistic
	 * with rollback; every reader with the chat open sees it at their next poll (PRD-E20). While the
	 * write is in flight the viewer's side of it is pending, so a poll answered meanwhile keeps it.
	 */
	async function react(id: string, emoji: string): Promise<void> {
		const m = messages.value.find((x) => x.id === id);
		done();
		if (!m || !isReactionEmoji(emoji)) return;
		const next = !hasMyReaction(m.reactions, emoji);
		const pending = pendingReactions.current;
		// A second tap while the first is in flight is dropped (the write discipline's own rule).
		if (pending.get(id)?.has(emoji)) return;
		const mine = pending.get(id) ?? new Map<string, boolean>();
		mine.set(emoji, next);
		pending.set(id, mine);
		try {
			const out = await toggleMessageReaction(
				id,
				chat,
				emoji,
				next,
				(on) => {
					mine.set(emoji, on);
					updateMessage(id, (x) => ({ ...x, reactions: withMyReaction(x.reactions, emoji, on) }));
				},
			);
			if (out.message) sel.status.value = out.message;
		} finally {
			mine.delete(emoji);
			if (mine.size === 0) pending.delete(id);
		}
	}
	function reply(id: string): void {
		const m = messages.value.find((x) => x.id === id);
		if (m) sel.reply(m);
	}
	/** Copy: the whole selection when this message is part of it, else just this message. */
	function copy(id: string): void {
		const ids = sel.active.value && sel.selected.value.includes(id) ? sel.selected.value : [id];
		void sel.copy(ids);
		done();
	}
	// #endregion

	// #region Edit and delete for everyone (PROJECTS CH1)
	/*
	 * The room's rules come with the page (`permissions.edits`, from `comms.message_edit_rules`); a page
	 * without them offers neither act. The Dev Context Switcher's `chatEdits` axis may open or freeze
	 * the chat for a preview; the doors still decide. What a bubble offers is `messageEditOffer` — the
	 * doors' own rule — read against the clock at render and again when the act is chosen, because the
	 * window can close while the page is open. Neither act is optimistic: the feed draws the door's
	 * answer, which for an edit is the re-masked words.
	 */
	const chat: MessageChat = conversation ? { conversationId: channelId } : { projectId, channelId };
	const serverRules = initial?.permissions.edits ?? null;
	const devEdits = useSignal(readDevSeam()?.chatEdits);
	useEffect(() => subscribeDevSeam((seam) => (devEdits.value = seam?.chatEdits)), []);
	const editingId = useSignal<string | null>(null);
	const savingEdit = useSignal(false);
	const deleteId = useSignal<string | null>(null);
	const deleteVisible = useSignal(false);
	const reportVisible = useSignal(false);
	const reportSubject = useSignal<ReportSubject | null>(null);
	/** Report someone else's message (T&S R2): an inbox thread's rows are DMs, a room's are project messages. */
	function askReport(id: string): void {
		done();
		reportSubject.value = {
			subjectType: conversation ? "dm_message" : "project_message",
			subjectId: id,
		};
		reportVisible.value = true;
	}

	function editRules(): MessageEditRules | null {
		const forced = devEdits.value;
		if (!serverRules || !forced || forced === "auto") return serverRules;
		return { ...serverRules, frozen: forced === "open" ? null : forced };
	}
	function offerFor(m: ChatMessage): { edit: boolean; delete: boolean } {
		const rules = editRules();
		if (!rules || !m.isOwn) return { edit: false, delete: false };
		const offer = messageEditOffer(m, rules, Date.now());
		return { edit: offer.edit === null, delete: offer.delete === null };
	}
	function startEdit(id: string): void {
		const m = messages.value.find((x) => x.id === id);
		const rules = editRules();
		done();
		if (!m || !rules) return;
		const refusal = messageEditOffer(m, rules, Date.now()).edit;
		if (refusal) {
			sel.status.value = messageEditRefusalText(refusal, rules);
			return;
		}
		editingId.value = id;
	}
	async function saveEdit(id: string, text: string, delta: MessageDelta | null): Promise<void> {
		if (savingEdit.value) return;
		savingEdit.value = true;
		const out = await editMessage(id, chat, text, delta);
		savingEdit.value = false;
		if (out.ok) {
			updateMessage(id, (m) => applyMessageChange(m, out.change));
			editingId.value = null;
		}
		sel.status.value = out.message;
	}
	function askDelete(id: string): void {
		done();
		deleteId.value = id;
		deleteVisible.value = true;
	}
	async function confirmDelete(): Promise<void> {
		const id = deleteId.value;
		deleteId.value = null;
		if (!id) return;
		const out = await deleteMessage(id, chat);
		if (out.ok) {
			updateMessage(id, (m) => applyMessageChange(m, out.change));
			if (editingId.value === id) editingId.value = null;
		}
		sel.status.value = out.message;
	}
	// #endregion

	// #region Jump to a (pinned or quoted) message
	const settleTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
	useEffect(() => {
		const stop = () => {
			settleTimers.current.forEach(clearTimeout);
			settleTimers.current = [];
		};
		const opts: AddEventListenerOptions = { capture: true, passive: true };
		for (const type of JUMP_CANCEL_EVENTS) globalThis.addEventListener(type, stop, opts);
		return () => {
			stop();
			for (const type of JUMP_CANCEL_EVENTS) globalThis.removeEventListener(type, stop, opts);
		};
	}, []);

	function flash(id: string): void {
		highlightId.value = id;
		const ms = highlightMs();
		setTimeout(() => {
			if (highlightId.value === id) highlightId.value = null;
		}, ms > 0 ? ms : STILL_FLASH_MS);
	}

	/**
	 * Scroll to a message and flash it. A reply's original can be older than anything loaded, so this
	 * pages backward — within a budget, so a quote of a very old message cannot pull a whole history —
	 * until it lands, and says so when it cannot. Once older pages have landed (or when `settle` asks,
	 * as an address's anchor does) it re-aims while the rows around the target measure in, through the
	 * latest render's offsets rather than the ones this call started with. Once the scroll has run, the
	 * drawn row is pinned exactly below the sticky chrome, since estimated offsets of rows not yet
	 * measured can leave it under the header. A wheel, touch or key from the reader stops the settling.
	 */
	async function jumpTo(id: string, settle = false): Promise<void> {
		const indexOf = () => rowIndexOfMessage(buildRows(messages.value), id);
		let idx = indexOf();
		let paged = false;
		for (let page = 0; idx < 0 && page < JUMP_PAGE_BUDGET && hasMore.value; page++) {
			if (!(await loadOlder())) break;
			paged = true;
			await nextFrame();
			idx = indexOf();
		}
		if (idx < 0) {
			sel.status.value = "That message is too far back to jump to — scroll up to find it.";
			return;
		}
		const aim = () => {
			const at = indexOf();
			if (at >= 0) vsRef.current.scrollToIndex(at, -JUMP_CLEARANCE);
		};
		const pin = () => {
			const row = rootRef.current?.querySelector<HTMLElement>(
				`[data-message-id="${CSS.escape(id)}"]`,
			);
			if (!row) {
				aim();
				return;
			}
			const drift = row.getBoundingClientRect().top - JUMP_CLEARANCE;
			if (Math.abs(drift) > 1) globalThis.scrollBy({ top: drift, behavior: "instant" });
		};
		aim();
		flash(id);
		settleTimers.current.forEach(clearTimeout);
		settleTimers.current = [
			...(settle || paged ? JUMP_SETTLE_MS.map((ms) => setTimeout(aim, ms)) : []),
			...JUMP_PIN_MS.map((ms) => setTimeout(pin, ms)),
		];
	}

	function openAttachment(messageId: string, index: number, trigger: HTMLElement): void {
		preview.value = { messageId, index, trigger };
	}
	// #endregion

	// #region Empty state
	/*
	 * Decided by the LIVE list, never by the page's `total`. The SSR page of a brand-new conversation
	 * reports `total: 0`, and a check on that constant kept the empty state on screen after the first
	 * message had been sent and announced — the row was in the list and the feed still said "quiet".
	 * The first message in a fresh thread is exactly the send a person watches for.
	 */
	if (messages.value.length === 0 && pending.length === 0 && !hasMore.value) {
		return (
			<div class="chat-feed chat-feed--empty" ref={rootRef}>
				{find.open.value && <ChatFindBar find={find} />}
				<ChatEmptyState />
			</div>
		);
	}
	// #endregion

	const selectedCount = sel.selected.value.length;

	function renderRow(row: FeedRow): JSX.Element {
		if (row.kind === "divider") {
			return (
				<div class="chat-day">
					<span class="chat-day__label">{row.day}</span>
				</div>
			);
		}
		if (row.message.type === "system") return <SystemMessage message={row.message} />;
		const offer = offerFor(row.message);
		return (
			<MessageBubble
				row={row}
				onEdit={offer.edit ? startEdit : undefined}
				onDelete={offer.delete ? askDelete : undefined}
				onReport={askReport}
				editing={editingId.value === row.message.id}
				saving={savingEdit.value}
				onSaveEdit={(id, text, delta) => void saveEdit(id, text, delta)}
				onCancelEdit={() => (editingId.value = null)}
				canPin={canPin}
				onReply={reply}
				onReact={react}
				onCopy={copy}
				onTogglePin={togglePin}
				onToggleFavorite={toggleFavorite}
				onJump={(id) => void jumpTo(id)}
				onOpenAttachment={openAttachment}
				selection={sel.rowFor(row.message)}
				delivery={deliveryOf(row.message.id)}
				selectionCount={selectedCount}
			/>
		);
	}

	const reactFor = sel.reactFor.value;

	return (
		<div
			class="chat-feed"
			data-reads-from="end"
			ref={rootRef}
			data-msg-highlight={sel.active.value ? "true" : undefined}
			data-msg-shift={sel.shift.value ? "true" : undefined}
			data-msg-touch={sel.touch.value ? "true" : undefined}
			data-has-pinned={pinned.length > 0 ? "true" : undefined}
		>
			<PinnedBanner
				pinned={pinned}
				canPin={canPin}
				onJump={(id) => void jumpTo(id)}
				onUnpin={(id) => void togglePin(id)}
			/>

			{find.open.value && <ChatFindBar find={find} />}

			<MessageSelectionBar
				selection={sel}
				messages={messages.value}
				canPin={canPin}
				mobile={mobile}
				onReply={(m) => sel.reply(m)}
				onTogglePin={togglePin}
				onToggleFavorite={toggleFavorite}
			/>

			<div
				class="chat-feed__viewport"
				ref={viewportRef}
				role="feed"
				aria-label="Messages"
				aria-busy={loadingOlder.value ? "true" : "false"}
			>
				<div class="chat-feed__sentinel" ref={sentinelRef} aria-hidden="true" />
				{
					/* The loading edge of this list is its TOP, so the offline notice lands there rather
					   than at the foot beside the composer. In flow, not an overlay: its Retry must be
					   clickable, which the pointer-transparent skeleton beneath deliberately is not. */
				}
				{stall.stalled.value && (
					<InlineNotice
						class="chat-feed__stall"
						text={OFFLINE_NOTICE_TEXT}
						actionLabel="Retry"
						onAction={stall.retry}
						busy={stall.retrying.value}
					/>
				)}
				{olderFailed.value && (
					<InlineNotice
						class="chat-feed__stall"
						text="Couldn’t load earlier messages."
						actionLabel="Retry"
						onAction={() => void loadOlder(true)}
						busy={loadingOlder.value}
					/>
				)}
				{
					/*
					 * `.chat-feed__older` is an absolutely-positioned, pointer-transparent overlay, so the
					 * placeholder costs the stream no height: the document grows only by the prepended
					 * messages, and the layout effect below re-anchors by exactly that delta.
					 */
				}
				{skeleton.visible.value && (
					<div class="chat-feed__older">
						<ProjectSkeleton shape="chat" label="Loading earlier messages…" />
					</div>
				)}

				<div class="chat-feed__sizer" style={`height:${vs.totalSize}px`}>
					{vs.virtualItems.map((vi) => {
						const row = rows[vi.index];
						if (!row) return null;
						const highlight = row.kind === "message" && highlightId.value === row.message.id;
						return (
							<div
								key={row.key}
								class="chat-feed__row"
								data-index={vi.index}
								data-highlight={highlight ? "true" : undefined}
								ref={measureRow}
								style={`--v-start:${vi.start}px`}
							>
								{renderRow(row)}
							</div>
						);
					})}
				</div>
			</div>

			{reactFor && sel.touch.value && (
				<ReactionBubble
					messageId={reactFor}
					rootRef={rootRef}
					onReact={(emoji) => void react(reactFor, emoji)}
					onDismiss={() => (sel.reactFor.value = null)}
				/>
			)}

			<p class="chat-feed__sr" role="status" aria-live="polite">{sel.status.value}</p>

			<ChatAttachmentPreview
				request={preview}
				messages={messages.value}
				scope={scope}
				onGoToMessage={(id) => void jumpTo(id)}
			/>

			<DeleteMessageDialog visible={deleteVisible} onAccept={() => void confirmDelete()} />
			<ReportDialog open={reportVisible} subject={reportSubject.value} />
		</div>
	);
}
