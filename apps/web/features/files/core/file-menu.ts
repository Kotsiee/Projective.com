import type { MenuItem } from "@ui/types/mod.ts";
import { composeMenu, copyLinkRow, openInNewTabRow } from "@ui/navigation/core/link-actions.ts";
import { menuActions } from "@ui/navigation/core/menu-actions.ts";
import { canvasActions, canvasMenu } from "@ui/navigation/core/canvas-actions.ts";
import type { FileSortDir, FileSortKey } from "../types/file-types.ts";
import { DRIVES_KEY, isLibraryFolder, type LaneNode, LIBRARY_KEY } from "./files-tree.ts";

/**
 * file-menu — the ONE menu a file or a folder has: a grid card, a list row and a row of the lane's
 * tree, by kebab and by right-click. What the rows are, what they are called and what order they stand
 * in live here; each surface hands over the verbs this row can honour, and one left out is not drawn.
 * The rows of the library's empty space are here too ({@link filesAreaMenu}).
 *
 * Pure: no DOM, no signals.
 */

// #region One file or folder
/** What one file's or folder's menu does. */
export interface FileMenuActions {
	/** A file opens in the preview, a folder in place. */
	open: () => void;
	openIcon: "eye" | "folder";
	/** Where a new tab opens it; `null` where it has no address of its own. */
	tabHref: string | null;
	/** Rows of this place itself: New folder inside a tree row, a drive file's Add to Library. */
	place?: readonly MenuItem[];
	rename?: () => void;
	/** Ask where it goes. */
	move?: () => void;
	duplicate?: () => void;
	download?: () => void;
	/** The folder's colour. */
	colour?: MenuItem;
	copyHref: string | null;
	copied?: (ok: boolean) => void;
	share?: MenuItem;
	report?: () => void;
	/** Soft-delete: the row leaves the library and can be brought back. */
	remove?: () => void;
	/** Take a connected drive's file out of the library; it stays at its provider. */
	unmount?: () => void;
}

/**
 * Open · Open in new tab | Rename · Move to… · Duplicate · Download | Colour | Copy link · Share ·
 * Report | Archive / Delete.
 */
export function fileMenu(act: FileMenuActions): MenuItem[] {
	const { rename, move, duplicate, download, report, remove, unmount } = act;
	return composeMenu(
		[
			{ key: "open", label: "Open", icon: act.openIcon, command: act.open },
			...(act.tabHref ? [openInNewTabRow({ href: act.tabHref })] : []),
		],
		[
			...(act.place ?? []),
			...(rename
				? [{ key: "rename", label: "Rename", icon: "edit", shortcut: "F2", command: rename }]
				: []),
			...(move ? [{ key: "move", label: "Move to…", icon: "move", command: move }] : []),
			...(duplicate ? [menuActions.duplicate({ onSelect: duplicate })] : []),
			...(download
				? [{ key: "download", label: "Download", icon: "download", command: download }]
				: []),
		],
		act.colour ? [act.colour] : [],
		[
			...(act.copyHref ? [copyLinkRow({ href: act.copyHref, onCopied: act.copied })] : []),
			...(act.share ? [act.share] : []),
			...(report ? [{ key: "report", label: "Report file", icon: "flag", command: report }] : []),
		],
		[
			...(remove ? [menuActions.delete({ label: "Archive / Delete", onSelect: remove })] : []),
			...(unmount
				? [{
					key: "unmount",
					label: "Remove from Library",
					icon: "trash",
					danger: true,
					command: unmount,
				}]
				: []),
		],
	);
}
// #endregion

// #region A row of the lane's tree
/** What the tree's rows do. The writes are absent on a page that has no library body to run them. */
export interface TreeRowActions {
	open: (row: LaneNode) => void;
	hrefOf: (row: LaneNode) => string | null;
	copied: (ok: boolean) => void;
	connectDrive: () => void;
	write?: {
		newFolder: (row: LaneNode) => void;
		rename: (row: LaneNode) => void;
		move: (row: LaneNode) => void;
		duplicate: (row: LaneNode) => void;
		colour: (row: LaneNode) => MenuItem;
		remove: (row: LaneNode) => void;
		disconnectDrive: (row: LaneNode) => void;
	};
}

