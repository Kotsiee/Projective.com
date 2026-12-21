import type { JSX } from "preact";
import { batch, useComputed, useSignal, useSignalEffect } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { SKELETON_DELAY_MS } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
// The conversation body's wrapper. The header that also carries it is absent when a conversation is not found.
import "@web/features/projects/styles/channel-header.css";
import "../styles/messages.css";
import "../styles/inbox.css";
import {
	CanvasContextMenu,
	LaneEmpty,
	LaneFilterIcons,
	LaneFilterPopover,
	type LaneToggleOption,
	LaneToggleRow,
	MiddleLane,
	type MiddleLaneTab,
	useLaneState,
} from "@projective/ui/navigation";
import { LaneSearchField } from "@features/shortcuts/components/LaneSearchField.tsx";
import { laneCollapse } from "@web/features/shell/core/lane-collapse.tsx";
import { CHAT_ACTIVITY_EVENT } from "@web/utils/lane-events.ts";
import { laneToggleRows } from "@web/utils/canvas-menu-rows.ts";
import { LocalKeys, readStored, writeStored } from "@web/utils/storage-keys.ts";
import { MessagingIcon, type MessagingIconName } from "../components/messaging-glyphs.tsx";
import { ConversationRow } from "../components/ConversationRow.tsx";
import {
	ConversationListSkeleton,
	InboxLoadingStatus,
	skeletonRowCount,
} from "../components/InboxSkeletons.tsx";
import { MessagesFilterPanel } from "../components/MessagesFilterPanel.tsx";
import { NewConversationModal } from "../components/NewConversationModal.tsx";
import { DeleteConversationDialog } from "../components/DeleteConversationDialog.tsx";
import {
	conversationListKeyOf,
	loadConversationList,
	MessagingService,
} from "../core/MessagingService.ts";
import {
	invalidateMessagesCache,
	messagesCacheEpoch,
	recallConversationList,
	rememberConversationList,
} from "../core/messages-cache.ts";
import { pollOutcomeOf, startLivePoll } from "../core/live-poll.ts";
import { inboxAreaMenu } from "../core/conversation-menu.ts";
import { conversationHref } from "../core/conversation-model.ts";
import { folderOverrides, moveConversation, withFolder } from "../core/folder-moves.ts";
import {
	deleteConversationForMe,
	deletedConversations,
	muteOverrides,
	setConversationMuted,
	withMute,
} from "../core/conversation-overlays.ts";
import { markConversationSeen, readMarks, withRead } from "../core/read-marks.ts";
import { openNewConversation } from "../core/messaging-state.ts";
import { openSettings } from "@features/settings/core/settings-bridge.ts";
import { liveMessagingRole, readDevSeam, subscribeDevSeam } from "../core/messaging-view.ts";
import {
	activeFilterCount,
	CONVERSATION_SORT_OPTIONS,
	type ConversationSort,
	type ConversationSortDir,
	DEFAULT_CONVERSATION_SORT,
	defaultConversationSortDir,
	entityOptions,
	isConversationSort,
	isConversationSortDir,
	isDefaultConversationSort,
	productOptions,
	serviceOptions,
	sortConversations,
} from "../core/conversation-filters.ts";
import {
	type ConversationFilter,
	type ConversationListPage,
	type ConversationListParams,
	type ConversationSummary,
	type ConversationView,
	folderUnreadCounts,
	INBOX_FOLDER_LABELS,
	INBOX_FOLDERS,
	InboxFolder,
	type MessagingRole,
} from "../types/messaging-types.ts";
import { toggleSaved } from "@features/saved/core/saved-state.ts";

