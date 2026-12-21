import type { JSX } from "preact";
import { useComputed, useSignal, useSignalEffect } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import "../styles/files-chrome.css";
import "../styles/files-hub.css";
import {
	CanvasContextMenu,
	type MenuItem,
	MiddleLane,
	TreeNav,
	type TreeNavNode,
	useLaneState,
} from "@projective/ui/navigation";
import { useToast } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import { LaneSearchField } from "@features/shortcuts/components/LaneSearchField.tsx";
import { openSettings } from "@features/settings/core/settings-bridge.ts";
import { laneCollapse } from "@web/features/shell/core/lane-collapse.tsx";
import { laneToggleRows } from "@web/utils/canvas-menu-rows.ts";
import { purchasesHref } from "@projective/types/catalogue";
import { statusMark } from "../components/AssetTree.tsx";
import { FilesActions } from "../components/FilesActions.tsx";
import {
	filesTabs,
	LocationRow,
	NoMatches,
	rowDrop,
	rowIcon,
	SharedEmpty,
	SharedRow,
} from "../components/FilesLaneParts.tsx";
import { folderColorRow } from "../components/FolderColorGrid.tsx";
import { QuotaMeter } from "../components/QuotaMeter.tsx";
import { RenameField } from "../components/RenameField.tsx";
import { FilesService } from "../core/FilesService.ts";
import { locationHref, pathKey } from "../core/asset-model.ts";
import { type TreeRowActions, treeRowMenu } from "../core/file-menu.ts";
import { duplicateRows, renameFolder } from "../core/files-actions.ts";
import {
	allRowKeys,
	DRIVES_KEY,
	filterRows,
	flatRows,
	type LaneNode,
	laneTree,
	lazyPrefixes,
	LIBRARY_KEY,
	type LoadedChildren,
	openChain,
	parentFolderId,
	PROJECTS_KEY,
	PURCHASES_KEY,
	selectedRow,
	treePath,
} from "../core/files-tree.ts";
import {
	askMove,
	askNewFolder,
	currentPath,
	currentScope,
	disconnectOpen,
	enqueueUploads,
	filesAreaRows,
	filesNavigate,
	folderId,
	goTo,
	hrefOfPath,
	newFolderOpen,
	pendingDisconnect,
	pendingRemoval,
	quota,
	readOnly,
	removalOpen,
	seeded,
	sharedListing,
	subjectId as subjectIdSignal,
	tree,
	treeRevision,
} from "../core/files-state.ts";
import { recentPress } from "../core/press-point.ts";
import { openUploadDrawer } from "../core/upload-drawer-state.ts";
import { uploadTasksOf } from "../core/upload-tasks.ts";
import type { AssetOwnerType, FileScope } from "../types/file-types.ts";

/**
 * FilesLane — the `/files` middle-nav lane, on the shared `MiddleLane` (Decisions #782, #785): the
 * Library and Shared tabs, the places in the library, and the footer that uploads and makes folders.
 *
 * ## One tree, and what it folds into
 *
 * Library, Projects, Connected Drives and Purchases are ordinary rows of a single {@link TreeNav}, so a
 * root folds and reads exactly as a folder inside it does. They still separate populations that behave
 * differently (`core/files-tree.ts` holds the model): the library is writable, while a project or a
 * drive is read-only as a LOCATION, never a second write path into someone else's system of record.
 * Their rows therefore take no drops and offer no New folder. A project's submissions and a drive's
 * folders are read when their row is opened, because neither can be bounded in the tree's one payload.
 *
 * A compact lane has no room to indent, so it lists the same places flat, one line each; a closed one
 * keeps the top level alone, as folder glyphs in their own colours. Both draw {@link LocationRow}s with
 * the tree rows' own menus.
 *
 * ## The footer writes where the reader is
 *
 * Upload and New folder act on the folder on screen, and are locked, with the reason in their tooltip,
 * at a read-only location. On Shared and Purchases no library body is mounted to carry the popovers and
 * the upload pipeline, so the lane mounts that layer itself and both land in the library's root.
 *
 * ## Why it fetches its own tree
 *
 * `laneFor` in `(dashboard)/_layout.tsx` hands the lane no data (see `files-lane-slot.tsx`), so it
 * reads `files-state.tree`, which the server-rendered BODY publishes when it seeds, and issues its own
 * `FilesService.tree` read on mount and after any structural write ({@link treeRevision}). Both are the
 * same server projection, so they cannot disagree. The Shared tab lists what that view publishes
 * ({@link sharedListing}).
 *
 * Every row move goes through the body (`goTo`), the single fetch owner. Dumb island: it calls
 * `/api/files/*` through the thin service and touches no database.
 */

