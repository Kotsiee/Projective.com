import type { JSX } from "preact";
import { batch, useComputed, useSignal, useSignalEffect } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import "../styles/inbox.css";
import { Button } from "@projective/ui/fields";
import { SKELETON_DELAY_MS } from "@projective/ui/feedback";
import { CanvasContextMenu } from "@projective/ui/navigation";
import { laneToggleRows } from "@web/utils/canvas-menu-rows.ts";
import { LocalKeys, readStored, writeStored } from "@web/utils/storage-keys.ts";
import { DeleteConversationDialog } from "../components/DeleteConversationDialog.tsx";
import { MessagingIcon } from "../components/messaging-glyphs.tsx";
import { InboxRow } from "../components/InboxRow.tsx";
import {
	InboxListSkeleton,
	InboxLoadingStatus,
	skeletonRowCount,
} from "../components/InboxSkeletons.tsx";
import { conversationListKeyOf, loadConversationList } from "../core/MessagingService.ts";
import {
	invalidateMessagesCache,
	messagesCacheEpoch,
	recallConversationList,
	rememberConversationList,
} from "../core/messages-cache.ts";
import { conversationHref } from "../core/conversation-model.ts";
import { inboxAreaMenu } from "../core/conversation-menu.ts";
import { groupByDay } from "../core/inbox-model.ts";
import { openNewConversation } from "../core/messaging-state.ts";
import { moveConversation } from "../core/folder-moves.ts";
import { deleteConversationForMe, setConversationMuted } from "../core/conversation-overlays.ts";
import { markConversationSeen } from "../core/read-marks.ts";
import { liveMessagingRole, readDevSeam, subscribeDevSeam } from "../core/messaging-view.ts";
import {
	clearInboxFilters,
	inboxAll,
	inboxCommit,
	inboxDensity,
	inboxError,
	inboxFilter,
	inboxFolder,
	inboxHasMore,
	inboxLoading,
	inboxMerged,
	inboxNarrowed,
	inboxPlaceholder,
	inboxStars,
	inboxQuery,
	inboxRelation,
	inboxRole,
	inboxSeeded,
	inboxSort,
	inboxSortDir,
	inboxTotal,
	inboxUnreadOnly,
	inboxView,
	visibleConversations,
} from "../core/inbox-state.ts";
import {
	defaultConversationSortDir,
	isConversationSort,
	isConversationSortDir,
	isDefaultConversationSort,
} from "../core/conversation-filters.ts";
import {
	type ConversationListPage,
	type ConversationListParams,
	type ConversationSummary,
	InboxFolder,
	type MessagingRole,
} from "../types/messaging-types.ts";
import { toggleSaved } from "@features/saved/core/saved-state.ts";

/**
 * InboxView — the `/messages` BODY. This is the surface: the conversation list renders here, in the
 * content region, not in the 280px navigation lane.
 *
 * That placement is the region contract (`/wallet` is the reference — the lane is an accelerator, the
 * body is the surface), and it is also what makes the route survive the shell's `max-width: 767px`
 * rule, which removes the lane entirely. With the list in the body, losing the lane costs the viewer
 * their scope shortcuts, not their inbox.
 *
 * **This island is the single fetch owner.** The lane, header band and footer band write query intent
 * into `inbox-state` and call `commitInbox()`; only this component reads the list (through
 * {@link loadConversationList}, the cached read the lane shares), so there is one request path and no
 * region can drift from the data it is describing.
 *
 * THIN: first paint comes from SSR props; every refine goes through `/api/messaging/conversations`.
 * Star · mute · delete-for-me · a folder move are all server state, drawn at once through optimistic
 * overlays that the server confirms or rolls back (the saved system, `conversation-overlays`,
 * `folder-moves`). Deleting asks first ({@link DeleteConversationDialog}): it ends the viewer's access.
 *
 * Stale-while-revalidate through `messages-cache`, one entry per server query: the SSR page is written
 * through on mount, a query this tab has read before paints at once (a fresh entry is not re-read, a
 * stale one is re-read behind the rows with no placeholder), and only a query with nothing to paint
 * — no rows for it on screen, no entry — earns the placeholder.
 */

// #region Props
export interface InboxViewProps {
	initial: ConversationListPage;
	/** The SSR messaging-view baseline (freelancer / client / business). */
	role: MessagingRole;
	/** SSR pathname — seeds the active-row highlight when a conversation is open. */
	path: string;
}
// #endregion