/**
 * MessagesSidebar — the `/messages` inbox lane, on the shared `MiddleLane` (Decision #789): the folder
 * tabs, the search with its filters, the quick-filter row, one {@link ConversationRow} per conversation,
 * and the footer's New message, Message requests and Message settings. The lane lays itself out for its
 * width, so there is one list, whatever the lane's state. It mounts the New Conversation modal (driven
 * by the shared `messaging-state` signals, so the canvas can open it too).
 *
 * A narrow lane folds the quick-filter row away. The filter button then counts what is on, and its
 * popover leads with the same filters, so none is ever on with no way to see it or turn it off.
 *
 * THIN: first paint from SSR; search + advanced facets refine through the API (`MessagingService`).
 * The folder tabs (Primary · Requests · Archived) partition the loaded set client-side; a folder move
 * is optimistic and confirmed by the server (`folder-moves`). The open thread's read mark is the chat
 * island's POST, sent after paint, so its dot clears through the same kind of overlay (`read-marks`).
 * Favourite, Mute and Delete-for-me are server state too (the saved system; `comms.set_dm_muted` and
 * `comms.set_dm_deleted` through `conversation-overlays`, COMMS MS5), drawn at once and confirmed or
 * rolled back by the server; Delete asks first. The advanced-filter SET is role-specific and live-updates from the Dev Context Switcher's
 * `messagingRole` axis.
 *
 * LIVE: while the tab is visible the lane re-reads its list every {@link INBOX_REFRESH_MS} with
 * `If-None-Match` (a `304` when nothing moved — the rows are cached under the viewer's inbox version,
 * which another participant's send bumps), and at once when the open chat's poll lands a message
 * (`CHAT_ACTIVITY_EVENT`; Decision #339, ruling N2).
 *
 * CACHED: stale-while-revalidate through `messages-cache`, one entry per server query. The SSR page is
 * written through on mount; a refine to a query this tab has read paints at once (a fresh entry is
 * not re-read, a stale one is re-read quietly behind the rows); every background refresh writes its
 * answer — or, on a `304`, the confirmed rows — through, so the entry is never older than the lane.
 * Only a query with nothing to paint earns the placeholder.
 */

// #region Props
export interface MessagesSidebarProps {
	initial: ConversationListPage;
	/** The SSR messaging-view baseline (freelancer/client/business). */
	role: MessagingRole;
	/** SSR pathname — seeds the active conversation highlight. */
	path: string;
}
// #endregion

const SEARCH_DEBOUNCE_MS = 220;

/** How often a visible lane re-reads its list in the background. */
const INBOX_REFRESH_MS = 30_000;

/** What each folder shows where the lane folds its word away. */
const FOLDER_ICON: Record<InboxFolder, MessagingIconName> = {
	primary: "chat",
	requests: "inbox",
	archived: "archive",
};

/** Within a folder: everything, or only what the viewer starred (a single-select icon toggle row). */
const VIEW_TOGGLES: readonly LaneToggleOption<ConversationView>[] = [
	{ key: "inbox", label: "All", icon: <MessagingIcon name="chat" /> },
	{ key: "starred", label: "Starred", icon: <MessagingIcon name="star" /> },
];

/**
 * The permanent icon-only quick filters (mirrors the projects UtilityShortcuts row).
 *
 * Unread ONLY. A second "Starred" lived here — same glyph, same label, 160px from the Starred
 * partition above, narrowing the set instead of switching it, and resolving on a different timescale
 * (this row is a client overlay; the partition refetches). Two identical-looking controls with
 * different behaviour is not a shortcut, it is a coin toss; the partition owns starred.
 */
const QUICK_TOGGLES = [
	{ key: "unread" as const, label: "Unread", icon: <MessagingIcon name="mail" /> },
];

type QuickKey = (typeof QUICK_TOGGLES)[number]["key"];

/** The quick filters as the popover offers them while the lane has folded their row away. */
const FOLDED_FILTERS = [
	{ value: "starred" as const, label: "Starred", icon: <MessagingIcon name="star" /> },
	{ value: "unread" as const, label: "Unread", icon: <MessagingIcon name="mail" /> },
];

/** The active conversation id from the pathname (`/messages/{id}/…`), or null. */
function conversationIdFromPath(path: string): string | null {
	const segs = path.split("/").filter(Boolean);
	return segs[0] === "messages" && segs.length >= 2 ? segs[1] : null;
}

