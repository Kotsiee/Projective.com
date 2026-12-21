import { computed, signal } from "@preact/signals";
import type { SharedFile } from "@projective/types/files";
import type { MenuItem } from "@ui/types/mod.ts";
import type {
	AssetCrumb,
	AssetFolder,
	AssetItem,
	AssetPageLike,
	AssetSource,
	AssetTreeNode,
	AssetVisibility,
	FileCategory,
	FileScope,
	FileSortDir,
	FileSortKey,
	PickerRequest,
	StorageQuota,
	UploadTask,
} from "../types/file-types.ts";
import type { ExplorerCell } from "./files-keyboard.ts";
import type { PressPoint } from "./press-point.ts";

/**
 * files-state — the cross-island signal bridge for the `/files` asset hub, where the surface is
 * composed from four independently-hydrated regions that must agree on one query:
 *
 *  - the **lane** (the folder / drive tree + the scope switch),
 *  - the **header band** (identity, breadcrumbs, search, the sort + type/sharing/source refinements),
 *  - the **body** (the asset grid ⁄ table — the only region that owns data and fetches),
 *  - the **footer rig** (zoom, the upload report, the selection action bar) — the library's actions
 *    close the body's crumb bar (`FilesActions`, Decision #775).
 *
 * Each is a separate hydration root resolved by its own SSR slot, so they cannot share props. They
 * share this module instead — the pattern the board footer↔body (`board-state.ts`) and the inbox's
 * four regions (`inbox-state.ts`) already use. **The body is the single fetch owner**: every other
 * region writes intent here and the body reacts, so there is exactly one request path and no region
 * can desynchronise from the data it is describing.
 *
 * **These signals are module-level and therefore per-PROCESS on the server.** Nothing in the SSR path
 * may write to them — a server-side write would leak one request's library into the next person's
 * first paint. SSR resolves through `files-ssr.ts` and passes its result as PROPS; the body seeds
 * these signals on mount, in the browser, where the module instance belongs to one tab.
 */

// #region Location (written by the lane + the router, read by everyone)
/** The path-segment chain addressing the folder in view; `[]` is the scope root. */
export const currentPath = signal<string[]>([]);

/** The space being read. */
export const currentScope = signal<FileScope>("hub");

/** The scope's subject — an owner id (`hub`), a project id, a conversation id, a connection id, a slug. */
export const subjectId = signal<string | null>(null);

/** The channel being read, when the scope is `channel`. */
export const channelId = signal<string | null>(null);

/** The folder id the server resolved {@link currentPath} to; `null` at the scope root. */
export const folderId = signal<string | null>(null);

/**
 * Whether this whole LOCATION is read-only for the viewer.
 *
 * A location-level fact, distinct from the per-asset `canManage`: a mounted project channel and a
 * connected drive are read-only in the hub as PLACES, so the surface withholds the upload target and
 * the new-folder control rather than offering them and refusing every attempt.
 */
export const readOnly = signal(false);

/** The acting viewer's id, as the server reported it — never read from a cookie client-side. */
export const viewerId = signal("");
// #endregion

// #region Data (written by the body, read by the lane + the header)
/** The assets in view, already sorted + filtered by the server. */
export const items = signal<AssetItem[]>([]);

/** The folders beside them, in the same folder. */
export const folders = signal<AssetFolder[]>([]);

/** The navigation tree for the scope — the lane renders it, the header derives breadcrumbs from it. */
export const tree = signal<AssetTreeNode[]>([]);

/** The server-built breadcrumb trail to {@link currentPath}. */
export const crumbs = signal<AssetCrumb[]>([]);

/** The owning principal's storage allowance, or `null` for a scope that consumes none. */
export const quota = signal<StorageQuota | null>(null);

