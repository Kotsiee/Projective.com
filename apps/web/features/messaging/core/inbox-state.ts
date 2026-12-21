import { computed, signal } from "@preact/signals";
import type {
	ConversationFilter,
	ConversationRelation,
	ConversationSummary,
	ConversationView,
	InboxFolder,
	MessagingRole,
} from "../types/messaging-types.ts";
import { folderOverrides, withFolder } from "./folder-moves.ts";
import { deletedConversations, muteOverrides, withMute } from "./conversation-overlays.ts";
import { readMarks, withRead } from "./read-marks.ts";
import {
	type ConversationSort,
	type ConversationSortDir,
	DEFAULT_CONVERSATION_SORT,
	defaultConversationSortDir,
	sortConversations,
} from "./conversation-filters.ts";

/**
 * inbox-state — the cross-island signal bridge for the `/messages` ROOT, where the inbox is composed
 * from four independently-hydrated regions that must agree on one query:
 *
 *  - the **lane** (scope: view partition + relation facet, with live counts),
 *  - the **header band** (identity + search + the id-based refinements + sort),
 *  - the **body** (the conversation list — the only region that owns data and fetches),
 *  - the **footer band** (New message · Settings · density).
 *
 * Each is a separate hydration root resolved by its own SSR slot, so they cannot share props. They
 * share this module instead — the same pattern the board footer↔body and explore filter-lane bridges
 * use. **The body is the single fetch owner**: every other region writes intent here and the body
 * reacts, so there is exactly one request path and no region can desynchronise from the data.
 *
 * The merged set the body rows and the lane counts both read lives here, because both must reflect a
 * toggle instantly. Every toggle is server state, drawn through an optimistic overlay the server
 * confirms or rolls back: the star (here), the mute and delete-for-me (`conversation-overlays`, COMMS
 * MS5) and the folder (`folder-moves`). None is persisted in the browser.
 */

// #region Query intent (written by lane + header, read by body)
/** The acting inbox view (freelancer / client / business) — drives the relation facet set. */
export const inboxRole = signal<MessagingRole>("freelancer");

/** The inbox folder on screen — Primary · Requests · Archived. */
export const inboxFolder = signal<InboxFolder>("primary");

/** Within the folder: everything, or only the starred conversations. */
export const inboxView = signal<ConversationView>("inbox");

/** Unread-only narrowing, applied on top of the partition. */
export const inboxUnreadOnly = signal(false);

/** The single relation facet selected in the lane, or null for "every relation". */
export const inboxRelation = signal<ConversationRelation | null>(null);

/** The id-based refinements (service · product · entity) from the header-band filter popover. */
export const inboxFilter = signal<ConversationFilter>({});

/** The free-text query from the header band. */
export const inboxQuery = signal("");

/** The sort key from the header-band filter popover (client-side, like the folder partition). */
export const inboxSort = signal<ConversationSort>(DEFAULT_CONVERSATION_SORT);

/** The sort direction paired with {@link inboxSort}. */
export const inboxSortDir = signal<ConversationSortDir>(
	defaultConversationSortDir(DEFAULT_CONVERSATION_SORT),
);

/** Row density — the footer band's control. `comfortable` shows a two-line preview. */
export const inboxDensity = signal<InboxDensity>("comfortable");

/** Row density options. */
export type InboxDensity = "comfortable" | "compact";
// #endregion

// #region Data + status (written by the body, read by lane + header)
/** The full server set for the current role — the source for counts and facet options. */
export const inboxAll = signal<ConversationSummary[]>([]);

/**
 * Whether the body has seeded `inboxAll` yet.
 *
 * Explicit, because the obvious shorthand is wrong: `inboxAll.value.length === 0` conflates "not
 * loaded" with "loaded, and the answer is none". A search matching nothing is the second, and every
 * region that guessed from emptiness fell back to its SSR value — the header printed the full inbox
 * count above an empty list, and the body re-seeded the SSR rows over a zero-result query.
 */
export const inboxSeeded = signal(false);

/** A refine/refetch is in flight — including a quiet re-read behind rows already on screen. */
export const inboxLoading = signal(false);