// #region Props
export interface FilesLaneProps {
	scope: FileScope;
	subjectId: string | null;
	/** The folder path within the scope; `[]` is the scope root. */
	segments: string[];
	/** Whose library the footer writes to. */
	ownerType: AssetOwnerType;
	ownerId: string;
	/** On the purchases view (`/files?source=purchases`, Decision #488): its row is the current page. */
	purchases?: boolean;
	/** On Shared with me (`/files?source=shared`, Decision #570): the Shared tab is the current one. */
	shared?: boolean;
}
// #endregion

// #region Tree nodes
function toNavNode(row: LaneNode): TreeNavNode {
	return {
		key: row.key,
		label: row.label,
		sublabel: row.sublabel ?? undefined,
		icon: rowIcon(row),
		avatar: row.avatar ? { image: row.avatar, label: row.label } : null,
		status: row.nodeKind === "project" || row.nodeKind === "drive"
			? statusMark({ readOnly: row.readOnly })
			: null,
		count: row.fileCount,
		children: row.children.map(toNavNode),
		expandable: row.lazy,
		grouping: row.path === null && row.key !== PURCHASES_KEY,
		attrs: rowDrop(row),
	};
}

function flatten(rows: readonly LaneNode[]): LaneNode[] {
	return rows.flatMap((row) => [row, ...flatten(row.children)]);
}
// #endregion