/**
 * Whether the body has seeded {@link items} yet.
 *
 * Explicit, because the obvious shorthand is WRONG: `items.value.length === 0` conflates "not loaded"
 * with "loaded, and the answer is none". A search matching nothing is the second, and every region
 * that guessed from emptiness fell back to its SSR value — the header printed the full count above an
 * empty grid and the body re-seeded its SSR rows over a zero-result query. That bug has shipped twice
 * in this repository (Decision #63); it is not hypothetical, and this flag is the fix.
 */
export const seeded = signal(false);

/** A read or refine is in flight. */
export const loading = signal(false);

/**
 * How the body paints the read in flight (`files-cache.ts` decides which, from what it holds):
 *
 * - `"dim"` — the rows on screen are this place's; they stay, receded and `aria-busy`;
 * - `"quiet"` — the rows on screen are a cached answer being re-read; nothing changes until it lands;
 * - `"placeholders"` — nothing is held for the place: its rows are placeholders. It OUTLIVES a failed
 *   read, because a place that could not be read has nothing to show but the failure.
 */
export type ReadPaint = "dim" | "quiet" | "placeholders";

/** The paint of the read in flight (or of a location read that failed); `null` when none is. */
export const readPaint = signal<ReadPaint | null>(null);

/** The last transport failure, or `null`. Rendered by the body; never swallowed. */
export const error = signal<string | null>(null);

/** More pages exist beyond what is loaded. */
export const hasMore = signal(false);

/** The cursor for the next page; `null` when there is none. */
export const nextCursor = signal<string | null>(null);

/** Total matched across all pages — the "N files" caption, which may exceed what is loaded. */
export const total = signal(0);
// #endregion

// #region Query intent (written by the header + the lane, read by the body)
/** Free-text filename match. */
export const query = signal("");

/** The order the library opens in, and what clearing a column sort returns to. */
export const DEFAULT_SORT: { readonly key: FileSortKey; readonly dir: FileSortDir } = {
	key: "date",
	dir: "desc",
};

/** The property the grid ⁄ table is ordered on. */
export const sortKey = signal<FileSortKey>(DEFAULT_SORT.key);

/** Sort direction. */
export const sortDir = signal<FileSortDir>(DEFAULT_SORT.dir);

/** Restrict to these file categories; empty = every category. */
export const categoryFilter = signal<FileCategory[]>([]);

/** Restrict to these storage sources; empty = every source. */
export const sourceFilter = signal<AssetSource[]>([]);

/** Restrict to these privacy scopes; empty = every scope. */
export const visibilityFilter = signal<AssetVisibility[]>([]);

/** How many facet filters are engaged — the header's filter dot and its accessible name. */
export const facetCount = computed(() =>
	categoryFilter.value.length + sourceFilter.value.length + visibilityFilter.value.length
);

/** Whether anything is currently narrowing the set — drives the empty state's copy and its reset. */
export const narrowed = computed(() => query.value.trim().length > 0 || facetCount.value > 0);
// #endregion

// #region Selection
/**
 * Selected asset AND folder ids, in CLICK order: one list, because a range and Select all run across
 * both kinds. A consumer that needs one kind reads it through {@link items} or {@link folders}.
 *
 * Order is preserved rather than normalised to display order because a bulk action reports on what
 * was chosen ("Move 3 files"), and a person who picked the last row first expects it named first.
 * {@link rangeSelect} is the one exception — a shift-range is inherently a display-order run.
 */
export const selection = signal<string[]>([]);

/** The anchor a shift-range extends from; `null` when there is no anchor yet. */
export const anchorId = signal<string | null>(null);

/** The asset the Inspect panel is describing; `null` closes the panel. */
export const inspectId = signal<string | null>(null);

/** The asset the preview modal is open on; `null` closes it. */
export const previewId = signal<string | null>(null);

/** The listed asset {@link inspectId} names, or `null`. */
export const inspected = computed(() =>
	inspectId.value ? items.value.find((a) => a.id === inspectId.value) ?? null : null
);