/**
 * The body's placeholder is up: nothing for the current query is on screen (no server rows, no cache
 * entry) and its read has outlasted the delay. The ONE state that is a "loading" state to a viewer —
 * a re-read behind painted rows is not — so the header band says "Loading…" exactly while it holds.
 */
export const inboxPlaceholder = signal(false);

/** The last transport failure, or null. Rendered by the body; never swallowed. */
export const inboxError = signal<string | null>(null);

/** More pages exist beyond what is loaded. */
export const inboxHasMore = signal(false);

/** Total conversations the server reports for the current query (may exceed what is loaded). */
export const inboxTotal = signal(0);
// #endregion

// #region Optimistic overlays over the server rows (never persisted)
/**
 * Optimistic stars over the server rows, until the next read carries them. The star is server state
 * (Decision #180), as the mute and the deletion are (`conversation-overlays`, COMMS MS5).
 */
export const inboxStars = signal<Record<string, boolean>>({});

/** Apply the optimistic star to a server row. */
export function withStar(
	c: ConversationSummary,
	stars: Record<string, boolean>,
): ConversationSummary {
	const starred = stars[c.id];
	return starred === undefined || starred === c.starred ? c : { ...c, starred };
}

/**
 * The overlaid set — this tab's stars, mutes, folder moves and read marks applied, its deletions dropped —
 * the basis for every count and every partition.
 */
export const inboxMerged = computed<ConversationSummary[]>(() => {
	const stars = inboxStars.value;
	const mutes = muteOverrides.value;
	const gone = deletedConversations.value;
	const moved = folderOverrides.value;
	const read = readMarks.value;
	return inboxAll.value.filter((c) => !gone.has(c.id)).map((c) =>
		withRead(withFolder(withMute(withStar(c, stars), mutes), moved), read)
	);
});
// #endregion

// #region Pure partition / narrowing (shared by the body and the counts)
/** Slice the merged set to one folder, and to its starred conversations when that view is on. */
export function partitionOf(
	list: readonly ConversationSummary[],
	folder: InboxFolder,
	view: ConversationView,
): ConversationSummary[] {
	return list.filter((c) => c.folder === folder && (view !== "starred" || c.starred));
}

/** Apply the lane's relation facet and the header's unread narrowing to a partition. */
export function narrow(
	list: readonly ConversationSummary[],
	relation: ConversationRelation | null,
	unreadOnly: boolean,
): ConversationSummary[] {
	return list.filter((c) => (!relation || c.relation === relation) && (!unreadOnly || c.unread));
}

/**
 * The rows the body is showing, derived from the shared signals.
 *
 * Both the body (to render) and the header band (to count) call THIS — they do not exchange the
 * result through a signal. An earlier version had the body publish its rows for the header to read,
 * and the header reported the previous interaction's count: two regions describing the same set
 * cannot be kept in step by copying it between them, only by deriving it from the same inputs.
 */
export function visibleConversations(): ConversationSummary[] {
	return sortConversations(
		narrow(
			partitionOf(inboxMerged.value, inboxFolder.value, inboxView.value),
			inboxRelation.value,
			inboxUnreadOnly.value,
		),
		inboxSort.value,
		inboxSortDir.value,
	);
}
// #endregion

// #region Commit seam (any region asks the body to refetch)
/** The body registers its fetch here on mount; every other region calls {@link commitInbox}. */
export const inboxCommit = signal<(() => void) | null>(null);

/** Ask the body to re-run its query. A no-op before the body hydrates (SSR paint is already correct). */
export function commitInbox(): void {
	inboxCommit.value?.();
}

/** Reset every narrowing control back to the whole inbox. */
export function clearInboxFilters(): void {
	inboxQuery.value = "";
	inboxRelation.value = null;
	inboxUnreadOnly.value = false;
	inboxFilter.value = {};
	commitInbox();
}

/** Whether anything is currently narrowing the set — drives the empty state's copy and its reset. */
export const inboxNarrowed = computed(() =>
	inboxQuery.value.trim().length > 0 || inboxRelation.value !== null ||
	inboxUnreadOnly.value ||
	(inboxFilter.value.serviceIds?.length ?? 0) + (inboxFilter.value.productIds?.length ?? 0) +
				(inboxFilter.value.entityIds?.length ?? 0) > 0
);
// #endregion