export default function FilesLane(props: FilesLaneProps): JSX.Element {
	const laneRef = useRef<HTMLDivElement>(null);
	const width = useLaneState(laneRef);
	const query = useSignal("");
	const expanded = useSignal<Set<string>>(new Set([LIBRARY_KEY, PROJECTS_KEY, DRIVES_KEY]));
	const loaded = useSignal<LoadedChildren>({});
	/** A lane-local transport failure. Never blanks the tree it already has (see `load`). */
	const treeError = useSignal<string | null>(null);
	const loadingTree = useSignal(false);
	const loading = useRef(new Set<string>());
	/** Neither Shared nor Purchases mounts the library body, whose layer the footer opens. */
	const besideLibrary = !props.shared && !props.purchases;

	// #region Data
	/**
	 * Read the tree (and, in the hub, the allowance) for this scope.
	 *
	 * Both branches of every response are handled: a failure records a lane-local message and leaves
	 * the previous tree standing, because silently keeping stale navigation on screen with no
	 * indication is the defect this codebase has shipped before (`if (res.ok && res.data)` with no
	 * `else`). The tree is only REPLACED on success.
	 */
	async function load(): Promise<void> {
		if (!props.ownerId) return;
		loadingTree.value = true;
		const res = await FilesService.tree();
		if (res.ok && res.data) {
			tree.value = res.data;
			treeError.value = null;
		} else {
			treeError.value = res.message ?? "The folder tree could not be loaded.";
		}
		loadingTree.value = false;

		// The allowance is a `hub` fact. A mount and a share consume none, and writing a `null` from a
		// drive read would blank a meter the body had correctly filled.
		if (props.scope !== "hub") return;
		const q = await FilesService.quota();
		if (q.ok && q.data) quota.value = q.data;
	}

	/** Read the children under a project or a drive folder, once. A failure can be retried by reopening. */
	async function loadChildren(path: string[]): Promise<void> {
		const key = pathKey(path);
		if (loaded.peek()[key] !== undefined || loading.current.has(key)) return;
		loading.current.add(key);
		const res = await FilesService.treeChildren(path);
		loading.current.delete(key);
		if (res.ok && res.data) loaded.value = { ...loaded.peek(), [key]: res.data };
		else treeError.value = res.message ?? "That location could not be opened.";
	}

	useEffect(() => {
		// Seed the shared location so the body's first commit reads the URL, not a stale scope.
		currentScope.value = props.scope;
		subjectIdSignal.value = props.subjectId;
		currentPath.value = props.segments;

		void load();
	}, []);

	// A structural write anywhere, from a menu here or from the body, re-reads the tree.
	useSignalEffect(() => {
		if (treeRevision.value > 0) void load();
	});

	// The row in view is always reachable: its ancestors open whenever the location changes, and a deep
	// link reads each lazy level on its way down. Only ever a widening, so a person's own collapse of an
	// unrelated branch survives.
	useSignalEffect(() => {
		const at = treePath(tree.value, currentPath.value);
		const open = new Set(expanded.peek());
		for (const key of openChain(at)) open.add(key);
		if (open.size !== expanded.peek().size) expanded.value = open;
		for (const prefix of lazyPrefixes(at)) void loadChildren(prefix);
	});
	// #endregion

	// #region Derived tree
	const q = useComputed(() => query.value.trim().toLowerCase());
	const rows = useComputed(() => filterRows(laneTree(tree.value, loaded.value), q.value));
	const index = useComputed(() => new Map(flatten(rows.value).map((row) => [row.key, row])));
	const matches = useComputed(() =>
		rows.value.some((row) => row.children.length > 0 || row.label.toLowerCase().includes(q.value))
	);

	// A search that matched deep in the tree must SHOW its matches, so a live query force-opens every
	// surviving branch. In an effect, since writing a signal while rendering re-enters the render.
	useSignalEffect(() => {
		if (!q.value) return;
		const open = new Set(expanded.peek());
		for (const key of allRowKeys(rows.value)) open.add(key);
		// Only ever a widening, so it cannot fight the person's own collapse mid-search.
		if (open.size !== expanded.peek().size) expanded.value = open;
	});

	const selectedKey = props.purchases
		? PURCHASES_KEY
		: selectedRow(tree.value, seeded.value ? currentPath.value : props.segments);
	// #endregion

	// #region Row menus
	const toast = useToast();
	const treeBox = useRef<HTMLDivElement>(null);
	/** The folder whose name is being typed over in the tree. */
	const renaming = useSignal<LaneNode | null>(null);

	async function duplicate(row: LaneNode): Promise<void> {
		const folder = { assetIds: [], folderIds: row.folderId ? [row.folderId] : [] };
		if (!(await duplicateRows(folder, parentFolderId(rows.peek(), row)))) return;
		toast.show({ severity: "success", summary: "Duplicated", detail: row.label, life: 3000 });
	}

	/** What a row's menu runs. The dialogs and the read are the library body's, so its pages alone write. */
	function treeActions(): TreeRowActions {
		return {
			open: (row) => goTo(row.path ?? []),
			hrefOf: (row) => (row.path ? hrefOf(row) : null),
			copied: (ok) =>
				toast.show({
					severity: ok ? "success" : "warning",
					summary: ok ? "Link copied" : "Couldn't copy the link",
					life: 3000,
				}),
			connectDrive: () => void openSettings("integrations", "storage"),
			write: filesAreaRows.value === null ? undefined : {
				newFolder: (row) =>
					askNewFolder(row.key === LIBRARY_KEY ? null : row.folderId, recentPress()),
				rename: (row) => (renaming.value = row),
				move: (row) =>
					askMove({
						assetIds: [],
						folderIds: row.folderId ? [row.folderId] : [],
						name: row.label,
						from: parentFolderId(rows.peek(), row),
					}),
				duplicate: (row) => void duplicate(row),
				colour: (row) =>
					folderColorRow({ folderId: row.folderId ?? "", name: row.label, color: row.color }),
				remove: (row) => {
					pendingRemoval.value = {
						assetIds: [],
						folderIds: row.folderId ? [row.folderId] : [],
						name: row.label,
					};
					removalOpen.value = true;
				},
				disconnectDrive: (row) => {
					pendingDisconnect.value = { connectionId: row.connectionId ?? "", name: row.label };
					disconnectOpen.value = true;
				},
			},
		};
	}

	function rowActions(node: TreeNavNode): MenuItem[] {
		const row = index.value.get(node.key);
		return row ? treeRowMenu(row, treeActions()) : [];
	}

	/** The renamed row's name on screen; `null` once a search or a fold has taken the row away. */
	const renamed = renaming.value;
	const renamedLabel = renamed?.folderId
		? treeBox.current?.querySelector(
			`[data-fh-drop="${
				CSS.escape(renamed.folderId)
			}"] :is(.ui-treenav__label, .ui-lane-row__label)`,
		) ?? null
		: null;
	// #endregion

	// #region Footer
	const uploadInput = useRef<HTMLInputElement>(null);
	const newFolderButton = useRef<HTMLElement>(null);
	/** The form is open, and this lane's button opened it: closing it returns focus there. */
	const formIsMine = useSignal(false);
	const locked = besideLibrary && readOnly.value ? "This location is read-only" : undefined;

	useSignalEffect(() => {
		if (newFolderOpen.value || !formIsMine.peek()) return;
		formIsMine.value = false;
		newFolderButton.current?.focus({ preventScroll: true });
	});

	/** The press now landing on New folder began with its form open, so it closes the form. */
	const pressCloses = useRef(false);

	// On the window, ahead of the popover's own outside-press listener, which shuts the form before the
	// click of the same press arrives.
	useEffect(() => {
		const onPress = (e: PointerEvent) => {
			const on = e.target instanceof Node && newFolderButton.current?.contains(e.target);
			pressCloses.current = on === true && newFolderOpen.peek();
		};
		globalThis.addEventListener("pointerdown", onPress, true);
		return () => globalThis.removeEventListener("pointerdown", onPress, true);
	}, []);

	function onNewFolder(): void {
		if (pressCloses.current) {
			pressCloses.current = false;
			return;
		}
		const box = newFolderButton.current?.getBoundingClientRect();
		askNewFolder(undefined, box ? { x: box.left, y: box.top } : null);
		formIsMine.value = true;
	}

	function onFilesPicked(files: File[]): void {
		if (files.length === 0) return;
		enqueueUploads(uploadTasksOf(files, folderId.value));
		// The library's footer reports the batch; these two views have none, so the queue itself shows.
		if (!besideLibrary) openUploadDrawer();
	}
	// #endregion

	// #region Body
	function hrefOf(row: LaneNode): string {
		if (row.path === null) return purchasesHref();
		return hrefOfPath(row.path) ?? locationHref("/files", row.path, "path");
	}

	/** The tree while there is room to indent it; the same places in one flat list where there is not. */
	function places(): JSX.Element {
		const closed = width.value === "rail";
		if (!closed && width.value !== "compact") {
			return (
				<TreeNav
					class="fh-lane__tree"
					nodes={rows.value.map(toNavNode)}
					selectedKey={selectedKey}
					expanded={expanded}
					onSelect={(node) => {
						if (node.key === PURCHASES_KEY) globalThis.location.assign(purchasesHref());
						const path = index.value.get(node.key)?.path;
						if (path) goTo(path);
					}}
					onToggle={(node, open) => {
						const row = index.value.get(node.key);
						if (open && row?.lazy && row.path) void loadChildren(row.path);
					}}
					rowActions={rowActions}
					aria-label="File locations"
				/>
			);
		}
		return (
			<nav aria-label="File locations">
				{flatRows(rows.value, closed ? "top" : "all").map(({ row, parent }) => (
					<LocationRow
						key={row.key}
						row={row}
						parent={parent}
						href={hrefOf(row)}
						current={selectedKey === row.key}
						onOpen={row.path && filesNavigate.value ? () => goTo(row.path ?? []) : null}
						menu={row.path
							// A glyph has no name on screen to type over, so a closed lane offers no Rename.
							? () => treeRowMenu(row, treeActions()).filter((i) => !closed || i.key !== "rename")
							: null}
					/>
				))}
			</nav>
		);
	}

	function sharedFiles(): JSX.Element | JSX.Element[] | null {
		const listing = sharedListing.value;
		if (!listing) return null;
		if (listing.files.length === 0) return <SharedEmpty failed={listing.failed} />;
		const files = listing.files.filter((f) =>
			`${f.name} ${f.sharedByName ?? ""}`.toLowerCase().includes(q.value)
		);
		return files.length === 0
			? <NoMatches tab="shared" onClear={() => (query.value = "")} />
			: files.map((file) => <SharedRow key={file.itemId} file={file} />);
	}
	// #endregion

	return (
		<div class="fh-lanewrap" ref={laneRef}>
			<CanvasContextMenu
				surface="lane"
				aria-label="Files lane actions"
				model={() => filesAreaRows.value?.() ?? laneToggleRows()}
			/>

			<MiddleLane
				label="Files"
				tabs={filesTabs(props.shared ? "shared" : "library")}
				search={
					<LaneSearchField
						value={query.value}
						placeholder={props.shared ? "Find a shared file" : "Find a folder"}
						label={props.shared ? "Find a shared file" : "Find a folder in this library"}
						icon={<Icon name="search" />}
						onInput={(v) => (query.value = v)}
					/>
				}
				busy={props.shared ? sharedListing.value === null : loadingTree.value}
				footnote={quota.value && <QuotaMeter quota={quota.value} />}
				primary={{
					label: "Upload",
					icon: <Icon name="upload" />,
					lockedReason: locked,
					onClick: () => uploadInput.current?.click(),
				}}
				secondary={{
					label: "New folder",
					icon: <Icon name="folder-plus" />,
					lockedReason: locked,
					popup: {
						triggerRef: newFolderButton,
						kind: "dialog",
						expanded: newFolderOpen.value && formIsMine.value,
					},
					onClick: onNewFolder,
				}}
				settings={{
					label: "File settings",
					onClick: () => void openSettings("integrations", "storage"),
				}}
				collapse={laneCollapse()}
			>
				{props.shared ? sharedFiles() : (
					<>
						{treeError.value && <p class="fh-lane__error" role="status">{treeError.value}</p>}
						{q.value && !matches.value
							? <NoMatches tab="library" onClear={() => (query.value = "")} />
							: (
								<div ref={treeBox} class="fh-lane__treebox">
									{places()}
									{renamed?.folderId && renamedLabel && treeBox.current && (
										<RenameField
											key={renamed.key}
											name={renamed.label}
											anchor={renamedLabel}
											hub={treeBox.current}
											onRename={(name) => void renameFolder(renamed.folderId ?? "", name)}
											onClose={() => (renaming.value = null)}
										/>
									)}
								</div>
							)}
					</>
				)}
			</MiddleLane>

			<input
				ref={uploadInput}
				class="ui-visually-hidden"
				type="file"
				multiple
				tabIndex={-1}
				aria-hidden="true"
				onChange={(e) => {
					const el = e.currentTarget;
					onFilesPicked(Array.from(el.files ?? []));
					// Reset, or picking the same file twice in a row fires no change event at all.
					el.value = "";
				}}
			/>
			{!besideLibrary && (
				<FilesActions
					ownerType={props.ownerType}
					ownerId={props.ownerId}
					segments={[]}
					layerOnly
				/>
			)}
		</div>
	);
}