/** Whether anything is selected — the footer rig's action-bar gate. */
export const hasSelection = computed(() => selection.value.length > 0);

/** Select exactly one asset and make it the range anchor. */
export function selectOnly(id: string): void {
	selection.value = [id];
	anchorId.value = id;
}

/**
 * Add or remove one asset from the selection (a ctrl/cmd click).
 *
 * Removing the current anchor re-anchors on whatever remains selected rather than clearing it, so a
 * following shift-click still has somewhere to extend from — an anchor that silently became `null`
 * turned the next range into a single-row selection.
 */
export function toggleSelect(id: string): void {
	const current = selection.value;
	if (current.includes(id)) {
		const next = current.filter((x) => x !== id);
		selection.value = next;
		if (anchorId.value === id) anchorId.value = next.length > 0 ? next[next.length - 1] : null;
		return;
	}
	selection.value = [...current, id];
	anchorId.value = id;
}

/**
 * Select the inclusive run between the anchor and `id`, in the order the rows are displayed.
 *
 * `orderedIds` is passed IN rather than derived from {@link items} because the visible order is the
 * body's business — a grid may group folders first, a table may be sorted on a column the server did
 * not sort by, and a range computed against the wrong order selects rows the person can see they did
 * not drag over.
 *
 * With no anchor, or with an anchor that is no longer on screen, this degrades to {@link selectOnly}:
 * extending from a row that is not there would select an arbitrary run.
 */
export function rangeSelect(id: string, orderedIds: readonly string[]): void {
	const anchor = anchorId.value;
	const from = anchor === null ? -1 : orderedIds.indexOf(anchor);
	const to = orderedIds.indexOf(id);
	if (from < 0 || to < 0) {
		selectOnly(id);
		return;
	}
	const [lo, hi] = from <= to ? [from, to] : [to, from];
	selection.value = orderedIds.slice(lo, hi + 1);
	// The anchor deliberately survives, so a second shift-click re-extends from the same origin
	// instead of walking it along behind the pointer.
}

/** Clear the selection and its anchor. The Inspect panel is left alone — it is a separate question. */
export function clearSelection(): void {
	selection.value = [];
	anchorId.value = null;
}

/** Select every id listed. An anchor still listed survives, so a later range starts where it did. */
export function selectAll(ids: readonly string[]): void {
	selection.value = [...ids];
	if (anchorId.value === null || !ids.includes(anchorId.value)) anchorId.value = ids[0] ?? null;
}

/**
 * Inspect follows a selection: one asset is described, and a pane describing something no longer
 * selected closes. A lone folder has no pane, so it closes too.
 */
export function inspectSelection(): void {
	const ids = selection.value;
	const lone = ids.length === 1 ? items.value.find((a) => a.id === ids[0])?.id : undefined;
	const held = inspectId.value;
	inspectId.value = lone ?? (ids.length > 1 && held && ids.includes(held) ? held : null);
}
// #endregion

// #region Action layer (the crumb bar's `FilesActions` mounts it; any region opens it)
/** A write over listed rows is in flight, from whichever region raised it. */
export const busy = signal(false);

/** The New folder popover. */
export const newFolderOpen = signal(false);

/** Where a New folder lands when a menu named a place; `undefined` is the folder in view. */
export const newFolderParent = signal<string | null | undefined>(undefined);

/** Where a menu-opened New folder appears (the press that chose the row); `null` is the rig button. */
export const newFolderAt = signal<PressPoint | null>(null);

/** The Attach link popover. */
export const attachLinkOpen = signal(false);

/** Where a menu-opened Attach link appears; `null` is the rig button. */
export const attachLinkAt = signal<PressPoint | null>(null);

/** Rows waiting on the delete confirmation. */
export interface PendingRemoval {
	assetIds: string[];
	folderIds: string[];
	/** What the confirmation calls them. */
	name: string;
	/**
	 * Set when the row is a connected drive's file leaving the library (Decision #568 (c)): the
	 * provider's name, so the confirmation says the file stays there and only the reference goes.
	 */
	unmountFrom?: string;
}

