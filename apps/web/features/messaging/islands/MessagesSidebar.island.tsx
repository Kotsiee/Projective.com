import type { JSX } from "preact";
import { useComputed, useSignal, useSignalEffect } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import "../styles/messages.css";
import "../styles/inbox.css";
import {
	LaneBar,
	LaneCollapseButton,
	LaneCreateButton,
	LaneEmpty,
	LaneFilterPopover,
	LaneFooter,
	LaneFooterActions,
	LaneHead,
	LaneIconButton,
	LaneList,
	type LaneTabOption,
	LaneTabs,
	type LaneToggleOption,
	LaneToggleRow,
} from "@projective/ui/navigation";
import { LaneSearchField } from "@features/shortcuts/components/LaneSearchField.tsx";
import { SidebarToggleIcon } from "@web/features/shell/core/nav-icons.tsx";
import { CHAT_ACTIVITY_EVENT, MIDDLE_LANE_TOGGLE_EVENT } from "@web/utils/lane-events.ts";
import { LocalKeys, readStored, writeStored } from "@web/utils/storage-keys.ts";
import { MessagingIcon } from "../components/messaging-glyphs.tsx";
import { ConversationRow } from "../components/ConversationRow.tsx";
import {
	ConversationListSkeleton,
	InboxLoadingStatus,
	skeletonRowCount,
} from "../components/InboxSkeletons.tsx";
import { MessagesFilterPanel } from "../components/MessagesFilterPanel.tsx";
import { MessagesRail } from "../components/MessagesRail.tsx";
import { NewConversationModal } from "../components/NewConversationModal.tsx";
import { DeleteConversationDialog } from "../components/DeleteConversationDialog.tsx";
import { MessagingService } from "../core/MessagingService.ts";
import { pollOutcomeOf, startLivePoll } from "../core/live-poll.ts";
import { conversationHref } from "../core/conversation-model.ts";
import { folderOverrides, moveConversation, withFolder } from "../core/folder-moves.ts";
import {
	deleteConversationForMe,
	deletedConversations,
	muteOverrides,
	withMute,
} from "../core/conversation-overlays.ts";
import { readMarks, withRead } from "../core/read-marks.ts";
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
 * MessagesSidebar — the `/messages` inbox lane, the messaging counterpart of the `/projects` feed lane.
 * It renders BOTH presentations at once and lets CSS reveal exactly one via
 * `.ui-splitter[data-mode="collapsed"]`: an expanded stack and a collapsed {@link MessagesRail}. It
 * mounts the New Conversation + Message Settings modals (driven by the shared `messaging-state`
 * signals, so the conversation Members tab + header can open them too).
 *
 * **Chrome parity.** Every control is a shared `@projective/ui/navigation` lane primitive — the
 * {@link LaneHead}/{@link LaneFooter} bands, {@link LaneSearch}, {@link LaneIconButton},
 * {@link LaneToggleRow} (both the partition switch and the quick filters), {@link LaneList},
 * {@link LaneCollapseButton} — the
 * same components the `/projects` lane composes. Parity is therefore structural (one source of truth),
 * not a visual copy: a change to lane chrome lands on both surfaces at once.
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

/**
 * How long a refine must stay in flight before the placeholder replaces the list.
 *
 * Search is debounced at {@link SEARCH_DEBOUNCE_MS} and the fixtures answer in single-digit
 * milliseconds, so a threshold-free placeholder would flash between one keystroke and the next — a
 * strobe that reads as breakage rather than progress. Past this point the wait is long enough to be
 * worth explaining.
 */
const SKELETON_DELAY_MS = 180;

