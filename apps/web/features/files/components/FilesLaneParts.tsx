import type { JSX, TargetedMouseEvent } from "preact";
import { Icon } from "@projective/ui/icons";
import { Button } from "@projective/ui/fields";
import { LaneEmpty, LaneRow, type MenuItem, type MiddleLaneTabs } from "@projective/ui/navigation";
import { LaneRowMenu } from "@web/components/LaneRowMenu.tsx";
import { fileInspectHref, type SharedFile, sharedWithMeHref } from "@projective/types/files";
import { dropAttrs } from "../core/files-dnd.ts";
import {
	DRIVES_KEY,
	type LaneNode,
	LIBRARY_KEY,
	PROJECTS_KEY,
	PURCHASES_KEY,
} from "../core/files-tree.ts";
import type { AssetNodeKind } from "../types/file-types.ts";
import { TREE_MARK } from "./AssetTree.tsx";
import { FolderMark } from "./FolderMark.tsx";
import { NodeMark } from "./file-hub-glyphs.tsx";

/**
 * What the `/files` lane hands the shared `MiddleLane` (Decisions #782, #785): its two tabs, the row a
 * folder takes on a compact or closed lane, the files behind the Shared tab, and the words for an
 * empty list.
 */

// #region Tabs
/** The two halves of Files. Purchases is a row of the library, as a drive or a project is. */
export type FilesTab = "library" | "shared";

/** Library (`/files`) and Shared (Shared with me, Decision #570): two pages, so two links. */
export function filesTabs(activeKey: FilesTab): MiddleLaneTabs<FilesTab> {
	return {
		label: "Library and shared files",
		activeKey,
		items: [
			{
				key: "library",
				label: "Library",
				shortLabel: "Library",
				icon: <Icon name="folder" />,
				href: "/files",
			},
			{
				key: "shared",
				label: "Shared",
				shortLabel: "Shared",
				icon: <Icon name="share" />,
				href: sharedWithMeHref(),
			},
		],
	};
}
// #endregion

// #region Rows
/** The glyph of a location: a folder in its own colour, or what kind of place it is. */
export function rowIcon(row: LaneNode): JSX.Element {
	if (row.key === PROJECTS_KEY) return <Icon name="projects" />;
	if (row.key === DRIVES_KEY) return <Icon name="box" />;
	if (row.key === PURCHASES_KEY) return <Icon name="basket" />;
	if (row.nodeKind === "root" || row.nodeKind === "folder") {
		return <FolderMark color={row.color} folderId={row.folderId} size={TREE_MARK} />;
	}
	return <NodeMark nodeKind={row.nodeKind as AssetNodeKind} />;
}

/** The library root and a writable folder take drops; a mounted row refuses them by having no target. */
export function rowDrop(row: LaneNode): Record<`data-${string}`, string> | null {
	if (row.readOnly) return null;
	if (row.key === LIBRARY_KEY) return dropAttrs(null);
	return row.folderId ? dropAttrs(row.folderId) : null;
}

/** Props for {@link LocationRow}. */
export interface LocationRowProps {
	row: LaneNode;
	/** The folder it sits in, named by its tooltip where two folders share a name. */
	parent: string | null;
	href: string;
	current: boolean;
	/** Open it in place. A modified click, or a page with no library on it, follows the link instead. */
	onOpen: ((row: LaneNode) => void) | null;
	/** The rows of its menu, the same as its tree row's; `null` for a page, which has none. */
	menu: (() => MenuItem[]) | null;
}

/** A location on a compact lane (one line) or a closed one (its glyph, named by a tooltip). */
export function LocationRow(props: LocationRowProps): JSX.Element {
	const { row, parent, href, current, onOpen, menu } = props;
	const entry = (
		<LaneRow
			label={row.label}
			subtitle={parent ? `In ${parent}` : undefined}
			leading={rowIcon(row)}
			href={href}
			current={current}
			onClick={(event) => {
				if (!onOpen || !isPlainPress(event)) return;
				event.preventDefault();
				onOpen(row);
			}}
		/>
	);
	return (
		<div class="fh-lane__row" {...rowDrop(row)}>
			{menu ? <LaneRowMenu label={row.label} model={menu}>{entry}</LaneRowMenu> : entry}
		</div>
	);
}

function isPlainPress(e: TargetedMouseEvent<HTMLElement>): boolean {
	return e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey;
}

/** One file somebody shared with the reader: its name and who shared it, opening in the inspector. */
export function SharedRow({ file }: { file: SharedFile }): JSX.Element {
	return (
		<LaneRow
			label={file.name}
			subtitle={file.sharedByName ? `From ${file.sharedByName}` : undefined}
			leading={<Icon name={file.mimeType.startsWith("image/") ? "image" : "document"} />}
			href={fileInspectHref(file.slug)}
		/>
	);
}
// #endregion

// #region Empty
/** No location, or no shared file, carries what was typed. */
export function NoMatches(
	{ tab, onClear }: { tab: FilesTab; onClear: () => void },
): JSX.Element {
	return (
		<LaneEmpty
			icon={<Icon name="search" />}
			title={tab === "shared" ? "No files match" : "No folders match"}
			note="Try a shorter word, or clear the search."
			actions={
				<Button
					size="sm"
					variant="outlined"
					severity="secondary"
					label="Clear search"
					onClick={onClear}
				/>
			}
		/>
	);
}

/** Nothing has been shared with the reader, or the list could not be read. */
export function SharedEmpty({ failed }: { failed: boolean }): JSX.Element {
	return failed
		? (
			<LaneEmpty
				icon={<Icon name="refresh" />}
				title="Shared files didn't load"
				note="Reload the page to try again."
			/>
		)
		: (
			<LaneEmpty
				icon={<Icon name="share" />}
				title="Nothing shared yet"
				note="Files people share with you, or with a group you are in, appear here."
			/>
		);
}
// #endregion