/** The delete awaiting confirmation; `null` when none is. */
export const pendingRemoval = signal<PendingRemoval | null>(null);

/** Whether the delete confirmation is up. Apart from its rows, which must outlive the closing dialog. */
export const removalOpen = signal(false);

/** Rows waiting to be told which folder they move to. */
export interface PendingMove {
	assetIds: string[];
	folderIds: string[];
	/** What the chooser calls them. */
	name: string;
	/** The folder they are in, which is no place to move them; `null` is the library's root. */
	from: string | null;
}

/** The move awaiting a folder; kept while the closing dialog still names it. */
export const pendingMove = signal<PendingMove | null>(null);

/** Whether the Move to chooser is up. */
export const moveOpen = signal(false);

/** Ask, through the body's chooser, which folder these rows move to. */
export function askMove(move: PendingMove): void {
	pendingMove.value = move;
	moveOpen.value = true;
}

/**
 * A tier change waiting for the owner's confirm because it would stop share links (Decision #570): the
 * server answered 409 `links_would_stop` with how many. `null` when none is.
 */
export interface PendingTierDrop {
	asset: AssetItem;
	visibility: AssetVisibility;
	links: number;
}

/** The tier drop awaiting confirmation; `null` when none is. */
export const pendingTierDrop = signal<PendingTierDrop | null>(null);

/** Whether the tier-drop confirmation is up. */
export const tierDropOpen = signal(false);

/** The drive awaiting a disconnect confirmation; `null` when none is. */
export const pendingDisconnect = signal<{ connectionId: string; name: string } | null>(null);

/** Whether the disconnect confirmation is up. */
export const disconnectOpen = signal(false);

/**
 * What a copy or a cut holds. Internal to the hub: its rows are this library's, which the system
 * clipboard has no words for, so it outlives a move between folders and not the page.
 */
export interface FilesClipboard {
	mode: "copy" | "cut";
	assetIds: string[];
	folderIds: string[];
	/** The folder they were taken from: a cut pasted back there changes nothing. */
	from: string | null;
}

/** The clipboard; `null` when nothing is held. */
export const clipboard = signal<FilesClipboard | null>(null);

/** Whether a row is held by a cut: the canvas dims it. */
export function isCut(id: string): boolean {
	const held = clipboard.value;
	return held?.mode === "cut" && (held.assetIds.includes(id) || held.folderIds.includes(id));
}

/** The item an inline rename is open on; `null` when none is. */
export const renaming = signal<ExplorerCell | null>(null);

/** Bumped by a write that changes the folder structure, so the lane re-reads its tree. */
export const treeRevision = signal(0);

/** The folder a colour menu is about. */
export interface FolderColorTarget {
	folderId: string;
	name: string;
	color: string | null;
}

/** The custom colour popover. */
export const folderColorOpen = signal(false);

/** The folder the custom colour popover is for. */
export const folderColorTarget = signal<FolderColorTarget | null>(null);

/** Where the custom colour popover appears (the press on a menu's `+`); `null` is the rig's end. */
export const folderColorAt = signal<PressPoint | null>(null);

/** A colour being tried on a folder: every mark of that folder draws it until the wheel closes. */
export interface FolderColorPreview {
	folderId: string;
	color: string | null;
}

/** The colour the wheel is trying on a folder, live; `null` while no wheel is open on one. */
export const folderColorPreview = signal<FolderColorPreview | null>(null);

/** Open the wheel for a folder, where the reader pressed when a menu opened it. */
export function askFolderColor(target: FolderColorTarget, at: PressPoint | null = null): void {
	folderColorTarget.value = target;
	folderColorAt.value = at;
	folderColorOpen.value = true;
}