export default function MessagesSidebar(props: MessagesSidebarProps): JSX.Element {
	// Every navigation is a full page load, so the lane re-renders with a fresh `path` — the active
	// conversation is derived straight from it.
	const activeId = conversationIdFromPath(props.path);

	// #region State
	const role = useSignal<MessagingRole>(props.role);
	const serverList = useSignal<ConversationSummary[]>(props.initial.conversations);
	// The unfiltered full set — the source for the advanced-filter option lists (services/products/…).
	const optionSource = useSignal<ConversationSummary[]>(props.initial.conversations);
	/** Optimistic stars over the server rows, until the next read carries them. */
	const stars = useSignal<Record<string, boolean>>({});
	/** The last star outcome, for the polite live region. */
	const said = useSignal("");
	const folder = useSignal<InboxFolder>("primary");
	const view = useSignal<ConversationView>("inbox");
	const q = useSignal("");
	const unread = useSignal(false);
	const filter = useSignal<ConversationFilter>({});
	const sort = useSignal<ConversationSort>(DEFAULT_CONVERSATION_SORT);
	const dir = useSignal<ConversationSortDir>(defaultConversationSortDir(DEFAULT_CONVERSATION_SORT));
	const filterOpen = useSignal(false);
	const loading = useSignal(false);
	const error = useSignal<string | null>(null);
	/** The last read of the list failed, so what is on screen (or missing from it) is not its answer. */
	const readFailed = useSignal(false);
	const laneRef = useRef<HTMLDivElement>(null);
	const width = useLaneState(laneRef);

	const searchTimer = useRef<number | null>(null);
	const reqId = useRef(0);
	/** The `ETag` of the list a background refresh last drew; a refine clears it. */
	const listTag = useRef<string | null>(null);
	/** The read in flight has nothing for its query on screen — the only case for the placeholder. */
	const awaiting = useSignal(false);
	/** The read in flight re-checks a painted cache entry: the rows stay up and undimmed. */
	const quiet = useSignal(false);
	// #endregion

	// #region Fetch + refine
	/** The server facets the list is read with — a refine's and a background refresh's alike. */
	function listParams(): ConversationListParams {
		return {
			q: q.value || undefined,
			role: role.value,
			unread: unread.value || undefined,
			filter: activeFilterCount({ filter: filter.value }) > 0 ? filter.value : undefined,
		};
	}

	/** The cache key of the query whose answer `serverList` holds — the SSR query until a read lands. */
	const shownKey = useRef<string | null>(null);
	if (shownKey.current === null) shownKey.current = conversationListKeyOf({ role: props.role });
	/** That query's whole page, so a `304` can write the confirmed rows back through. */
	const shownPage = useRef<ConversationListPage>(props.initial);

	/** Paint one query's answer, and remember which query the rows on screen belong to. */
	function show(page: ConversationListPage, key: string): void {
		serverList.value = page.conversations;
		shownKey.current = key;
		shownPage.current = page;
		readFailed.value = false;
	}

	/**
	 * Bring the list to the current query, stale-while-revalidate.
	 *
	 * A cached answer is painted at once; a fresh one ends the call there (unless `force`, the
	 * explicit Retry), a stale one is re-read quietly behind the rows. Only a query with neither its
	 * rows on screen nor an entry marks the read as `awaiting` — the one state the placeholder may
	 * answer.
	 *
	 * The in-flight flags are cleared in a `finally`, under the request-staleness guard. Every other
	 * arrangement leaks them on some path, and a leaked flag is load-bearing: the placeholder is gated
	 * on it, so a flag that never clears is a placeholder that never stops. The guard is what keeps a
	 * superseded request from clearing anything — the newer request it lost to owns both the flags
	 * and the answer.
	 */
	async function apply(force = false): Promise<void> {
		const id = ++reqId.current;
		const params = listParams();
		const key = conversationListKeyOf(params);
		listTag.current = null;

		const hit = recallConversationList(key);
		if (hit) {
			show(hit.data, key);
			error.value = null;
		}
		if (hit && !hit.stale && !force) {
			batch(() => {
				loading.value = false;
				awaiting.value = false;
				quiet.value = false;
			});
			persistFilters();
			return;
		}

		batch(() => {
			loading.value = true;
			awaiting.value = shownKey.current !== key;
			quiet.value = hit !== null && !force;
		});
		try {
			const page = await loadConversationList(params);
			if (id !== reqId.current) return; // a newer request superseded this one
			show(page, key);
			error.value = null;
			persistFilters();
		} catch (err) {
			// A refusal carries the transport's soft message; previously it was dropped and the stale
			// list stayed on screen with no signal.
			if (id !== reqId.current) return;
			error.value = (err instanceof Error && err.message) ||
				"Couldn't refresh your conversations.";
			readFailed.value = true;
			persistFilters();
		} finally {
			if (id === reqId.current) {
				batch(() => {
					loading.value = false;
					awaiting.value = false;
					quiet.value = false;
				});
			}
		}
	}

	function persistFilters(): void {
		writeStored(
			"local",
			LocalKeys.MESSAGES_FILTERS,
			JSON.stringify({
				q: q.value,
				folder: folder.value,
				view: view.value,
				unread: unread.value,
				filter: filter.value,
				sort: sort.value,
				dir: dir.value,
			}),
		);
	}

	function onSort(next: ConversationSort): void {
		if (next === sort.value) return;
		sort.value = next;
		dir.value = defaultConversationSortDir(next);
		persistFilters();
	}

	function onDirection(next: ConversationSortDir): void {
		dir.value = next;
		persistFilters();
	}

	/** Everything the filter button counts, back to its default. The folder and the search stay. */
	function resetFilters(): void {
		batch(() => {
			filter.value = {};
			view.value = "inbox";
			unread.value = false;
			sort.value = DEFAULT_CONVERSATION_SORT;
			dir.value = defaultConversationSortDir(DEFAULT_CONVERSATION_SORT);
		});
		void apply();
	}

	/** The way out of a list that nothing matches: every filter, and the search with them. */
	function clearAll(): void {
		if (searchTimer.current) clearTimeout(searchTimer.current);
		q.value = "";
		resetFilters();
	}

	function onSearch(value: string): void {
		q.value = value;
		if (searchTimer.current) clearTimeout(searchTimer.current);
		searchTimer.current = setTimeout(() => void apply(), SEARCH_DEBOUNCE_MS) as unknown as number;
	}
	// #endregion

	// #region Live refresh
	/*
	 * A visible lane re-reads its list every INBOX_REFRESH_MS with `If-None-Match` — a 304 when nothing
	 * moved — and at once when the open chat's poll lands a message. A refine in flight owns the list,
	 * so a refresh steps aside for it, and a refresh that a refine overtook is dropped. Every answer
	 * writes through to the cache entry for the query — a new page, or on a 304 the rows it confirmed —
	 * unless a messaging write landed while it was out. The visibility listener and the timer are
	 * browser APIs, which is why this is an effect.
	 */
	useEffect(() => {
		if (typeof document === "undefined") return;
		const poll = startLivePoll({
			intervalMs: INBOX_REFRESH_MS,
			initialDelayMs: INBOX_REFRESH_MS,
			visibility: document,
			async request(signal) {
				if (loading.peek()) {
					return { ok: true, changed: false, retryAfterMs: null, stop: false, aborted: false };
				}
				const id = reqId.current;
				const params = listParams();
				const key = conversationListKeyOf(params);
				const since = messagesCacheEpoch();
				const answer = await MessagingService.conversationsIfChanged(
					params,
					listTag.current,
					signal,
				);
				if (id !== reqId.current) return pollOutcomeOf(answer);
				if (answer.kind === "changed") {
					show(answer.data.page, key);
					listTag.current = answer.etag;
					error.value = null;
					rememberConversationList(key, answer.data.page, since);
				} else if (answer.kind === "unchanged") {
					listTag.current = answer.etag;
					if (shownKey.current === key) rememberConversationList(key, shownPage.current, since);
				}
				return pollOutcomeOf(answer);
			},
		});
		const onActivity = () => poll.kick();
		globalThis.addEventListener(CHAT_ACTIVITY_EVENT, onActivity);
		return () => {
			poll.stop();
			globalThis.removeEventListener(CHAT_ACTIVITY_EVENT, onActivity);
		};
	}, []);
	// #endregion

	// #region Hydrate: SSR write-through, saved filters, dev-seam role
	useEffect(() => {
		// The server's answer is the freshest this tab holds for its query: write it through first, so
		// restored filters that name the same query are painted, not re-read.
		if (shownKey.current) {
			rememberConversationList(shownKey.current, props.initial, messagesCacheEpoch());
		}

		// Saved filter continuity.
		const rawFilters = readStored("local", LocalKeys.MESSAGES_FILTERS);
		if (rawFilters) {
			try {
				const saved = JSON.parse(rawFilters) as {
					q?: string;
					folder?: unknown;
					view?: ConversationView;
					unread?: boolean;
					filter?: ConversationFilter;
					sort?: unknown;
					dir?: unknown;
				};
				if (saved.q) q.value = saved.q;
				const savedFolder = InboxFolder.safeParse(saved.folder);
				if (savedFolder.success) folder.value = savedFolder.data;
				if (saved.view === "archived") folder.value = "archived";
				else if (saved.view) view.value = saved.view;
				if (saved.unread) unread.value = saved.unread;
				if (saved.filter) filter.value = saved.filter;
				if (isConversationSort(saved.sort)) {
					sort.value = saved.sort;
					dir.value = isConversationSortDir(saved.dir)
						? saved.dir
						: defaultConversationSortDir(saved.sort);
				}
			} catch { /* ignore */ }
		}
		// Dev-seam messaging-view override + live subscription.
		const recompute = () => {
			const next = liveMessagingRole(props.role, readDevSeam());
			if (next !== role.value) {
				role.value = next;
				void apply();
			}
		};
		recompute();
		const unsub = subscribeDevSeam(recompute);
		// Refetch once with any restored filters.
		if (rawFilters) void apply();
		return unsub;
	}, []);
	// #endregion

	// #region Derived (overlays + folder moves → folder → view → quick filters)
	const merged = useComputed<ConversationSummary[]>(() => {
		const s = stars.value;
		const mutes = muteOverrides.value;
		const gone = deletedConversations.value;
		const moved = folderOverrides.value;
		const read = readMarks.value;
		return serverList.value
			.filter((c) => !gone.has(c.id))
			.map((c) =>
				withRead(
					withFolder(withMute({ ...c, starred: s[c.id] ?? c.starred }, mutes), moved),
					read,
				)
			);
	});
	const displayed = useComputed<ConversationSummary[]>(() =>
		sortConversations(
			merged.value.filter((c) =>
				c.folder === folder.value && (view.value !== "starred" || c.starred) &&
				(!unread.value || c.unread)
			),
			sort.value,
			dir.value,
		)
	);
	const unreadByFolder = useComputed(() => folderUnreadCounts(merged.value));
	const folderTabs = useComputed<MiddleLaneTab<InboxFolder>[]>(() =>
		INBOX_FOLDERS.map((f) => {
			const count = f === "requests" ? unreadByFolder.value.requests : 0;
			return {
				key: f,
				label: INBOX_FOLDER_LABELS[f],
				icon: <MessagingIcon name={FOLDER_ICON[f]} />,
				dot: count > 0,
				hint: count > 0 ? `${count} unread` : undefined,
			};
		})
	);

	const services = useComputed(() => serviceOptions(optionSource.value));
	const products = useComputed(() => productOptions(optionSource.value));
	const entities = useComputed(() => entityOptions(optionSource.value));
	const filterCount = useComputed(() => activeFilterCount({ filter: filter.value }));
	const starredOnly = useComputed(() => view.value === "starred");
	/** Everything the reader has set but the search and the folder, the quick filters included. */
	const popoverCount = useComputed(() =>
		filterCount.value + (isDefaultConversationSort(sort.value, dir.value) ? 0 : 1) +
		(starredOnly.value ? 1 : 0) + (unread.value ? 1 : 0)
	);
	const activeQuick = useComputed<QuickKey[]>(() => (unread.value ? ["unread"] : []));
	// #endregion

	// #region Loading placeholder
	/*
	 * Gated on the FETCH LIFECYCLE and on nothing else — never on how many rows are on screen: a read
	 * in flight whose query has nothing to paint (`awaiting` — no rows for it on screen, no cache
	 * entry). A re-read behind painted rows is never a placeholder. A partition or a search that
	 * legitimately matches nothing is empty, so an emptiness-gated placeholder covers the empty state
	 * that exists to explain it, and a wait that resolves badly ends up showing neither. Emptiness is
	 * an answer, not a stage.
	 *
	 * The row COUNT is a different question, and there the visible list is exactly the right input:
	 * the placeholder mirrors what it replaces, so the lane does not jump.
	 */
	const skeleton = useSignal(false);
	const skeletonRows = useSignal(0);

	useSignalEffect(() => {
		if (!loading.value || !awaiting.value) {
			skeleton.value = false;
			return;
		}
		const timer = setTimeout(() => {
			skeletonRows.value = skeletonRowCount(displayed.peek().length);
			skeleton.value = true;
		}, SKELETON_DELAY_MS);
		return () => clearTimeout(timer);
	});
	// #endregion

	// #region Conversation-state actions (server state, optimistic with rollback)
	/** The conversation a confirmed Delete deletes for the viewer (kept while its dialog closes). */
	const deleting = useSignal<ConversationSummary | null>(null);
	const deleteOpen = useSignal(false);
	/**
	 * Star or unstar through the saved system (Decision #180), optimistic with rollback. The star is
	 * written by the saved system's own transport, not messaging's, so it drops the cached lists here.
	 */
	async function toggleStar(id: string): Promise<void> {
		const c = merged.value.find((x) => x.id === id);
		if (!c) return;
		const out = await toggleSaved(
			"conversation",
			id,
			!c.starred,
			(v) => (stars.value = { ...stars.value, [id]: v }),
		);
		invalidateMessagesCache();
		if (out.ok) said.value = out.message;
		else if (out.message) error.value = out.message;
	}
	async function move(id: string, to: InboxFolder): Promise<void> {
		const from = merged.value.find((x) => x.id === id)?.folder;
		if (!from || from === to) return;
		const refused = await moveConversation(id, from, to);
		if (refused) error.value = refused;
	}
	async function toggleMute(id: string): Promise<void> {
		const c = merged.peek().find((x) => x.id === id);
		if (!c) return;
		const out = await setConversationMuted(id, !c.muted);
		if (out.ok) said.value = out.message;
		else error.value = out.message;
	}
	/** Mark read without opening it; a message that arrives afterwards makes it unread again. */
	async function markRead(c: ConversationSummary): Promise<void> {
		if (await markConversationSeen(c.id, c.updatedAt)) said.value = "Marked as read.";
		else error.value = "That couldn't be marked as read. Try again.";
	}
	/** The empty-area menu's places: a folder, and whether only its unread conversations show. */
	function showInbox(next: InboxFolder, unreadOnly: boolean): void {
		const reread = unread.peek() !== unreadOnly;
		batch(() => {
			folder.value = next;
			view.value = "inbox";
			unread.value = unreadOnly;
		});
		// The folder is a partition of the rows held; unread is part of the server's query.
		if (reread) void apply();
		else persistFilters();
	}
	/** Ask, then delete for the viewer only (COMMS MS5). */
	function del(id: string): void {
		const c = merged.value.find((x) => x.id === id);
		if (!c) return;
		deleting.value = c;
		deleteOpen.value = true;
	}
	/** Delete once confirmed; leave the conversation when it was the one open. */
	async function confirmDelete(c: ConversationSummary): Promise<void> {
		const refused = await deleteConversationForMe(c.id);
		if (refused) {
			error.value = refused;
			return;
		}
		said.value = "Conversation deleted.";
		if (activeId === c.id) globalThis.location.assign("/messages");
	}

	/** Toggle the Unread quick filter — a server facet, so it refetches. */
	function onQuick(_key: QuickKey): void {
		unread.value = !unread.value;
		void apply();
	}
	/** Starred, or everything: a partition of the rows held. */
	function onView(next: ConversationView): void {
		view.value = next;
		persistFilters();
	}
	function onFolder(next: InboxFolder): void {
		folder.value = next;
		persistFilters();
	}
	// #endregion

	const inRequests = folder.value === "requests";
	/** Nothing to show because the read failed, which is not the same as nothing to list. */
	const failed = readFailed.value && error.value !== null && displayed.value.length === 0;
	const narrowed = q.value.trim().length > 0 || filterCount.value > 0 || unread.value;
	const folded = width.value === "compact" || width.value === "rail";

	return (
		<div class="msg-sidebar" data-role={role.value} ref={laneRef}>
			{
				/*
				 * `busy` recedes the list to say the rows on screen are stale, which is the right answer for
				 * as long as they are still the rows on screen. Once the placeholder has replaced them there
				 * is nothing stale left to recede, and the list's opacity would take the placeholder down
				 * with it. A quiet re-read of a painted cache entry recedes nothing either: those rows are
				 * this query's own, re-checked the way the background refresh re-checks them.
				 */
			}
			<MiddleLane<InboxFolder>
				label="Conversations"
				tabs={{
					label: "Inbox folders",
					activeKey: folder.value,
					items: folderTabs.value,
					onSelect: onFolder,
					panelId: "msg-lane-list",
				}}
				search={
					<LaneSearchField
						value={q.value}
						placeholder="Search conversations"
						label="Search conversations"
						icon={<MessagingIcon name="search" />}
						onInput={onSearch}
					/>
				}
				tools={
					<LaneFilterPopover
						open={filterOpen}
						active={popoverCount.value}
						icon={<MessagingIcon name="filter" />}
						onReset={resetFilters}
						sort={{
							options: CONVERSATION_SORT_OPTIONS,
							value: sort.value,
							direction: dir.value,
							onSort,
							onDirection,
						}}
					>
						{folded && (
							<LaneFilterIcons
								label="Quick filters"
								options={FOLDED_FILTERS}
								active={[
									...(starredOnly.value ? ["starred" as const] : []),
									...activeQuick.value,
								]}
								onToggle={(key) =>
									key === "starred"
										? onView(starredOnly.value ? "inbox" : "starred")
										: onQuick(key)}
							/>
						)}
						<MessagesFilterPanel
							role={role.value}
							params={{ filter: filter.value }}
							services={services.value}
							products={products.value}
							entities={entities.value}
							onApply={(next) => {
								filter.value = next.filter ?? {};
								void apply();
							}}
						/>
					</LaneFilterPopover>
				}
				filters={
					<LaneToggleRow
						label="Inbox views"
						options={VIEW_TOGGLES}
						active={[view.value]}
						onToggle={onView}
						trailing={{
							label: "Quick filters",
							options: QUICK_TOGGLES,
							active: activeQuick.value,
							onToggle: onQuick,
						}}
					/>
				}
				busy={loading.value && !quiet.value && !skeleton.value}
				primary={{
					label: "New message",
					shortLabel: "New",
					onClick: () => openNewConversation(),
				}}
				secondary={{
					label: "Message requests",
					icon: <MessagingIcon name="inbox" />,
					count: unreadByFolder.value.requests,
					pressed: inRequests,
					onClick: () => onFolder(inRequests ? "primary" : "requests"),
				}}
				settings={{ label: "Message settings", onClick: () => openSettings("messaging") }}
				collapse={laneCollapse()}
			>
				<InboxLoadingStatus busy={skeleton.value} label="Loading conversations…" />
				<p class="ui-visually-hidden" role="status" aria-live="polite">{said.value}</p>
				{error.value && !failed && (
					<div class="msg-lane-error" role="alert">
						<p class="msg-lane-error__text">{error.value}</p>
						<button type="button" class="msg-lane-error__retry" onClick={() => void apply(true)}>
							Retry
						</button>
					</div>
				)}
				{skeleton.value
					? <ConversationListSkeleton rows={skeletonRows.value} />
					: failed
					? (
						<div class="msg-lane-failure" role="alert">
							<LaneEmpty
								icon={<Icon name="refresh" />}
								title="Conversations didn't load"
								note={error.value ?? undefined}
								actions={
									<Button
										size="sm"
										variant="outlined"
										severity="secondary"
										label="Try again"
										loading={loading.value}
										onClick={() => void apply(true)}
									/>
								}
							/>
						</div>
					)
					: displayed.value.length === 0
					? (
						<ConversationsEmpty
							folder={folder.value}
							narrowed={narrowed}
							starred={starredOnly.value}
							onClear={clearAll}
						/>
					)
					: (
						displayed.value.map((c) => (
							<ConversationRow
								key={c.id}
								conversation={c}
								href={conversationHref(c.id)}
								active={activeId === c.id}
								onToggleStar={toggleStar}
								onMove={(id, to) => void move(id, to)}
								onToggleMute={(id) => void toggleMute(id)}
								onMarkRead={(row) => void markRead(row)}
								onDelete={del}
								onCopied={(ok) => {
									said.value = ok ? "Link copied" : "Couldn't copy the link";
								}}
							/>
						))
					)}
			</MiddleLane>

			{/* Driven by the shared messaging-state signal; the canvas and the phone's inbox open it too. */}
			<NewConversationModal />
			<CanvasContextMenu
				surface="lane"
				aria-label="Conversations lane actions"
				model={() =>
					inboxAreaMenu({
						compose: () => openNewConversation(),
						folder: folder.value,
						unreadOnly: unread.value,
						onFolder: showInbox,
						lane: laneToggleRows(),
					})}
			/>
			<DeleteConversationDialog
				open={deleteOpen}
				conversation={deleting.value}
				onAccept={(c) => void confirmDelete(c)}
			/>
		</div>
	);
}

