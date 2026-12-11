import {
	type AssetFolder,
	type AssetItem,
	type AssetTreeNode,
	entityMountOf,
	type FileScope,
} from "../types/file-types.ts";
import { splitMounts } from "./asset-model.ts";

/**
 * folder-inspector — the pure decisions behind the inspector's folder and batch bodies (Decision #723):
 * what a place is called, who may do what in it, what a selection adds up to, and where a selection
 * may move. The island reads the signals and hands them in; nothing here touches the DOM or the wire.
 *
 * Every sentence is derived from facts the page already carries (its scope, its path, its crumbs and
 * the server's `readOnly`), so the panel never claims an access rule the server did not apply.
 */

// #region Sizes
/**
 * A byte count the way the server labels it (`asset-row.fmtSize`): "2.0 KB", "14 MB", "1.2 GB". The
 * inspector sums sizes the server never summed, and a total that reads differently from the rows it
 * adds up would look wrong. A test pins the two together.
 */
export function sizeLabelOf(bytes: number): string {
	const n = Number.isFinite(bytes) && bytes > 0 ? Math.floor(bytes) : 0;
	if (n < 1024) return `${n} B`;
	const kb = n / 1024;
	if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
	const mb = kb / 1024;
	if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
	return `${(mb / 1024).toFixed(1)} GB`;
}

/** "1 file", "3 items": a count and its noun. */
export function countLabel(n: number, one: string, many: string): string {
	return `${n} ${n === 1 ? one : many}`;
}
// #endregion

// #region Where the panel stands
/** The facts of the place the panel describes. */
export interface PlaceFacts {
	scope: FileScope;
	/** The place's path in the drive: the current path, or a selected folder's. */
	path: readonly string[];
	/** The drive's owner as its root crumb names it: the entity on a console, "Library" on `/files`. */
	owner: string;
	/** The place's own name. */
	name: string;
	/** The server's read-only flag for the listing (an archived entity's sealed drive). */
	readOnly: boolean;
}

/** What kind of place it is, for its mark and its controls. */
export type PlaceKind = "library" | "projects" | "project" | "shared" | "other";

/** Classify a place: the library, one of the console drive's mounts, or something the hub mounts. */
export function placeKindOf(scope: FileScope, path: readonly string[]): PlaceKind {
	if (scope === "hub") return "library";
	if (scope !== "workspace") return "other";
	const mount = entityMountOf(path);
	if (!mount) return "library";
	return mount.kind === "unknown" ? "other" : mount.kind;
}

/**
 * Who may do what here, in one sentence. A console library is everyone's (every active member reads
 * and adds; only a file's uploader renames, moves or deletes it); an archived one reads only. The two
 * mounts read in place and are managed where the files live. `null` where the page carries too little
 * to say it truthfully.
 */
export function accessNoteOf(place: PlaceFacts): string | null {
	const kind = placeKindOf(place.scope, place.path);
	if (place.scope === "hub") {
		return "Your own library. Only you add to it, and each file's privacy is set on the file.";
	}
	if (place.scope !== "workspace") return null;
	switch (kind) {
		case "library":
			return place.readOnly
				? `${place.owner} is archived. Its members can still view these files; nothing new can be added.`
				: `All active members of ${place.owner} can view & upload. Only a file's uploader can rename, move or delete it.`;
		case "projects":
			return `Every project ${place.owner} works on, read in place: each shows the files you can open in that project. Nothing here uses ${place.owner}'s storage.`;
		case "project":
			return `Read in place from ${place.name}: you see the files you can open in the project, and its members manage them there.`;
		case "shared":
			return `Files shared with ${place.owner} from their Access panel. Every active member can view them; each stays its owner's to manage.`;
		default:
			return null;
	}
}

/** Whether New folder belongs here: a library the viewer may add to, never a mount. */
export function canAddFolderAt(place: PlaceFacts): boolean {
	return !place.readOnly && placeKindOf(place.scope, place.path) === "library";
}
// #endregion