/** Open New folder, inside `parentId` when a menu named a place, where the reader pressed. */
export function askNewFolder(parentId?: string | null, at: PressPoint | null = null): void {
	newFolderParent.value = parentId;
	newFolderAt.value = at;
	newFolderOpen.value = true;
}

/** Open Attach link where the reader pressed, when a menu opened it. */
export function askAttachLink(at: PressPoint | null = null): void {
	attachLinkAt.value = at;
	attachLinkOpen.value = true;
}
// #endregion

// #region Upload queue
/** The in-flight and finished uploads, oldest first. Browser-only; never seeded by SSR. */
export const uploadQueue = signal<UploadTask[]>([]);

/** Uploads still doing work — the footer's progress affordance and the beforeunload guard. */
export const uploadsActive = computed(() =>
	uploadQueue.value.filter((t) =>
		t.phase !== "done" && t.phase !== "error" && t.phase !== "cancelled" && t.phase !== "blocked"
	)
);

/** Append tasks to the queue (a drop of N files enqueues N tasks in one write). */
export function enqueueUploads(tasks: readonly UploadTask[]): void {
	if (tasks.length === 0) return;
	uploadQueue.value = [...uploadQueue.value, ...tasks];
}

/**
 * Patch one queued task by id.
 *
 * A patch rather than a replace because the phases advance from different places — the hasher writes
 * `progress`, the dedup check writes `verdict`, the person writes `resolution` — and a replace would
 * make each of those callers responsible for carrying the other two's fields forward.
 */
export function patchUpload(id: string, patch: Partial<UploadTask>): void {
	uploadQueue.value = uploadQueue.value.map((t) => (t.id === id ? { ...t, ...patch } : t));
}

/** Drop one task from the queue entirely (an explicit dismiss). */
export function dequeueUpload(id: string): void {
	uploadQueue.value = uploadQueue.value.filter((t) => t.id !== id);
}

/** Drop every settled task, keeping anything still working. */
export function clearFinishedUploads(): void {
	uploadQueue.value = uploadQueue.value.filter((t) =>
		t.phase !== "done" && t.phase !== "cancelled"
	);
}
// #endregion

// #region Asset picker
/** Whether the Asset Picker is open. */
export const pickerOpen = signal(false);

/** What the open picker was opened for; `null` when it is closed. */
export const pickerRequest = signal<PickerRequest | null>(null);

/** The assets the picker currently has chosen — published so the requester can read the answer. */
export const pickerSelection = signal<AssetItem[]>([]);

/** Open the picker for a request, starting from an empty selection. */
export function openPicker(request: PickerRequest): void {
	pickerRequest.value = request;
	pickerSelection.value = [];
	pickerOpen.value = true;
}

/**
 * Close the picker.
 *
 * The request and the selection are deliberately NOT cleared here: the requester reads them after the
 * close, and clearing on close would race the handler that is about to consume the answer. The next
 * {@link openPicker} resets both, which is the moment at which stale values actually stop being
 * anyone's business.
 */
export function closePicker(): void {
	pickerOpen.value = false;
}
// #endregion

// #region Read lifecycle (the body's write path)
/**
 * Mark a read as started, painted as `paint` says: previous error cleared.
 *
 * A read painted with placeholders takes the rows of the place being left off the screen AND out of
 * the signals: the keyboard's Select all, the footer's bulk actions and the inspector all read them,
 * and a delete over rows nobody can see is exactly how the wrong file goes.
 */
export function beginLoad(paint: ReadPaint = "dim"): void {
	loading.value = true;
	error.value = null;
	readPaint.value = paint;
	if (paint !== "placeholders") return;
	items.value = [];
	folders.value = [];
	hasMore.value = false;
	nextCursor.value = null;
	pruneSelection();
}

