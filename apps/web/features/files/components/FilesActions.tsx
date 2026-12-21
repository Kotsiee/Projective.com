import type { ComponentChildren, JSX, RefObject } from "preact";
import { type Signal, useSignal } from "@preact/signals";
import { useRef } from "preact/hooks";
import "../styles/files-chrome.css";
import { ConfirmDialog, Popover, Tooltip } from "@projective/ui/feedback";
import { Button, FormControl, InputText } from "@projective/ui/fields";
import { Icon, type IconName } from "@projective/ui/icons";
import { useMediaQuery } from "@projective/ui/navigation";
import { fileDateLabel } from "@web/features/projects/core/file-model.ts";
import { openSettings } from "@features/settings/core/settings-bridge.ts";
import UploadDrawer from "../islands/UploadDrawer.island.tsx";
import { FolderColorField } from "./FolderColorField.tsx";
import { FolderColorPopover } from "./FolderColorPopover.tsx";
import { PointAnchor } from "./PointAnchor.tsx";
import { rememberFolderColor } from "../core/folder-colors.ts";
import { FilesService } from "../core/FilesService.ts";
import {
	attachLinkAt,
	attachLinkOpen,
	commitFiles,
	disconnectOpen,
	enqueueUploads,
	folderColorAt,
	folderColorOpen,
	folderColorTarget,
	folderId,
	goTo,
	items,
	newFolderAt,
	newFolderOpen,
	newFolderParent,
	pendingDisconnect,
	pendingRemoval,
	pendingTierDrop,
	readOnly,
	removalOpen,
	tierDropOpen,
	treeRevision,
} from "../core/files-state.ts";
import { disconnectDrive, paintFolder, removeRows, setVisibility } from "../core/files-actions.ts";
import { removalHeader, removalMessage } from "../core/removal-copy.ts";
import { linksWouldStopNote, visibilityLabel } from "@projective/types/files";
import type { PressPoint } from "../core/press-point.ts";
import { usePressTracking } from "../hooks/use-press-tracking.ts";
import { type AssetOwnerType, sourceLabel } from "../types/file-types.ts";
import { uploadTasksOf } from "../core/upload-tasks.ts";

/**
 * FilesActions — the library's action cluster and the action layer behind every New folder, Attach
 * link, delete and upload on a file surface, whichever control asked for it.
 *
 * ## Drawn at the end of the card's crumb bar (Decision #775)
 *
 * The footer band of every zoomed surface is the zoom alone, so the band is the same height and its
 * slider lands on the same pixels on Catalogue, Files, Teams and Businesses. The actions are about
 * the folder on screen, so they close the bar that names it: the trail, the folder history, then
 * the secondaries — New folder · Attach link · Connect drive · Export — as neutral outlined circles,
 * each with a portal `Tooltip` and an `aria-label`, then **Upload**, the region's one filled action,
 * last in the inline direction (§B.8.2 / §B.8.6). There is no overflow menu; the narrowest bar folds
 * Upload's label into its Tooltip.
 *
 * On `/files` the middle lane's footer carries Upload and New folder instead (`laneWrites`, Decision
 * #785). The shell has no lane below 768px, so the bar shows the two there and nowhere wider; an
 * entity's drive has no lane of its own and keeps all of them at every width.
 *
 * ## The action layer mounts HERE
 *
 * The trigger owns the layer, so every file surface gets the same popovers and dialogs. New folder
 * and Attach link are popovers anchored to their buttons, opening below the bar; a menu that opens one
 * while the cluster withholds its button anchors it to the cluster's end, or to where the menu row was
 * pressed (Decision #407). The {@link UploadDrawer} is mounted UNCONDITIONALLY: a
 * conditionally-rendered island is absent from the page's island graph until its condition flips, and
 * that graph is what carries component CSS.
 *
 * ## Two gates, told apart on purpose
 *
 * A **read-only LOCATION** (a mounted channel, a connected drive) withholds Upload, New folder and
 * Attach link by ABSENCE. `Connect drive` survives: it is an account-level action, not a write into the
 * place being viewed. Export survives because reading is never gated. A host that knows the whole
 * library takes nothing (an archived entity's drive, `lockedNote`) withholds the same writes.
 *
 * Dumb: everything goes through the thin `FilesService` / `/api/*`; no database, no fixtures.
 */