/** Within a folder: everything, or only what the viewer starred (a single-select icon toggle row). */
const VIEW_TOGGLES: readonly LaneToggleOption<ConversationView>[] = [
	{ key: "inbox", label: "All", icon: <MessagingIcon name="inbox" /> },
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
	const collapsed = useSignal(false);

	const searchTimer = useRef<number | null>(null);
	const reqId = useRef(0);
	/** The `ETag` of the list a background refresh last drew; a refine clears it. */
	const listTag = useRef<string | null>(null);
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

	/**
	 * The in-flight flag is cleared in a `finally`, under the request-staleness guard.
	 *
	 * Every other arrangement leaks it on some path, and a leaked flag is now load-bearing: the
	 * placeholder is gated on it, so a flag that never clears is a placeholder that never stops. The
	 * guard is what keeps a superseded request from clearing anything — the newer request it lost to
	 * owns both the flag and the answer.
	 */
	async function apply(): Promise<void> {
		const id = ++reqId.current;
		loading.value = true;
		listTag.current = null;
		try {
			const res = await MessagingService.conversations(listParams());
			if (id !== reqId.current) return; // a newer request superseded this one
			if (res.ok && res.data) {
				serverList.value = res.data.page.conversations;
				error.value = null;
			} else {
				// Previously the message was dropped and the stale list stayed on screen with no signal.
				error.value = res.message ?? "Couldn't refresh your conversations.";
			}
			persistFilters();
		} catch {
			// The transport folds its own failures into a soft result rather than throwing, so reaching
			// here means something below it did not. It still resolves to a stated failure.
			if (id === reqId.current) error.value = "Couldn't refresh your conversations.";
		} finally {
			if (id === reqId.current) loading.value = false;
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

	function resetFilters(): void {
		filter.value = {};
		sort.value = DEFAULT_CONVERSATION_SORT;
		dir.value = defaultConversationSortDir(DEFAULT_CONVERSATION_SORT);
		void apply();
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
	 * so a refresh steps aside for it, and a refresh that a refine overtook is dropped. The visibility
	 * listener and the timer are browser APIs, which is why this is an effect.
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
				const answer = await MessagingService.conversationsIfChanged(
					listParams(),
					listTag.current,
					signal,
				);
				if (id !== reqId.current) return pollOutcomeOf(answer);
				if (answer.kind === "changed") {
					serverList.value = answer.data.page.conversations;
					listTag.current = answer.etag;
					error.value = null;
				} else if (answer.kind === "unchanged") {
					listTag.current = answer.etag;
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

	// #region Hydrate: saved filters, dev-seam role, lane density
	useEffect(() => {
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
		// Seed the collapse toggle from the splitter's persisted density (matches the projects lane).
		try {
			const el = globalThis.document?.querySelector(".ui-splitter");
			collapsed.value = (el as HTMLElement | null)?.dataset.mode === "collapsed";
		} catch { /* no DOM — non-fatal */ }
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
	const folderTabs = useComputed<LaneTabOption<InboxFolder>[]>(() =>
		INBOX_FOLDERS.map((f) => {
			const count = f === "requests" ? unreadByFolder.value.requests : 0;
			return {
				value: f,
				label: INBOX_FOLDER_LABELS[f],
				dot: count > 0,
				hint: count > 0 ? `${count} unread` : undefined,
			};
		})
	);

	const services = useComputed(() => serviceOptions(optionSource.value));
	const products = useComputed(() => productOptions(optionSource.value));
	const entities = useComputed(() => entityOptions(optionSource.value));
	const filterCount = useComputed(() => activeFilterCount({ filter: filter.value }));
	const popoverCount = useComputed(() =>
		filterCount.value + (isDefaultConversationSort(sort.value, dir.value) ? 0 : 1)
	);
	const activeQuick = useComputed<QuickKey[]>(() => (unread.value ? ["unread"] : []));
	// #endregion

	// #region Loading placeholder
	/*
	 * Gated on the FETCH LIFECYCLE and on nothing else — never on how many rows are on screen. A
	 * partition or a search that legitimately matches nothing is empty, so an emptiness-gated
	 * placeholder covers the empty state that exists to explain it, and a wait that resolves badly
	 * ends up showing neither. Emptiness is an answer, not a stage.
	 *
	 * The row COUNT is a different question, and there the visible list is exactly the right input:
	 * the placeholder mirrors what it replaces, so the lane does not jump.
	 */
	const skeleton = useSignal(false);
	const skeletonRows = useSignal(0);

	useSignalEffect(() => {
		if (!loading.value) {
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
	/** Star or unstar through the saved system (Decision #180), optimistic with rollback. */
	async function toggleStar(id: string): Promise<void> {
		const c = merged.value.find((x) => x.id === id);
		if (!c) return;
		const out = await toggleSaved("conversation", id, !c.starred, (v) => (stars.value = { ...stars.value, [id]: v }));
		if (out.ok) said.value = out.message;
		else if (out.message) error.value = out.message;
	}
	async function move(id: string, to: InboxFolder): Promise<void> {
		const from = merged.value.find((x) => x.id === id)?.folder;
		if (!from || from === to) return;
		const refused = await moveConversation(id, from, to);
		if (refused) error.value = refused;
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
	// #endregion

	/** Drive the whole middle-nav lane's width via the splitter (shared collapse event). */
	function setLaneCollapsed(next: boolean): void {
		collapsed.value = next;
		try {
			globalThis.dispatchEvent(
				new CustomEvent(MIDDLE_LANE_TOGGLE_EVENT, { detail: { collapsed: next } }),
			);
		} catch { /* SSR / no window — non-fatal */ }
	}

	const emptyNote = q.value || filterCount.value > 0 || activeQuick.value.length > 0
		? "Try clearing a filter or widening your search."
		: view.value === "starred"
		? "Star a conversation to pin it here."
		: folder.value === "archived"
		? "Conversations you archive are kept here."
		: folder.value === "requests"
		? "Messages from people you haven't worked with yet wait here until you reply."
		: "Conversations you start or receive will appear here.";

	return (
		<div class="msg-sidebar" data-role={role.value}>
			{/* Collapsed rail — CSS reveals it only at the narrow density. */}
			<MessagesRail
				recent={displayed.value.slice(0, 8)}
				activeId={activeId}
				onNew={() => openNewConversation()}
				onSettings={() => openSettings("messaging")}
				onExpand={() => setLaneCollapsed(false)}
			/>

			{/* Expanded stack. */}
			<div class="msg-sidebar__full">
				<LaneHead>
					<LaneTabs<InboxFolder>
						label="Inbox folders"
						class="msg-sidebar__folders"
						value={folder.value}
						options={folderTabs.value}
						onSelect={(next) => {
							folder.value = next;
							persistFilters();
						}}
					/>

					<LaneBar>
						<LaneSearchField
							value={q.value}
							placeholder="Search conversations"
							label="Search conversations"
							icon={<MessagingIcon name="search" />}
							onInput={onSearch}
						/>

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
					</LaneBar>

					<LaneToggleRow
						label="Inbox views"
						options={VIEW_TOGGLES}
						active={[view.value]}
						onToggle={(next) => {
							view.value = next;
							persistFilters();
						}}
						trailing={{
							label: "Quick filters",
							options: QUICK_TOGGLES,
							active: activeQuick.value,
							onToggle: onQuick,
						}}
					/>
				</LaneHead>

				{
					/*
					 * `busy` recedes the list to say the rows on screen are stale, which is the right answer
					 * for as long as they are still the rows on screen. Once the placeholder has replaced
					 * them there is nothing stale left to recede, and the list's opacity would take the
					 * placeholder down with it — a child cannot climb back out of its parent's opacity
					 * group. The announcement carries the state for assistive technology in both phases.
					 */
				}
				<LaneList label="Conversations" busy={loading.value && !skeleton.value}>
					<InboxLoadingStatus busy={skeleton.value} label="Loading conversations…" />
					<p class="ui-visually-hidden" role="status" aria-live="polite">{said.value}</p>
					{error.value && (
						<div class="msg-lane-error" role="alert">
							<p class="msg-lane-error__text">{error.value}</p>
							<button type="button" class="msg-lane-error__retry" onClick={() => void apply()}>
								Retry
							</button>
						</div>
					)}
					{skeleton.value
						? <ConversationListSkeleton rows={skeletonRows.value} />
						: displayed.value.length === 0
						? (
							<LaneEmpty
								icon={<MessagingIcon name="inbox" />}
								title="Nothing here yet"
								note={emptyNote}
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
									onDelete={del}
									onCopied={(ok) => {
										said.value = ok ? "Link copied" : "Couldn't copy the link";
									}}
								/>
							))
						)}
				</LaneList>

				<LaneFooter>
					<LaneCollapseButton
						collapsed={collapsed.value}
						icon={<SidebarToggleIcon />}
						onToggle={() => setLaneCollapsed(!collapsed.value)}
					/>
					<LaneFooterActions>
						<LaneIconButton
							icon={<MessagingIcon name="settings" />}
							label="Message settings"
							tooltipPlacement="top"
							onClick={() => openSettings("messaging")}
						/>
						<LaneCreateButton
							label="New message"
							icon={<MessagingIcon name="compose" />}
							onClick={() => openNewConversation()}
						/>
					</LaneFooterActions>
				</LaneFooter>
			</div>

			{/* The new-conversation modal (driven by the shared messaging-state signal). Message settings open in the contextual Settings modal (Decision #150). */}
			<NewConversationModal />
			<DeleteConversationDialog
				open={deleteOpen}
				conversation={deleting.value}
				onAccept={(c) => void confirmDelete(c)}
			/>
		</div>
	);
}