/**
 * A tree row's menu. A library folder has the folder menu its card has, with New folder for inside it;
 * a project or a drive's folder is read-only as a location, so it opens and copies its link; a heading
 * with no location of its own has only what is said here.
 */
export function treeRowMenu(row: LaneNode, act: TreeRowActions): MenuItem[] {
	const { write } = act;
	const connect: MenuItem = {
		key: "connect-drive",
		label: "Connect drive",
		icon: "link",
		command: act.connectDrive,
	};
	if (row.key === DRIVES_KEY) return [connect];
	if (row.path === null) return [];

	const folder = write && isLibraryFolder(row) ? write : null;
	const holdsNew = folder !== null || (row.key === LIBRARY_KEY && !row.readOnly);
	const href = act.hrefOf(row);
	const place: MenuItem[] = write && holdsNew
		? [{
			key: "new-folder",
			label: "New folder",
			icon: "folder",
			command: () => write.newFolder(row),
		}]
		: [];
	const drive: MenuItem[] = row.connectionId === null ? [] : [
		connect,
		...(write
			? [{
				key: "disconnect-drive",
				label: "Disconnect drive",
				icon: "close",
				danger: true,
				command: () => write.disconnectDrive(row),
			}]
			: []),
	];
	return composeMenu(
		fileMenu({
			open: () => act.open(row),
			openIcon: "folder",
			tabHref: href,
			place,
			rename: folder ? () => folder.rename(row) : undefined,
			move: folder ? () => folder.move(row) : undefined,
			duplicate: folder ? () => folder.duplicate(row) : undefined,
			colour: folder ? folder.colour(row) : undefined,
			copyHref: href,
			copied: act.copied,
			remove: folder ? () => folder.remove(row) : undefined,
		}),
		drive,
	);
}
// #endregion

// #region The empty space
/** The properties the library sorts on, in the order both sort controls list them. */
export const FILE_SORTS: readonly { value: FileSortKey; label: string }[] = [
	{ value: "name", label: "Name" },
	{ value: "date", label: "Date added" },
	{ value: "size", label: "Size" },
	{ value: "type", label: "Type" },
	{ value: "sender", label: "Added by" },
];

/** How the library lays its rows out. */
export type FilesLayout = "grid" | "list";

/** What the library's empty-area menu reads and does. */
export interface FilesAreaInput {
	/** What can be added here; empty on a place that takes nothing new. */
	create: readonly MenuItem[];
	/** Back · Forward · Up, the crumb bar's own three. */
	history: readonly MenuItem[];
	sort: FileSortKey;
	direction: FileSortDir;
	onSort: (key: FileSortKey) => void;
	onDirection: (dir: FileSortDir) => void;
	layout: FilesLayout;
	onLayout: (layout: FilesLayout) => void;
	/** The middle lane's own row, empty where there is no lane. */
	lane: readonly MenuItem[];
}

/** Upload · New folder · Attach link | Back · Forward · Up | Sort by | View · the lane's toggle. */
export function filesAreaMenu(input: FilesAreaInput): MenuItem[] {
	return composeMenu(
		input.create,
		input.history,
		canvasMenu({
			sort: canvasActions.sortBy({
				options: FILE_SORTS,
				value: input.sort,
				onSort: input.onSort,
				direction: input.direction,
				onDirection: input.onDirection,
			}),
			view: [
				canvasActions.layout<FilesLayout>({
					options: [
						{ value: "grid", label: "Grid", icon: "grid" },
						{ value: "list", label: "List", icon: "list" },
					],
					value: input.layout,
					onSelect: input.onLayout,
				}),
				...input.lane,
			],
		}),
	);
}
// #endregion