export default function InboxView(props: InboxViewProps): JSX.Element {
	// #region Local state
	const reqId = useRef(0);

	/*
	 * Seed the shared signals synchronously so the SSR markup and the first client render agree.
	 *
	 * The guard is an explicit one-shot ref, NOT an emptiness test. Guarding on
	 * `inboxAll.value.length === 0` looks equivalent and is not: a search that legitimately matches
	 * nothing sets the list empty, which re-satisfies the condition on the very next render and
	 * re-seeds the original SSR conversations — so a zero-result query silently rendered the full
	 * inbox back. Empty is a real value here; only "have we seeded yet" may gate the seed.
	 */
	const seeded = useRef(false);
	/** The cache key of the query whose answer `inboxAll` holds — the SSR query until a read lands. */
	const shownKey = useRef("");
	if (!seeded.current) {
		seeded.current = true;
		inboxSeeded.value = true;
		inboxAll.value = props.initial.conversations;
		inboxTotal.value = props.initial.total;
		inboxHasMore.value = props.initial.hasMore;
		inboxRole.value = props.role;
		shownKey.current = conversationListKeyOf({ role: props.role });
	}
	/** The read in flight has nothing for its query on screen — the only case for the placeholder. */
	const awaiting = useSignal(false);
	// #endregion

	// #region Fetch (the one request path)
	/** The server facets of the current query — everything the read (and so its cache key) depends on. */
	function listParams(): ConversationListParams {
		const relations = inboxRelation.value ? [inboxRelation.value] : undefined;
		return {
			q: inboxQuery.value || undefined,
			role: inboxRole.value,
			unread: inboxUnreadOnly.value || undefined,
			filter: relations ? { ...inboxFilter.value, relations } : inboxFilter.value,
		};
	}

	/** Paint one query's answer, and remember which query the rows on screen belong to. */
	function show(page: ConversationListPage, key: string): void {
		batch(() => {
			inboxAll.value = page.conversations;
			inboxTotal.value = page.total;
			inboxHasMore.value = page.hasMore;
		});
		shownKey.current = key;
	}

	/**
	 * Bring the list to the current query, stale-while-revalidate.
	 *
	 * A cached answer is painted at once; a fresh one ends the call there (unless `force`, the
	 * explicit re-read of Try again), a stale one is re-read behind the rows. Only a query with neither
	 * its rows on screen nor an entry marks the read as `awaiting` — the one state the placeholder
	 * may answer.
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
		inboxError.value = null;

		const hit = recallConversationList(key);
		if (hit) show(hit.data, key);
		if (hit && !hit.stale && !force) {
			batch(() => {
				inboxLoading.value = false;
				awaiting.value = false;
			});
			persist();
			return;
		}

		batch(() => {
			inboxLoading.value = true;
			awaiting.value = shownKey.current !== key;
		});
		try {
			const page = await loadConversationList(params);
			if (id !== reqId.current) return; // superseded by a newer request
			show(page, key);
			persist();
		} catch (err) {
			// A refusal carries the transport's soft, human message — surface it rather than rendering
			// a failed fetch as an empty inbox, which would teach the viewer something untrue.
			if (id !== reqId.current) return;
			inboxError.value = (err instanceof Error && err.message) ||
				"Couldn't load your conversations.";
			persist();
		} finally {
			if (id === reqId.current) {
				batch(() => {
					inboxLoading.value = false;
					awaiting.value = false;
				});
			}
		}
	}

	function persist(): void {
		writeStored(
			"local",
			LocalKeys.MESSAGES_FILTERS,
			JSON.stringify({
				q: inboxQuery.value,
				folder: inboxFolder.value,
				view: inboxView.value,
				unread: inboxUnreadOnly.value,
				relation: inboxRelation.value,
				filter: inboxFilter.value,
				sort: inboxSort.value,
				dir: inboxSortDir.value,
			}),
		);
	}
	// #endregion

	// #region Hydrate: SSR write-through, saved query, density, dev-seam role, and the commit seam
	useEffect(() => {
		// The server's answer is the freshest this tab holds for its query: write it through first, so
		// a restored query that turns out to be the same one is painted, not re-read.
		rememberConversationList(shownKey.current, props.initial, messagesCacheEpoch());

		const rawDensity = readStored("local", LocalKeys.MESSAGES_DENSITY);
		if (rawDensity === "compact" || rawDensity === "comfortable") inboxDensity.value = rawDensity;

		let restored = false;
		const rawFilters = readStored("local", LocalKeys.MESSAGES_FILTERS);
		if (rawFilters) {
			try {
				const saved = JSON.parse(rawFilters) as Record<string, unknown>;
				if (typeof saved.q === "string" && saved.q) inboxQuery.value = saved.q;
				const savedFolder = InboxFolder.safeParse(saved.folder);
				if (savedFolder.success) inboxFolder.value = savedFolder.data;
				if (saved.view === "archived") inboxFolder.value = "archived";
				else if (saved.view === "inbox" || saved.view === "starred") inboxView.value = saved.view;
				if (saved.unread === true) inboxUnreadOnly.value = true;
				if (typeof saved.relation === "string") inboxRelation.value = saved.relation as never;
				if (saved.filter && typeof saved.filter === "object") {
					inboxFilter.value = saved.filter as never;
				}
				if (isConversationSort(saved.sort)) {
					inboxSort.value = saved.sort;
					inboxSortDir.value = isConversationSortDir(saved.dir)
						? saved.dir
						: defaultConversationSortDir(saved.sort);
				}
				restored = true;
			} catch { /* ignore */ }
		}

		// Register the commit seam so the lane / header / footer can ask for a refetch.
		inboxCommit.value = () => void apply();

		// Dev-seam messaging-view override + live subscription (no reload on an axis change).
		const recompute = () => {
			const next = liveMessagingRole(props.role, readDevSeam());
			if (next !== inboxRole.value) {
				inboxRole.value = next;
				inboxRelation.value = null; // the facet set changes with the role
				void apply();
			}
		};
		recompute();
		const unsub = subscribeDevSeam(recompute);

		if (restored) void apply();

		return () => {
			inboxCommit.value = null;
			unsub();
		};
	}, []);

	useSignalEffect(() => {
		persist();
	});

	// #endregion

	// #region Derived
	const activeId = (() => {
		const segs = props.path.split("/").filter(Boolean);
		return segs[0] === "messages" && segs.length >= 2 ? segs[1] : null;
	})();

	// The same pure derivation the header band runs, from the same shared signals. Publishing this
	// through a signal instead left the header one interaction behind the list it was counting.
	const rows = useComputed(() => visibleConversations());

	const groups = useComputed(() =>
		isDefaultConversationSort(inboxSort.value, inboxSortDir.value)
			? groupByDay(rows.value)
			: [{ key: "all", label: "", items: rows.value }]
	);
	const compact = useComputed(() => inboxDensity.value === "compact");
	// #endregion

	// #region Loading placeholder
	/*
	 * The placeholder is gated on the FETCH LIFECYCLE and on nothing else: a read in flight whose
	 * query has nothing to paint (`awaiting` — no rows for it on screen, no cache entry). A re-read
	 * behind painted rows is never a placeholder; those rows stay up under `aria-busy`.
	 *
	 * The tempting condition is "loading, and there is nothing on screen" — and it is the same trap
	 * the seed guard above documents, one surface further on. A query that legitimately matches
	 * nothing is empty, so an emptiness-gated placeholder covers the empty state that was supposed to
	 * explain it, and pairs with the `!loading` empty state to leave a wait that resolves badly
	 * showing neither. Emptiness is an answer, not a stage; only the request can say whether one is
	 * outstanding.
	 *
	 * The row COUNT is a different question, and there emptiness is exactly the right input: the
	 * placeholder mirrors the list it is replacing so the swap costs no height. The flag is the shared
	 * `inboxPlaceholder`, so the header band says "Loading…" exactly while the rows are placeholders.
	 */
	/** The last star outcome, for the polite live region. */
	const said = useSignal("");
	const skeleton = inboxPlaceholder;
	const skeletonRows = useSignal(0);

	useSignalEffect(() => {
		if (!inboxLoading.value || !awaiting.value) {
			skeleton.value = false;
			return;
		}
		const timer = setTimeout(() => {
			skeletonRows.value = skeletonRowCount(rows.peek().length);
			skeleton.value = true;
		}, SKELETON_DELAY_MS);
		return () => clearTimeout(timer);
	});
	// #endregion

	// #region Optimistic per-conversation actions (server state)
	/** The conversation a confirmed Delete deletes for the viewer (kept while its dialog closes). */
	const deleting = useSignal<ConversationSummary | null>(null);
	const deleteOpen = useSignal(false);
	/**
	 * Star or unstar through the saved system (Decision #180), optimistic with rollback. The star is
	 * written by the saved system's own transport, not messaging's, so it drops the cached lists here
	 * (a cached row would otherwise repaint the old star until its entry aged out).
	 */
	const toggleStar = async (id: string) => {
		const c = inboxMerged.value.find((x) => x.id === id);
		if (!c) return;
		const out = await toggleSaved("conversation", id, !c.starred, (v) => {
			inboxStars.value = { ...inboxStars.value, [id]: v };
		});
		invalidateMessagesCache();
		if (out.ok) said.value = out.message;
		else if (out.message) inboxError.value = out.message;
	};
	const move = async (id: string, to: InboxFolder) => {
		const from = inboxMerged.value.find((x) => x.id === id)?.folder;
		if (!from || from === to) return;
		const refused = await moveConversation(id, from, to);
		if (refused) inboxError.value = refused;
	};
	/** Mute or unmute for the viewer on every device (ruling N3 (d)), optimistic with rollback. */
	const toggleMute = async (id: string) => {
		const c = inboxMerged.value.find((x) => x.id === id);
		if (!c) return;
		const out = await setConversationMuted(id, !c.muted);
		if (out.ok) said.value = out.message;
		else inboxError.value = out.message;
	};
	/** Mark read without opening it; a message that arrives afterwards makes it unread again. */
	const markRead = async (c: ConversationSummary) => {
		if (await markConversationSeen(c.id, c.updatedAt)) said.value = "Marked as read.";
		else inboxError.value = "That couldn't be marked as read. Try again.";
	};
	/** Ask, then delete for the viewer only (COMMS MS5); leave the conversation if it was open. */
	const del = (id: string) => {
		const c = inboxMerged.value.find((x) => x.id === id);
		if (!c) return;
		deleting.value = c;
		deleteOpen.value = true;
	};
	async function confirmDelete(c: ConversationSummary): Promise<void> {
		const refused = await deleteConversationForMe(c.id);
		if (refused) {
			inboxError.value = refused;
			return;
		}
		said.value = "Conversation deleted.";
		if (activeId === c.id) globalThis.location.assign("/messages");
	}
	// #endregion

	/** The empty-area menu's places: a folder, and whether only its unread conversations show. */
	function showInbox(folder: InboxFolder, unreadOnly: boolean): void {
		const reread = inboxUnreadOnly.peek() !== unreadOnly;
		batch(() => {
			inboxFolder.value = folder;
			inboxView.value = "inbox";
			inboxUnreadOnly.value = unreadOnly;
		});
		// The folder is a partition of the rows held; unread is part of the server's query.
		if (reread) void apply();
	}

	const emptyCopy = emptyStateFor(inboxFolder.value, inboxView.value, inboxNarrowed.value);

	return (
		<section class="inbox" data-density={inboxDensity.value} aria-label="Conversations">
			{
				/*
				 * Mounted whether or not anything is loading: a live region has to be in the accessibility
				 * tree before its text changes, so one that arrives with its message already set is
				 * routinely never announced. The placeholder itself is decorative and stays silent.
				 */
			}
			<InboxLoadingStatus busy={skeleton.value} label="Loading conversations…" />
			<p class="ui-visually-hidden" role="status" aria-live="polite">{said.value}</p>

			{/* Error — a failed refine must never render as an empty inbox. */}
			{inboxError.value && (
				<div class="inbox__error" role="alert">
					<span class="inbox__error-icon" aria-hidden="true">
						<MessagingIcon name="mail" />
					</span>
					<div class="inbox__error-copy">
						<p class="inbox__error-title">{inboxError.value}</p>
						<p class="inbox__error-note">
							Your conversations are safe — this was a problem loading them.
						</p>
					</div>
					<Button
						label="Try again"
						variant="outlined"
						severity="secondary"
						size="sm"
						onClick={() => void apply(true)}
					/>
				</div>
			)}

			{/* Loading — a visible placeholder, because `aria-busy` alone is invisible to sighted viewers. */}
			{skeleton.value && !inboxError.value && (
				<InboxListSkeleton rows={skeletonRows.value} compact={compact.value} />
			)}

			{/* Empty — every variant teaches the action that resolves it. */}
			{!skeleton.value && !inboxError.value && rows.value.length === 0 && (
				<div class="inbox__empty">
					<span class="inbox__empty-glyph" aria-hidden="true">
						<MessagingIcon name={emptyCopy.icon} />
					</span>
					<h2 class="inbox__empty-title">{emptyCopy.title}</h2>
					<p class="inbox__empty-note">{emptyCopy.note}</p>
					<div class="inbox__empty-actions">
						{inboxNarrowed.value
							? (
								<Button
									label="Clear filters"
									variant="outlined"
									severity="secondary"
									onClick={clearInboxFilters}
								/>
							)
							: (
								<Button
									label="New message"
									icon={<MessagingIcon name="compose" />}
									onClick={() => openNewConversation()}
								/>
							)}
					</div>
				</div>
			)}

			{
				/*
				 * The list. It yields to the placeholder rather than sitting under it; while a read
				 * re-checks the rows it shows, they stay up and the list says so with `aria-busy`.
				 */
			}
			{!skeleton.value && rows.value.length > 0 && (
				<div class="inbox__list" aria-busy={inboxLoading.value ? "true" : undefined}>
					{groups.value.map((group) => (
						<div class="inbox__group" key={group.key}>
							{/* A lone label divides nothing — it only adds a heading above the whole list. */}
							{groups.value.length > 1 && <h2 class="inbox__group-label">{group.label}</h2>}
							{group.items.map((c) => (
								<InboxRow
									key={c.id}
									conversation={c}
									href={conversationHref(c.id)}
									active={activeId === c.id}
									compact={compact.value}
									onToggleStar={toggleStar}
									onMove={(id, to) => void move(id, to)}
									onToggleMute={toggleMute}
									onMarkRead={(row) => void markRead(row)}
									onDelete={del}
									onCopied={(ok) => {
										said.value = ok ? "Link copied" : "Couldn't copy the link";
									}}
								/>
							))}
						</div>
					))}

					{/* Truncation is stated, never silent. */}
					{inboxHasMore.value && (
						<div class="inbox__more">
							<p class="inbox__more-note">
								Showing {rows.value.length} of {inboxTotal.value} conversations.
							</p>
							<Button
								label="Load more"
								variant="text"
								severity="secondary"
								size="sm"
								loading={inboxLoading.value}
								onClick={() => void apply(true)}
							/>
						</div>
					)}
				</div>
			)}

			<CanvasContextMenu
				surface="canvas"
				aria-label="Inbox actions"
				model={() =>
					inboxAreaMenu({
						compose: () => openNewConversation(),
						folder: inboxFolder.value,
						unreadOnly: inboxUnreadOnly.value,
						onFolder: showInbox,
						lane: laneToggleRows(),
					})}
			/>

			<DeleteConversationDialog
				open={deleteOpen}
				conversation={deleting.value}
				onAccept={(c) => void confirmDelete(c)}
			/>
		</section>
	);
}

// #region Empty-state copy
type EmptyIcon = "inbox" | "star" | "archive" | "search";

/** The empty state branches on *why* it is empty, so its action always resolves the actual cause. */
function emptyStateFor(
	folder: InboxFolder,
	view: string,
	narrowed: boolean,
): { icon: EmptyIcon; title: string; note: string } {
	if (narrowed) {
		return {
			icon: "search",
			title: "No conversations match",
			note: "Nothing here fits the current search and filters. Clear them to see your whole inbox.",
		};
	}
	if (view === "starred") {
		return {
			icon: "star",
			title: "No starred conversations",
			note: "Star a conversation from its row menu to keep it within reach here.",
		};
	}
	if (folder === "requests") {
		return {
			icon: "inbox",
			title: "No message requests",
			note:
				"Messages from people you haven't worked with yet wait here until you reply or move them to Primary.",
		};
	}
	if (folder === "archived") {
		return {
			icon: "archive",
			title: "Nothing archived",
			note: "Conversations you archive move here and stay out of your inbox until you need them.",
		};
	}
	return {
		icon: "inbox",
		title: "No conversations yet",
		note:
			"Start one to reach a client, freelancer, team, or business. Replies land here as they arrive.",
	};
}
// #endregion