// #region Nothing to list
/** Nothing to list, in words that say why, with the way out where there is one. */
function ConversationsEmpty(
	{ folder, narrowed, starred, onClear }: {
		folder: InboxFolder;
		/** A search or a filter is on. */
		narrowed: boolean;
		starred: boolean;
		onClear: () => void;
	},
): JSX.Element {
	if (narrowed) {
		return (
			<LaneEmpty
				icon={<MessagingIcon name="search" />}
				title="No conversations match"
				note="Nothing matches the search and filters you have set."
				actions={
					<Button
						size="sm"
						variant="outlined"
						severity="secondary"
						label="Clear filters"
						onClick={onClear}
					/>
				}
			/>
		);
	}
	if (starred) {
		return (
			<LaneEmpty
				icon={<MessagingIcon name="star" />}
				title="Nothing starred"
				note="Star a conversation to keep it here."
			/>
		);
	}
	return (
		<LaneEmpty
			icon={<MessagingIcon name={FOLDER_ICON[folder]} />}
			title={folder === "requests"
				? "No requests"
				: folder === "archived"
				? "Nothing archived"
				: "Nothing here yet"}
			note={folder === "requests"
				? "Messages from people you haven't worked with yet wait here until you reply."
				: folder === "archived"
				? "Conversations you archive are kept here."
				: "Conversations you start or receive appear here."}
		/>
	);
}
// #endregion