// #region What a selection adds up to
/** A selection, resolved against the rows on screen. */
export interface SelectionSummary {
	files: AssetItem[];
	folders: AssetFolder[];
	count: number;
	/** Bytes across the picked files and the picked folders' whole subtrees. */
	bytes: number;
	sizeLabel: string;
	/** Stored files whose bytes are ready to hand over; a link or a drive file has none here. */
	downloadable: AssetItem[];
	/** The picked rows the viewer may move or delete (the uploader's, Decision #723's gate). */
	manageable: { assetIds: string[]; folderIds: string[] };
	/** How many of the picked rows that is. */
	manageableCount: number;
}

/** Resolve a selection's ids against the loaded rows. Ids no longer listed are left out. */
export function summariseSelection(
	ids: readonly string[],
	items: readonly AssetItem[],
	folders: readonly AssetFolder[],
): SelectionSummary {
	const picked = new Set(ids);
	const files = items.filter((item) => picked.has(item.id));
	const dirs = folders.filter((folder) => picked.has(folder.id));
	const bytes = files.reduce((sum, f) => sum + f.sizeBytes, 0) +
		dirs.reduce((sum, d) => sum + d.sizeBytes, 0);
	const assetIds = files.filter((f) => f.canManage).map((f) => f.id);
	const folderIds = dirs.filter((d) => d.canManage).map((d) => d.id);
	return {
		files,
		folders: dirs,
		count: files.length + dirs.length,
		bytes,
		sizeLabel: sizeLabelOf(bytes),
		downloadable: files.filter((f) => f.source === "supabase" && f.status === "uploaded"),
		manageable: { assetIds, folderIds },
		manageableCount: assetIds.length + folderIds.length,
	};
}

/**
 * A place's own count and size, from the rows it lists. Exact only when the whole place is loaded
 * and nothing narrows it, so otherwise the size is withheld rather than undercounted.
 */
export function placeStats(
	items: readonly AssetItem[],
	folders: readonly AssetFolder[],
	opts: { complete: boolean },
): { count: number; sizeLabel: string | null } {
	const bytes = items.reduce((sum, i) => sum + i.sizeBytes, 0) +
		folders.reduce((sum, f) => sum + f.sizeBytes, 0);
	return {
		count: items.length + folders.length,
		sizeLabel: opts.complete ? sizeLabelOf(bytes) : null,
	};
}
// #endregion

// #region Move targets
/** One place a selection may move to; `folderId: null` is the library's root. */
export interface MoveTarget {
	folderId: string | null;
	label: string;
	depth: number;
}

/**
 * Where a selection may move: the library's root and every library folder, minus the folder it is
 * already in, the folders being moved and anything inside them (a folder cannot hold itself). Mounts
 * are never targets: they are read in place.
 */
export function moveTargetsOf(
	tree: readonly AssetTreeNode[],
	opts: { rootLabel: string; currentFolderId: string | null; movingFolderIds: readonly string[] },
): MoveTarget[] {
	const { library } = splitMounts(tree);
	const roots = library.flatMap((node) => node.nodeKind === "root" ? node.children : [node]);
	const moving = new Set(opts.movingFolderIds);
	const out: MoveTarget[] = [];
	if (opts.currentFolderId !== null) out.push({ folderId: null, label: opts.rootLabel, depth: 0 });
	const walk = (nodes: readonly AssetTreeNode[], depth: number) => {
		for (const node of nodes) {
			if (node.readOnly || !node.folderId || moving.has(node.folderId)) continue;
			if (node.folderId !== opts.currentFolderId) {
				out.push({ folderId: node.folderId, label: node.label, depth });
			}
			walk(node.children, depth + 1);
		}
	};
	walk(roots, 1);
	return out;
}

/**
 * Where a connected drive's file may be added (Decision #568 (b)): the library's root first, then every
 * library folder in tree order. The list starts at the root and nothing is left out, because adding a
 * file the library already holds files that one row where asked. Mounts are never targets.
 */
export function addTargetsOf(tree: readonly AssetTreeNode[], rootLabel: string): MoveTarget[] {
	return [
		{ folderId: null, label: rootLabel, depth: 0 },
		...moveTargetsOf(tree, { rootLabel, currentFolderId: null, movingFolderIds: [] }),
	];
}

/** What the library's root is called in the tree: its own label, else "Library". */
export function libraryRootLabel(tree: readonly AssetTreeNode[]): string {
	return tree.find((node) => node.nodeKind === "root")?.label || "Library";
}
// #endregion
