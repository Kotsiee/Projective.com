import type { JSX } from "preact";
import { useSignal, useSignalEffect } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import "../styles/files-hub.css";
import { Drawer, useToast } from "@projective/ui/feedback";
import { useMediaQuery } from "@projective/ui/navigation";
import {
	CONTEXT_PANEL_INFLOW_QUERY,
	contextPanelInflow,
	selectionPanelOpen,
} from "@web/features/shell/core/context-panel-state.ts";
import { InspectPanel } from "../components/InspectPanel.tsx";
import { FolderInspector } from "../components/FolderInspector.tsx";
import { BatchInspector } from "../components/BatchInspector.tsx";
import {
	download,
	downloadMany,
	moveRows,
	openInNewTab,
	removeRows,
	renameAsset,
	setVisibility,
} from "../core/files-actions.ts";
import { nodeAt, rootChildren, segmentOf } from "../core/asset-model.ts";
import {
	accessNoteOf,
	canAddFolderAt,
	countLabel,
	moveTargetsOf,
	type PlaceFacts,
	placeKindOf,
	placeStats,
	summariseSelection,
} from "../core/folder-inspector.ts";
import { recentPress } from "../core/press-point.ts";
import type { AssetFolder, AssetNodeKind } from "../types/file-types.ts";
import {
	closeDetailsPanel,
	detailsDocked,
	detailsSheetOpen,
	restoreDetailsPanel,
	setDetailsDocked,
} from "../core/details-panel.ts";
import {
	askNewFolder,
	busy,
	crumbs,
	currentPath,
	currentScope,
	folderId,
	folders,
	goTo,
	hasMore,
	hrefOfPath,
	inspected,
	items,
	narrowed,
	pendingRemoval,
	previewId,
	readOnly,
	removalOpen,
	selection,
	subjectId,
	total,
	tree,
	viewerId,
} from "../core/files-state.ts";
import {
	pickSource,
	resolvePreviewContext,
	sourceFromFile,
	sourceLookup,
} from "@web/features/projects/components/preview/preview-model.ts";
import { ReportDialog } from "@features/reports/components/ReportDialog.tsx";
import { canReportFile } from "@features/reports/core/report-form.ts";
import { useAttachmentSources } from "@web/features/projects/components/preview/use-preview-data.ts";

/**
 * FilesInspector — the selected item's preview and facts, in the middle-nav frame's right panel. The
 * panel's body on every file drive: from 1280px it docks in the frame and the canvas gives it its
 * width; below that the same body slides over in a right-hand `Drawer`, where the frame has no column
 * to give (the member inspector's arrangement, Decision #322).
 *
 * **The person opens it, not the pick.** Its open state is `core/details-panel.ts`, toggled from the
 * header band's Details control or `Ctrl/⌘+I`. While it is open, a single click streams the picked
 * file into it (`files-state.inspectId` follows the selection); while it is closed, a click only
 * selects and nothing slides in. Closing it any way, the panel's Close, the drawer's dismissal or
 * dragging the docked panel shut, closes the panel and leaves the selection alone.
 *
 * **Folder · one · many (Decision #723).** Nothing picked describes the folder the person stands in
 * ({@link FolderInspector}: its mark, count · size, who may do what there, New folder and Copy folder
 * link); one folder picked describes that folder the same way; one file is the {@link InspectPanel};
 * several items are a {@link BatchInspector} (count, combined size, Download · Move · Delete, each
 * gated on what the viewer may do). A console drive's mounts read only: no rename, no New folder,
 * no Move or Delete.
 */