// #region Props
/** What a host tells the library's action cluster about whose library it is. */
export interface FilesActionsHost {
	ownerType: AssetOwnerType;
	ownerId: string;
	/**
	 * Whether Connect drive is offered (default `true`). A connection belongs to the person's acting
	 * context, so a team's or business's drive withholds it.
	 */
	connectDrive?: boolean;
	/** The middle lane carries Upload and New folder, so the bar shows them only where there is no lane. */
	laneWrites?: boolean;
}

/** Props for {@link FilesActions}. */
export interface FilesActionsProps extends FilesActionsHost {
	/** The folder path on screen; `[]` is the scope root. Names the exported list. */
	segments: readonly string[];
	/**
	 * Why the whole library takes nothing new, when the host knows it does not (an archived entity's
	 * drive). Set, it withholds every write action as a read-only location does.
	 */
	lockedNote?: string | null;
	/**
	 * Mount the popovers, dialogs and the upload pipeline with no button of their own: what the lane
	 * needs on Shared with me and Purchases, where no library body mounts them. A folder made there
	 * leads to the library, where it shows.
	 */
	layerOnly?: boolean;
}

/** The widths at which the shell draws a middle lane (`middle-nav.css`). */
const LANE_QUERY = "(min-width: 768px)";

type SecondaryAction = "new_folder" | "attach_link" | "connect_drive" | "export";

interface ActionSpec {
	key: SecondaryAction;
	label: string;
	icon: IconName;
	/** Withheld at a read-only location — see the module note on the two gates. */
	writes: boolean;
}
// #endregion

// #region Action model
const NEW_FOLDER: ActionSpec = {
	key: "new_folder",
	label: "New folder",
	icon: "folder-plus",
	writes: true,
};
const ATTACH_LINK: ActionSpec = {
	key: "attach_link",
	label: "Attach link",
	icon: "link",
	writes: true,
};

const SECONDARY: readonly ActionSpec[] = [
	NEW_FOLDER,
	ATTACH_LINK,
	// `box` is the glyph the tree's `NodeMark` gives a connected drive: the action and its result match.
	{ key: "connect_drive", label: "Connect drive", icon: "box", writes: false },
	{ key: "export", label: "Export list", icon: "download", writes: false },
];

/** Escape one CSV cell — quote it and double any embedded quote, per RFC 4180. */
function csvCell(value: string): string {
	return `"${value.replaceAll('"', '""')}"`;
}
// #endregion

// #region Controls
interface ActionIconProps {
	spec: ActionSpec;
	disabled?: boolean;
	onClick: () => void;
	triggerRef?: RefObject<HTMLElement | null>;
	expanded?: boolean;
	panelId?: string;
}

function ActionIcon(
	{ spec, disabled, onClick, triggerRef, expanded, panelId }: ActionIconProps,
): JSX.Element {
	return (
		<Tooltip content={spec.label} placement="bottom">
			<Button
				rounded
				iconOnly
				size="sm"
				severity="neutral"
				variant="outlined"
				class={`fh-actions__icon ui-hit${
					spec.key === "new_folder" ? " fh-actions__icon--new-folder" : ""
				}`}
				aria-label={spec.label}
				icon={<Icon name={spec.icon} size="sm" />}
				disabled={disabled}
				onClick={onClick}
				triggerRef={triggerRef}
				aria-haspopup={panelId ? "dialog" : undefined}
				aria-expanded={panelId ? expanded : undefined}
				aria-controls={panelId && expanded ? panelId : undefined}
			/>
		</Tooltip>
	);
}

interface ActionFormProps {
	spec: ActionSpec;
	open: Signal<boolean>;
	/** Whether the cluster shows the action's button; without it a bare anchor holds a menu-opened panel. */
	visible: boolean;
	/** Where a menu row opened it — the press on the row — or `null` for the cluster's button. */
	at: PressPoint | null;
	/** The scope holding the field focus opens on, ahead of its label's "?". */
	focusRef: RefObject<HTMLElement | null>;
	/** The cluster's button opened it: forget any menu's place. */
	onOpen: () => void;
	children: ComponentChildren;
}