/**
 * Adopt a server page as the CURRENT contents.
 *
 * Every optional field is applied only when the page carries it, so a partial payload never blanks a
 * region the server simply did not re-send. The selection is pruned to ids that survived, because a
 * bulk action over ids that are no longer listed is a request to mutate things the person can no
 * longer see.
 */
export function applyPage(page: AssetPageLike): void {
	items.value = page.items;
	if (page.folders) folders.value = page.folders;
	if (page.tree) tree.value = page.tree;
	if (page.crumbs) crumbs.value = page.crumbs;
	if (page.quota !== undefined) quota.value = page.quota;
	if (page.hasMore !== undefined) hasMore.value = page.hasMore;
	if (page.nextCursor !== undefined) nextCursor.value = page.nextCursor;
	if (page.total !== undefined) total.value = page.total;
	if (page.scope) currentScope.value = page.scope;
	if (page.subjectId !== undefined) subjectId.value = page.subjectId;
	if (page.folderId !== undefined) folderId.value = page.folderId;
	if (page.readOnly !== undefined) readOnly.value = page.readOnly;
	if (page.viewerId) viewerId.value = page.viewerId;
	// `currentPath` is deliberately NOT written from the page: the path is the ROUTER's state (the
	// lane and the address bar own it), and echoing the server's resolution back over it would undo a
	// navigation the person started while the previous read was still in flight.
	pruneSelection();
	seeded.value = true;
	loading.value = false;
	readPaint.value = null;
	error.value = null;
}

/**
 * Append the next page to what is already loaded (infinite scroll).
 *
 * Separate from {@link applyPage} rather than a flag on it: the two differ in what they do to the
 * tree, the breadcrumbs and the scroll position, and a boolean argument at the call site is exactly
 * the kind of thing that gets passed wrong once and silently truncates a library.
 *
 * Ids already present are skipped, so a cursor replayed after a retry cannot duplicate rows.
 */
export function appendPage(page: AssetPageLike): void {
	const known = new Set(items.value.map((i) => i.id));
	items.value = [...items.value, ...page.items.filter((i) => !known.has(i.id))];
	if (page.hasMore !== undefined) hasMore.value = page.hasMore;
	if (page.nextCursor !== undefined) nextCursor.value = page.nextCursor;
	if (page.total !== undefined) total.value = page.total;
	// A connected drive pages its folders with its files; a library page repeats the same ones.
	if (page.folders?.length) {
		const held = new Set(folders.value.map((f) => f.id));
		folders.value = [...folders.value, ...page.folders.filter((f) => !held.has(f.id))];
	}
	seeded.value = true;
	loading.value = false;
	error.value = null;
}

/**
 * Record a failed read.
 *
 * {@link seeded} is deliberately left untouched: a failure is not a successful load of nothing, and
 * flipping the flag here would let an error state render as an empty library. Consumers branch on
 * `error` first, then `seeded`, then emptiness. A placeholder paint survives too (see
 * {@link readPaint}): the place was never painted, so the failure replaces the placeholders rather
 * than an empty library standing in for it.
 */
export function applyError(message: string): void {
	error.value = message;
	loading.value = false;
	if (readPaint.value !== "placeholders") readPaint.value = null;
}

/** Drop selected ids that are no longer listed, and re-point the anchor if it went with them. */
function pruneSelection(): void {
	if (selection.value.length === 0 && anchorId.value === null) return;
	const live = new Set([...items.value, ...folders.value].map((row) => row.id));
	const next = selection.value.filter((id) => live.has(id));
	if (next.length !== selection.value.length) selection.value = next;
	if (anchorId.value !== null && !live.has(anchorId.value)) {
		anchorId.value = next.length > 0 ? next[next.length - 1] : null;
	}
	if (inspectId.value !== null && !live.has(inspectId.value)) inspectId.value = null;
}
// #endregion

// #region Reset
/**
 * Return every signal to its initial value.
 *
 * The body calls this on unmount so a later navigation into a different scope starts clean — without
 * it, a module-level signal outlives the island that filled it and the next library paints with the
 * previous one's tree for a frame.
 */