export default function FilesInspector(): JSX.Element {
	const inflow = useMediaQuery(CONTEXT_PANEL_INFLOW_QUERY);
	const asset = inspected.value;
	const reportOpen = useSignal(false);
	const docked = detailsDocked.value;

	useEffect(() => restoreDetailsPanel(), []);

	// The frame's docked panel follows the toggle. A drawer left open by a narrow window does not
	// carry over into a docked panel the person never asked for.
	useEffect(() => {
		selectionPanelOpen.value = inflow && docked;
		if (inflow && detailsSheetOpen.peek()) detailsSheetOpen.value = false;
	}, [inflow, docked]);

	const wasDocked = useRef(false);
	useSignalEffect(() => {
		const open = selectionPanelOpen.value;
		const before = wasDocked.current;
		wasDocked.current = open;
		// The drag-to-close path: the frame shut the panel, so the toggle reads closed too.
		if (before && !open && detailsDocked.peek() && contextPanelInflow()) setDetailsDocked(false);
	});

	// Where the file was sent: the preview modal's own reverse lookup, so the two always agree.
	const context = asset ? resolvePreviewContext(undefined, asset, subjectId.value ?? "") : null;
	const fetched = useAttachmentSources(
		asset && context ? sourceLookup(asset, context) : null,
		viewerId.value !== "",
	);
	const source = asset && context
		? pickSource(fetched, sourceFromFile(asset, context), asset.messageId)
		: null;
	const provenance = source?.href
		? {
			label: source.kind === "dm"
				? "Direct message"
				: source.channelLabel
				? `#${source.channelLabel}`
				: "Project chat",
			href: source.href,
		}
		: null;

	const toast = useToast();
	const scope = currentScope.value;
	const owner = crumbs.value[0]?.label ?? "";
	const here: PlaceFacts = {
		scope,
		path: currentPath.value,
		owner,
		name: crumbs.value.at(-1)?.label ?? owner,
		readOnly: readOnly.value,
	};
	// Rename, New folder and Move belong to a writable library; a mount or an archived drive reads only.
	const writable = canAddFolderAt(here);

	/** Copy a place's address, absolute, so it pastes anywhere. Absent before the body can route one. */
	function copyLinkOf(path: readonly string[]): (() => void) | undefined {
		const href = hrefOfPath(path);
		if (!href) return undefined;
		return () => {
			const url = new URL(href, globalThis.location.origin).href;
			void navigator.clipboard.writeText(url).then(
				() => toast.show({ severity: "success", summary: "Folder link copied" }),
				() => toast.show({ severity: "danger", summary: "The link could not be copied" }),
			);
		};
	}

	/** The place the person stands in: the folder's own facts, from the rows it lists. */
	function placeBody(): JSX.Element {
		const kind = placeKindOf(scope, here.path);
		const node = here.path.length > 0 ? nodeAt(rootChildren(tree.value), here.path) : null;
		const complete = !hasMore.value && !narrowed.value;
		const stats = placeStats(items.value, folders.value, { complete });
		const count = hasMore.value && !narrowed.value
			? total.value + folders.value.length
			: stats.count;
		return (
			<FolderInspector
				name={here.name}
				mark={kind === "projects" || kind === "project" || kind === "shared"
					? { kind: "mount", nodeKind: kind as AssetNodeKind }
					: { kind: "folder", color: node?.color ?? null, folderId: folderId.value }}
				meta={[
					{
						text: narrowed.value
							? `${countLabel(stats.count, "item", "items")} matching`
							: countLabel(count, "item", "items"),
						tabular: true,
					},
					stats.sizeLabel ? { text: stats.sizeLabel, tabular: true } : null,
				]}
				access={accessNoteOf(here)}
				onNewFolder={writable ? () => askNewFolder(undefined, recentPress()) : undefined}
				onCopyLink={copyLinkOf(here.path)}
				onClose={closeDetailsPanel}
			/>
		);
	}

	/** One picked folder: what it holds, who may do what in it, and the way in. */
	function folderBody(folder: AssetFolder): JSX.Element {
		const path = [...here.path, segmentOf(folder)];
		const place: PlaceFacts = { ...here, path, name: folder.name };
		const kind = placeKindOf(scope, path);
		const mounted = kind === "project" || kind === "projects" || kind === "shared";
		return (
			<FolderInspector
				name={folder.name}
				mark={mounted
					? { kind: "mount", nodeKind: kind as AssetNodeKind }
					: { kind: "folder", color: folder.color, folderId: folder.id }}
				meta={[
					{ text: countLabel(folder.itemCount, "file", "files"), tabular: true },
					{ text: folder.sizeLabel, tabular: true },
				]}
				access={accessNoteOf(place)}
				onOpen={() => goTo(path)}
				onNewFolder={canAddFolderAt(place)
					? () => askNewFolder(folder.id, recentPress())
					: undefined}
				onCopyLink={copyLinkOf(path)}
				onClose={closeDetailsPanel}
			/>
		);
	}

	function body(): JSX.Element {
		const summary = summariseSelection(selection.value, items.value, folders.value);
		if (summary.count > 1) {
			const { manageable } = summary;
			return (
				<BatchInspector
					count={summary.count}
					sizeLabel={summary.sizeLabel}
					downloadCount={summary.downloadable.length}
					manageableCount={summary.manageableCount}
					busy={busy.value}
					onDownload={() => void downloadMany(summary.downloadable)}
					moveTargets={writable
						? moveTargetsOf(tree.value, {
							rootLabel: owner,
							currentFolderId: folderId.value,
							movingFolderIds: manageable.folderIds,
						})
						: undefined}
					onMove={writable ? (target) => void moveRows(manageable, target) : undefined}
					onDelete={writable
						? () => {
							pendingRemoval.value = {
								...manageable,
								name: countLabel(summary.manageableCount, "item", "items"),
							};
							removalOpen.value = true;
						}
						: undefined}
					readOnlyNote={writable ? null : accessNoteOf(here)}
					onClose={closeDetailsPanel}
				/>
			);
		}
		if (!asset) {
			return summary.folders.length === 1 ? folderBody(summary.folders[0]) : placeBody();
		}
		return (
			<InspectPanel
				asset={asset}
				busy={busy.value}
				provenance={provenance}
				onClose={closeDetailsPanel}
				onDownload={(target) => void download(target)}
				onOpenRaw={openInNewTab}
				onPreview={(target) => (previewId.value = target.id)}
				onSetVisibility={(target, visibility) => void setVisibility(target, visibility)}
				onDelete={(target) =>
					void removeRows({ assetIds: [target.id], folderIds: [], name: target.name })}
				onUnmount={writable
					? (target) => void removeRows({ assetIds: [target.id], folderIds: [], name: target.name })
					: undefined}
				onReport={canReportFile(asset, viewerId.value)
					? () => (reportOpen.value = true)
					: undefined}
				onRename={writable ? (target, name) => void renameAsset(target.id, name) : undefined}
			/>
		);
	}

	return (
		<>
			<div class="fh-inspector" id="fh-details">{inflow && docked ? body() : null}</div>
			{asset && (
				<ReportDialog open={reportOpen} subject={{ subjectType: "file", subjectId: asset.id }} />
			)}
			{!inflow && (
				<Drawer
					visible={detailsSheetOpen}
					position="right"
					header="Details"
					class="fh-inspector"
				>
					{body()}
				</Drawer>
			)}
		</>
	);
}
