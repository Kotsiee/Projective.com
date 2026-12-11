import type { JSX } from "preact";
import { useSignal, useSignalEffect } from "@preact/signals";
import { useRef } from "preact/hooks";
import { entityMountOf } from "@projective/types/files";
import { ancestorKeys, rootChildren, rootFileCount, splitMounts } from "../core/asset-model.ts";
import { resolveTreePath, treeIsStale } from "../core/folder-tree.ts";
import { FilesService } from "../core/FilesService.ts";
import {
	currentPath,
	folders,
	goTo,
	loading,
	narrowed,
	readPaint,
	seeded,
	tree,
	treeRevision,
} from "../core/files-state.ts";
import type { AssetTreeNode } from "../types/file-types.ts";
import { AssetTree, ROOT_KEY } from "./AssetTree.tsx";

/**
 * FolderTreePanel — a drive's folder tree for the left panel of {@link FilesFrame}: the drive's root
 * and every folder beneath it, the folder in view selected and its ancestors open.
 *
 * It sits beside a listing it does not own, so it follows the `files-state` contract like the header
 * band: a selection asks the BODY to move (`goTo`) — one fetch path, and Back / Forward handled by the
 * body's own `popstate`. Until the body has seeded, it paints the server's tree and path from its
 * props, because `files-state` is never written on the server.
 *
 * A console drive's tree also carries its read-only mounts, Project files and Shared with {entity}
 * (Decision #723): they are drawn as sibling rows below the drive's own root row, as `/files` draws
 * Projects beside its Library, and a mount address is selected exactly as written.
 *
 * A location's address may spell a folder by id or by name; {@link resolveTreePath} matches either.
 * When an unnarrowed listing shows child folders the tree does not have (a folder created, renamed,
 * moved or deleted through the listing or the footer rig), the panel re-reads its tree once for that
 * listing — {@link treeIsStale} decides, so it never polls. Only the library is compared: a mount's
 * listing is not a library folder's, and its counts refresh with the next tree read.
 *
 * Dumb: its only read is the thin `FilesService.tree`, through `/api/files/tree`.
 */
export interface FolderTreePanelProps {
	/** The drive's name — the root row ("Atelier Nova"). */
	rootLabel: string;
	/** The entity whose drive this is; a stale tree is re-read for it. */
	subjectId: string;
	/** The server-read tree and path, painted until the body seeds. */
	initialTree: AssetTreeNode[];
	initialPath: string[];
	/** The drive takes nothing new — the empty note does not offer New folder. */
	readOnly?: boolean;
}

/**
 * The tree path a location selects: a mount address exactly as written (its segments are the nodes'
 * own), a library address resolved by id or name to the deepest folder the tree has.
 */
function selectedPath(library: readonly AssetTreeNode[], path: readonly string[]): string[] {
	if (entityMountOf(path)) return [...path];
	return resolveTreePath(rootChildren(library), path).path;
}

/** The empty library's note; under a console drive's mounts it names the library it is about. */
function emptyNote(rootLabel: string, readOnly: boolean, hasMounts: boolean): string {
	if (readOnly) return hasMounts ? `${rootLabel} has no folders.` : "No folders here.";
	return hasMounts
		? `${rootLabel} has no folders yet. New folder in the action bar adds one.`
		: "No folders yet. New folder in the action bar adds one.";
}

export function FolderTreePanel(props: FolderTreePanelProps): JSX.Element {
	const expanded = useSignal<Set<string>>(new Set([ROOT_KEY]));
	const treeError = useSignal<string | null>(null);
	/** The listing a re-read was last asked for, so one stale listing costs at most one read. */
	const lastListing = useRef<string | null>(null);

	const nodes = seeded.value ? tree.value : props.initialTree;
	const path = seeded.value ? currentPath.value : props.initialPath;
	const { library, mounts } = splitMounts(nodes);
	const roots = rootChildren(library);
	const selected = selectedPath(library, path);

	// #region Expansion
	// The folder in view is always reachable: its ancestors open whenever the location changes. Only
	// ever a widening, so a person's own collapse of an unrelated branch survives.
	useSignalEffect(() => {
		const live = seeded.value ? tree.value : props.initialTree;
		const at = selectedPath(
			splitMounts(live).library,
			seeded.value ? currentPath.value : props.initialPath,
		);
		const open = new Set(expanded.peek());
		open.add(ROOT_KEY);
		for (const key of ancestorKeys(at)) open.add(key || ROOT_KEY);
		if (open.size !== expanded.peek().size) expanded.value = open;
	});
	// #endregion

	// #region Staleness
	function reread(): void {
		void FilesService.tree({ subjectId: props.subjectId }).then((res) => {
			if (res.ok && res.data) {
				tree.value = res.data;
				treeError.value = null;
			} else {
				treeError.value = res.message ?? "The folder list could not be refreshed.";
			}
		});
	}

	// A write that changes what the tree shows but not this listing: a folder's colour, or a folder
	// moved or deleted from another branch.
	useSignalEffect(() => {
		if (treeRevision.value > 0) reread();
	});

	// A place painted with placeholders has no listing to compare: its rows came off unread.
	useSignalEffect(() => {
		if (!seeded.value || loading.value || narrowed.value || readPaint.value !== null) return;
		if (entityMountOf(currentPath.value)) return;
		const signature = `${currentPath.value.join("/")}|${
			folders.value.map((f) => `${f.id}:${f.name}`).join(",")
		}`;
		if (
			!treeIsStale(rootChildren(splitMounts(tree.value).library), currentPath.value, folders.value)
		) return;
		if (lastListing.current === signature) return;
		lastListing.current = signature;
		reread();
	});
	// #endregion

	return (
		<>
			<AssetTree
				tree={library}
				mounts={mounts}
				rootLabel={props.rootLabel}
				rootCount={rootFileCount(library) ?? 0}
				currentPath={selected}
				expanded={expanded}
				onNavigate={goTo}
				aria-label={`${props.rootLabel} folders`}
			/>
			{treeError.value
				? <p class="ffr__note" role="status">{treeError.value}</p>
				: roots.length === 0 && !entityMountOf(currentPath.value) && (
					// Below the mounts the note names the library it is about, and it stays away from a
					// mount, where New folder is not offered.
					<p class="ffr__note">
						{emptyNote(props.rootLabel, props.readOnly === true, mounts.length > 0)}
					</p>
				)}
		</>
	);
}