function ActionForm(
	{ spec, open, visible, at, focusRef, onOpen, children }: ActionFormProps,
): JSX.Element {
	return (
		<Popover
			open={open}
			label={spec.label}
			placement={at ? "bottom-start" : "bottom-end"}
			class="fh-actions__pop"
			initialFocusRef={focusRef}
			avoid={[".ui-app-shell__sidebar"]}
			trigger={(api) => (
				<>
					{visible
						? (
							<ActionIcon
								spec={spec}
								triggerRef={at ? undefined : api.ref}
								expanded={api.expanded && !at}
								panelId={api.panelId}
								onClick={() => {
									if (!api.expanded || at) onOpen();
									api.toggle();
								}}
							/>
						)
						: !at && (
							<span
								ref={api.ref as RefObject<HTMLSpanElement | null>}
								class="fh-actions__anchor"
								aria-hidden="true"
							/>
						)}
					{at && <PointAnchor at={at} anchorRef={api.ref} />}
				</>
			)}
		>
			{children}
		</Popover>
	);
}
// #endregion

// #region Component
/** The library's action cluster and its action layer. See the module header. */
export function FilesActions(props: FilesActionsProps): JSX.Element {
	const fileInput = useRef<HTMLInputElement>(null);
	const folderNameScope = useRef<HTMLDivElement>(null);
	const linkUrlScope = useRef<HTMLDivElement>(null);

	const folderName = useSignal("");
	/** The new folder's colour; `null` is none. */
	const folderColor = useSignal<string | null>(null);
	const linkUrl = useSignal("");
	/** The last write's outcome, shown inside the dialog that produced it. Never swallowed. */
	const notice = useSignal<string | null>(null);
	const busy = useSignal(false);

	usePressTracking();

	const besideLane = useMediaQuery(LANE_QUERY) && props.laneWrites === true;
	const layerOnly = props.layerOnly === true;
	const connectDrive = props.connectDrive ?? true;
	const locked = readOnly.value || (props.lockedNote ?? null) !== null;
	const secondaries = layerOnly
		? []
		: SECONDARY.filter((a) =>
			(locked ? !a.writes : true) && (connectDrive || a.key !== "connect_drive") &&
			!(besideLane && a.key === "new_folder")
		);

	// #region Actions
	/**
	 * Enqueue the picked files for the pipeline that owns hashing, dedup and the upload handshake. The
	 * cluster stops at the QUEUE (`files-state.uploadQueue`, the shared contract): a second
	 * implementation of the handshake in the action bar is how the two would drift.
	 */
	function onFilesPicked(list: FileList | null): void {
		if (!list || list.length === 0) return;
		enqueueUploads(uploadTasksOf(Array.from(list), folderId.value));
	}

	async function createFolder(): Promise<void> {
		const name = folderName.value.trim();
		if (!name || busy.value) return;
		busy.value = true;
		const color = folderColor.value;
		const res = await FilesService.createFolder({
			name,
			parentId: newFolderParent.value === undefined ? folderId.value : newFolderParent.value,
			ownerType: props.ownerType,
			ownerId: props.ownerId,
			...(color ? { color } : {}),
		});
		busy.value = false;
		if (res.ok) {
			if (color) rememberFolderColor(color);
			folderName.value = "";
			folderColor.value = null;
			newFolderOpen.value = false;
			notice.value = null;
			treeRevision.value += 1;
			if (layerOnly) goTo([]);
			else commitFiles();
		} else {
			// Closing a dialog on a failure reads as success. It stays open, carrying the reason.
			notice.value = res.message ?? "That folder could not be created.";
		}
	}

	async function attachLink(): Promise<void> {
		const url = linkUrl.value.trim();
		if (!url || busy.value) return;
		busy.value = true;
		const res = await FilesService.attachLink({
			url,
			folderId: folderId.value,
			ownerType: props.ownerType,
			ownerId: props.ownerId,
		});
		busy.value = false;
		if (res.ok) {
			linkUrl.value = "";
			attachLinkOpen.value = false;
			notice.value = null;
			commitFiles();
		} else {
			notice.value = res.message ?? "That link could not be attached.";
		}
	}

	/**
	 * Export what is LOADED, and say so. There is no export endpoint; a client-side CSV of the rows in
	 * view is honest and complete for what it claims, and the label names the scope ("Export list").
	 */
	function exportCsv(): void {
		const rows = items.value;
		if (rows.length === 0) return;
		const header = ["Name", "Kind", "Size", "Added", "Where it lives", "Added by"];
		const body = rows.map((it) =>
			[
				csvCell(it.name),
				csvCell(it.kind),
				csvCell(it.sizeLabel),
				csvCell(fileDateLabel(it)),
				csvCell(sourceLabel(it.source)),
				csvCell(it.sender?.name ?? ""),
			].join(",")
		);
		const csv = [header.map(csvCell).join(","), ...body].join("\r\n");
		const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
		const a = document.createElement("a");
		a.href = url;
		a.download = `files-${props.segments.at(-1) ?? "library"}.csv`;
		a.click();
		URL.revokeObjectURL(url);
	}

	function activate(action: SecondaryAction): void {
		notice.value = null;
		switch (action) {
			case "connect_drive":
				void openSettings("integrations", "storage");
				return;
			case "export":
				exportCsv();
				return;
		}
	}
	// #endregion

	// #region Forms
	const shown = new Set(secondaries.map((spec) => spec.key));

	const newFolderForm = (visible: boolean) => (
		<ActionForm
			key="new_folder"
			spec={NEW_FOLDER}
			open={newFolderOpen}
			visible={visible}
			at={newFolderAt.value}
			focusRef={folderNameScope}
			onOpen={() => {
				notice.value = null;
				newFolderParent.value = undefined;
				newFolderAt.value = null;
			}}
		>
			<form
				class="fh-actions__form"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					void createFolder();
				}}
			>
				<FormControl label="Folder name" collapseHint>
					{({ id, describedBy }) => (
						<div ref={folderNameScope}>
							<InputText
								id={id}
								aria-describedby={describedBy}
								value={folderName}
								placeholder="e.g. Brand assets"
								required
								block
								onValueChange={(v) => (folderName.value = v)}
							/>
						</div>
					)}
				</FormControl>
				<span class="ui-field-label" id="fh-folder-color">Colour (optional)</span>
				<FolderColorField value={folderColor} labelledBy="fh-folder-color" />
				{notice.value && <p class="fh-actions__error" role="status">{notice.value}</p>}
				<div class="fh-actions__formfoot">
					<Button
						type="submit"
						structural
						size="sm"
						label="Create folder"
						loading={busy.value}
						disabled={busy.value || folderName.value.trim().length === 0}
					/>
				</div>
			</form>
		</ActionForm>
	);

	const attachLinkForm = (visible: boolean) => (
		<ActionForm
			key="attach_link"
			spec={ATTACH_LINK}
			open={attachLinkOpen}
			visible={visible}
			at={attachLinkAt.value}
			focusRef={linkUrlScope}
			onOpen={() => {
				notice.value = null;
				attachLinkAt.value = null;
			}}
		>
			<form
				class="fh-actions__form"
				noValidate
				onSubmit={(event) => {
					event.preventDefault();
					void attachLink();
				}}
			>
				<FormControl
					label="Link address"
					hint="Only https:// addresses can be attached."
					collapseHint
				>
					{({ id, describedBy }) => (
						<div ref={linkUrlScope}>
							<InputText
								id={id}
								aria-describedby={describedBy}
								value={linkUrl}
								type="url"
								placeholder="https://…"
								required
								block
								onValueChange={(v) => (linkUrl.value = v)}
							/>
						</div>
					)}
				</FormControl>
				{notice.value && <p class="fh-actions__error" role="status">{notice.value}</p>}
				<div class="fh-actions__formfoot">
					<Button
						type="submit"
						size="sm"
						label="Attach link"
						loading={busy.value}
						disabled={busy.value || linkUrl.value.trim().length === 0}
					/>
				</div>
			</form>
		</ActionForm>
	);
	// #endregion

	return (
		<div
			class="fh-actions"
			role={layerOnly ? undefined : "group"}
			aria-label={layerOnly ? undefined : "Library actions"}
			data-readonly={locked ? "true" : undefined}
			data-lane-writes={props.laneWrites ? "true" : undefined}
		>
			{secondaries.map((spec) =>
				spec.key === "new_folder"
					? newFolderForm(true)
					: spec.key === "attach_link"
					? attachLinkForm(true)
					: (
						<ActionIcon
							key={spec.key}
							spec={spec}
							disabled={spec.key === "export" && items.value.length === 0}
							onClick={() => activate(spec.key)}
						/>
					)
			)}
			{!shown.has("new_folder") && newFolderForm(false)}
			{!shown.has("attach_link") && attachLinkForm(false)}
			<FolderColorPopover
				open={folderColorOpen}
				placement={folderColorAt.value ? "bottom-start" : "bottom-end"}
				initial={folderColorTarget.value?.color ?? null}
				folderId={folderColorTarget.value?.folderId}
				name={folderColorTarget.value?.name ?? "this folder"}
				onCommit={(hex) => {
					const target = folderColorTarget.peek();
					if (target) void paintFolder(target.folderId, hex);
				}}
				trigger={(api) =>
					folderColorAt.value ? <PointAnchor at={folderColorAt.value} anchorRef={api.ref} /> : (
						<span
							ref={api.ref as RefObject<HTMLSpanElement | null>}
							class="fh-actions__anchor"
							aria-hidden="true"
						/>
					)}
			/>
			{!locked && !layerOnly && !besideLane && (
				<Tooltip content="Upload files" placement="bottom">
					<Button
						size="sm"
						label="Upload"
						icon={<Icon name="upload" size="sm" />}
						class="fh-actions__upload"
						onClick={() => fileInput.current?.click()}
					/>
				</Tooltip>
			)}

			<input
				ref={fileInput}
				class="ui-visually-hidden"
				type="file"
				multiple
				tabIndex={-1}
				aria-hidden="true"
				onChange={(e) => {
					const el = e.currentTarget;
					onFilesPicked(el.files);
					// Reset, or picking the same file twice in a row fires no change event at all.
					el.value = "";
				}}
			/>

			<ConfirmDialog
				visible={removalOpen}
				header={removalHeader(pendingRemoval.value)}
				message={removalMessage(pendingRemoval.value)}
				acceptLabel={pendingRemoval.value?.unmountFrom ? "Remove" : "Delete"}
				rejectLabel="Keep"
				acceptSeverity="danger"
				onAccept={() => {
					const rows = pendingRemoval.value;
					if (rows) void removeRows(rows);
				}}
			/>

			<ConfirmDialog
				visible={tierDropOpen}
				header={`Set ${pendingTierDrop.value?.asset.name ?? "this file"} to ${
					visibilityLabel(pendingTierDrop.value?.visibility ?? "private")
				}?`}
				message={linksWouldStopNote(pendingTierDrop.value?.links ?? 1)}
				acceptLabel={(pendingTierDrop.value?.links ?? 1) === 1 ? "Stop the link" : "Stop the links"}
				rejectLabel="Keep it shared"
				acceptSeverity="danger"
				onAccept={() => {
					const drop = pendingTierDrop.value;
					if (drop) void setVisibility(drop.asset, drop.visibility, true);
				}}
			/>

			{connectDrive && (
				<ConfirmDialog
					visible={disconnectOpen}
					header={`Disconnect ${pendingDisconnect.value?.name ?? "this drive"}?`}
					message="Its files stay where they are, and Projective stops reading them. Connecting it again needs a fresh consent."
					acceptLabel="Disconnect"
					rejectLabel="Keep"
					acceptSeverity="danger"
					onAccept={() => {
						const drive = pendingDisconnect.value;
						if (drive) void disconnectDrive(drive.connectionId);
					}}
				/>
			)}

			<UploadDrawer ownerType={props.ownerType} ownerId={props.ownerId} />
		</div>
	);
}
// #endregion