export function resetFilesState(): void {
	currentPath.value = [];
	currentScope.value = "hub";
	subjectId.value = null;
	channelId.value = null;
	folderId.value = null;
	readOnly.value = false;
	viewerId.value = "";
	items.value = [];
	folders.value = [];
	tree.value = [];
	crumbs.value = [];
	quota.value = null;
	seeded.value = false;
	loading.value = false;
	readPaint.value = null;
	error.value = null;
	hasMore.value = false;
	nextCursor.value = null;
	total.value = 0;
	query.value = "";
	sortKey.value = "date";
	sortDir.value = "desc";
	categoryFilter.value = [];
	sourceFilter.value = [];
	visibilityFilter.value = [];
	selection.value = [];
	anchorId.value = null;
	inspectId.value = null;
	clipboard.value = null;
	renaming.value = null;
	busy.value = false;
	newFolderOpen.value = false;
	newFolderParent.value = undefined;
	newFolderAt.value = null;
	attachLinkOpen.value = false;
	attachLinkAt.value = null;
	pendingRemoval.value = null;
	removalOpen.value = false;
	pendingMove.value = null;
	moveOpen.value = false;
	pendingDisconnect.value = null;
	disconnectOpen.value = false;
	folderColorOpen.value = false;
	folderColorTarget.value = null;
	folderColorAt.value = null;
	folderColorPreview.value = null;
	uploadQueue.value = [];
	pickerOpen.value = false;
	pickerRequest.value = null;
	pickerSelection.value = [];
}
// #endregion

// #region Commit seam (any region asks the body to refetch)
/** The body registers its fetch here on mount; every other region calls {@link commitFiles}. */
export const filesCommit = signal<(() => void) | null>(null);

/** Ask the body to re-run its query. A no-op before the body hydrates (the SSR paint is correct). */
export function commitFiles(): void {
	filesCommit.value?.();
}

/** The body's in-place navigation, registered on mount; {@link goTo} is how any region moves. */
export const filesNavigate = signal<
	{
		toPath: (path: string[]) => void;
		toHref: (href: string) => void;
		/** The address a location routes to, the way the body routes it (path or `?path=`). */
		hrefOf?: (path: readonly string[]) => string;
	} | null
>(null);

/** The address of a location, for Copy folder link; `null` before the body hydrates. */
export function hrefOfPath(path: readonly string[]): string | null {
	return filesNavigate.value?.hrefOf?.(path) ?? null;
}

/** Move to a location, in place. A no-op before the body hydrates. */
export function goTo(path: string[]): void {
	filesNavigate.value?.toPath(path);
}

/** Move to the location an address names, in place (a crumb's href). */
export function goToHref(href: string): void {
	filesNavigate.value?.toHref(href);
}

/**
 * The library's empty-area menu, registered by the body on mount: it reads the body's own upload, sort
 * and view state, and the lane's empty space opens the same one.
 */
export const filesAreaRows = signal<(() => MenuItem[]) | null>(null);

/**
 * What Shared with me lists, published by that view on mount for the lane beside it; `null` until then.
 * `failed` is a read that did not land, which is not the same as nothing shared.
 */
export const sharedListing = signal<{ files: readonly SharedFile[]; failed: boolean } | null>(null);

/** The header's way to its search field, registered on mount; a host with no band has none. */
export const filesSearchFocus = signal<(() => void) | null>(null);

/** The body's way back to its canvas, registered on mount: where Esc in the search field goes. */
export const filesCanvasFocus = signal<(() => void) | null>(null);

/** Reset every narrowing control back to the whole folder, then refetch. */
export function clearFilesFilters(): void {
	query.value = "";
	categoryFilter.value = [];
	sourceFilter.value = [];
	visibilityFilter.value = [];
	commitFiles();
}
// #endregion
