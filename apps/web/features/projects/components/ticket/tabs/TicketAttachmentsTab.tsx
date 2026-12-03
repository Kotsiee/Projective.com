import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { Icon } from "@projective/ui/icons";
import type { MenuItem } from "@projective/ui/navigation";
import { useFrameState } from "@projective/ui/overlay";
import { FilesService } from "@features/files/core/FilesService.ts";
import { takePicks } from "@web/features/files/core/picker-frame.ts";
import type { AssetItem } from "@web/features/files/types/file-types.ts";
import { ViewZoomRig } from "@web/features/shell/components/ViewZoomRig.tsx";
import { useCtrlWheelZoom } from "@web/features/shell/hooks/useCtrlWheelZoom.ts";
import {
	type BoardCard,
	type FileSortDir,
	type FileSortKey,
	MAX_TICKET_ATTACHMENTS,
	type MessageSender,
	type TicketAttachment,
	withTicketFiles,
} from "../../../types/projects-types.ts";
import { displayZoom, filesZoom, gridColWidth, viewMode } from "../../../core/view-state.ts";
import { FileCard } from "../../FileCard.tsx";
import { FileTable } from "../../FileTable.tsx";
import { GridIcon, ListIcon } from "../../file-glyphs.tsx";
import {
	openTicketFile,
	pushTicketPicker,
	TICKET_LIBRARY_TRIGGER,
	ticketStack,
} from "../../../core/ticket-view.ts";
import { useFileTiles } from "../../../hooks/useFileTiles.ts";
import { type LandedAttachment, useAttachmentUpload } from "../../../hooks/useAttachmentUpload.ts";

// This tab mounts the `/files` cards, table and empty state, so it carries their sheets — see the note
// in `TicketView` for why a component and not its host island is the right carrier.
import "../../../styles/file-explorer.css";
import "../../../styles/file-card.css";

/**
 * TicketAttachmentsTab — the ticket's own files (`projects.ticket_attachments`, Decision #679), read
 * the way `/projects/[id]/files` reads: the client's briefs, references and source files, and any
 * approved deliverables copied back from a linked project.
 *
 * It mounts the SAME {@link FileCard} grid and {@link FileTable} list the File Explorer does, and
 * shares the SAME zoom store — so the density a viewer chose on `/files` is the density they get
 * here, `Ctrl`+wheel works identically, and crossing the centre marker transitions list ⇄ grid with
 * no second toggle competing with it.
 *
 * What it does not share is the virtualization. The explorer windows an unbounded corpus against the
 * page scroller; this tab lives inside a modal whose scroller is the modal body, and a
 * window-virtualized list inside a dialog measures the wrong box. A ticket holds at most
 * {@link MAX_TICKET_ATTACHMENTS} files, so they all render.
 *
 * **Edits are staged on the card and saved with the ticket.** A device upload goes through the files
 * handshake to become an asset first (bytes never transit an application route), a library pick is an
 * asset already; either joins `attachments` as a real row, and the list view's row menu removes one.
 * The ticket's save sends only what changed since it was read (`ticketAttachmentChange`), and
 * `projects.change_ticket_attachments` checks the client side may attach and can open each file.
 *
 * The upload asymmetry is a product rule, not a permissions oversight. A client attaches briefs,
 * references and source files directly, because those are INPUTS to the work. A freelancer's files
 * are OUTPUTS, and outputs go through Submissions so they are versioned, reviewable and tied to the
 * escrow release — an upload here would be a delivery with no review attached to it. So a provider
 * seat gets the grid and the downloads and no drop zone, and is told where its own uploads belong
 * rather than left to wonder.
 *
 * "From library" opens the Asset Picker as a frame that REPLACES the ticket on its chain; the picks
 * come back through the ticket frame's cache and are staged when this tab mounts again.
 */
export interface TicketAttachmentsTabProps {
	card: BoardCard;
	/** The ticket frame's identity in the modal stack. */
	uid: number;
	/** Whether the viewer may attach files here (client side, with edit rights). */
	canUpload: boolean;
	/** Whether a create of this ticket is awaiting the server; nothing may replace the ticket meanwhile. */
	saving?: boolean;
	onPatch: (patch: Partial<BoardCard>) => void;
}

/**
 * Who a file staged in this session reads as until the ticket is saved: the viewer, unnamed. The save
 * answers with the ticket as the server reads it, which names them.
 */
const STAGED_BY: MessageSender = { id: "viewer", name: "You", avatar: null, handle: null };

export function TicketAttachmentsTab(props: TicketAttachmentsTabProps): JSX.Element {
	const { card, canUpload } = props;
	const workspaceRef = useRef<HTMLDivElement>(null);
	const inputRef = useRef<HTMLInputElement>(null);
	const libraryRef = useRef<HTMLButtonElement>(null);
	useCtrlWheelZoom(workspaceRef, filesZoom);

	// The latest card, read by the async upload path: a closure over this render's `card` would add the
	// landed files to the attachments as they were when the upload STARTED.
	const cardRef = useRef(card);
	cardRef.current = card;
	/** Why the last addition fell short, phrased for display; `null` when nothing did. */
	const problem = useSignal<string | null>(null);

	// The list presentation sorts in place — there is no server page to re-request for a set this
	// small, so the sort is applied to what is already here.
	const sortKey = useFrameState<string>(ticketStack, props.uid, "attachments:sortKey", "date");
	const sortDir = useFrameState<FileSortDir>(ticketStack, props.uid, "attachments:sortDir", "desc");

	const items = sortFiles(card.attachments, sortKey.value as FileSortKey, sortDir.value);
	const tiles = useFileTiles(workspaceRef, {
		files: items,
		preview: (f) => !props.saving && openTicketFile(items, f.id),
		frame: { stack: ticketStack, uid: props.uid },
		locateTrigger: (trigger) => trigger === TICKET_LIBRARY_TRIGGER ? libraryRef.current : null,
	});

	const room = () => MAX_TICKET_ATTACHMENTS - cardRef.current.attachments.length;
	const uploads = useAttachmentUpload({ room, onLanded: (landed) => void addLanded(landed) });
	const full = card.attachments.length >= MAX_TICKET_ATTACHMENTS;

	useEffect(() => {
		const picks = takePicks(ticketStack, props.uid);
		if (picks.length > 0) addAssets(picks);
	}, [props.uid]);

	/** Stage assets on the card; the ticket's save attaches them. */
	function addAssets(assets: readonly AssetItem[]): void {
		if (assets.length === 0) return;
		const current = cardRef.current.attachments;
		const next = withTicketFiles(current, assets, STAGED_BY);
		if (next.length < current.length + assets.length && room() < assets.length) {
			problem.value = `A ticket holds up to ${MAX_TICKET_ATTACHMENTS} files.`;
		} else {
			problem.value = null;
		}
		props.onPatch({ attachments: next, attachmentCount: next.length });
	}

	/**
	 * Device uploads that became assets: each is read back as the hub's own row, so the card renders the
	 * same thumbnail, kind and size the library does. One that cannot be read back is named rather than
	 * dropped silently.
	 */
	async function addLanded(landed: LandedAttachment[]): Promise<void> {
		const reads = await Promise.all(landed.map((l) => FilesService.item(l.id)));
		const assets = reads.flatMap((r) => (r.ok && r.data ? [r.data] : []));
		addAssets(assets);
		const missing = landed.filter((_, i) => !reads[i].ok || !reads[i].data);
		if (missing.length > 0) {
			problem.value = `${
				missing.map((m) => m.name).join(", ")
			} uploaded, but could not be added. Try "From library".`;
		}
	}

	function remove(file: AssetItem): void {
		const next = cardRef.current.attachments.filter((f) => f.id !== file.id);
		problem.value = null;
		props.onPatch({ attachments: next, attachmentCount: next.length });
	}

	const rowActions = canUpload && !props.saving
		? (file: AssetItem): readonly MenuItem[] => [
			{ label: "Remove from ticket", icon: "trash", danger: true, command: () => remove(file) },
		]
		: undefined;

	function applySort(key: FileSortKey): void {
		if (sortKey.value === key) {
			if (sortDir.value === "asc") sortDir.value = "desc";
			else sortKey.value = "";
		} else {
			sortKey.value = key;
			sortDir.value = "asc";
		}
	}

	const pending = uploads.pending.value;
	const failed = pending.filter((p) => p.status === "failed");
	const inFlight = pending.length - failed.length;

	return (
		<div class="tkv-files">
			{
				/* The bar mirrors the Submissions tab exactly: what you are looking at on the left, how
			    you are looking at it and what you can add on the right. */
			}
			<div class="tkv-subs__bar">
				<div class="tkv-subs__trail">
					<h3 class="tkv-h tkv-h--bar">
						Attached by the client
						{card.attachments.length > 0
							? <span class="tkv-h__count">{card.attachments.length}</span>
							: null}
					</h3>
				</div>
				<ViewZoomRig
					store={filesZoom}
					label="Attachment view zoom"
					listIcon={<ListIcon size={16} />}
					gridIcon={<GridIcon size={16} />}
					class="tkv-subs__zoom"
				/>
				{canUpload
					? (
						<>
							<button
								ref={libraryRef}
								type="button"
								class="tkv-addfile"
								disabled={props.saving || full}
								onClick={() => pushTicketPicker(props.uid)}
							>
								<Icon name="folder" size="xs" />
								From library
							</button>
							<button
								type="button"
								class="tkv-addfile"
								disabled={props.saving || full}
								onClick={() => inputRef.current?.click()}
							>
								<Icon name="upload" size="xs" />
								Add attachment
							</button>
							<input
								ref={inputRef}
								type="file"
								multiple
								class="tkv-sr"
								aria-label="Attach reference files"
								onChange={(e) => {
									const input = e.currentTarget as HTMLInputElement;
									const picked = Array.from(input.files ?? []);
									if (picked.length > 0) {
										problem.value = null;
										uploads.send(picked);
									}
									input.value = "";
								}}
							/>
						</>
					)
					: null}
			</div>

			<div
				class="tkv-subs__work"
				ref={workspaceRef}
				onClickCapture={tiles.onClickCapture}
				onAuxClick={tiles.onAuxClick}
			>
				{card.attachments.length === 0
					? (
						<div class="fx-empty" role="status">
							<p class="fx-empty__title">Nothing attached yet</p>
							<p class="fx-empty__note">
								{canUpload
									? "Add the briefs, references and source files this ticket works from."
									: "The client has not attached any reference material to this ticket."}
							</p>
						</div>
					)
					: viewMode.value === "grid"
					? (
						<div class="tkv-subs__grid" style={`--tkv-col:${gridColWidth(displayZoom.value)}px`}>
							{items.map((f) => (
								<FileCard
									key={f.id}
									file={f}
									onOpen={tiles.onOpen}
								/>
							))}
						</div>
					)
					: (
						<FileTable
							items={items}
							sortKey={sortKey}
							sortDir={sortDir}
							onSort={applySort}
							onOpen={tiles.onOpen}
							virtualize={false}
							rowActions={rowActions}
						/>
					)}
			</div>

			{inFlight > 0
				? (
					<p class="tkv-note" role="status" aria-live="polite">
						<Icon name="upload" size="2xs" />
						{inFlight === 1 ? "Uploading 1 file…" : `Uploading ${inFlight} files…`}
					</p>
				)
				: null}
			{failed.map((row) => (
				<p key={row.key} class="tkv-note" role="alert">
					<Icon name="info" size="2xs" />
					{row.name}: {row.error ?? "The file couldn't be uploaded."}
					<button type="button" class="tkv-addfile" onClick={() => uploads.dismiss(row.key)}>
						Dismiss
					</button>
				</p>
			))}
			{problem.value
				? (
					<p class="tkv-note" role="alert">
						<Icon name="info" size="2xs" />
						{problem.value}
					</p>
				)
				: null}
			{canUpload && card.attachments.length > 0
				? (
					<p class="tkv-note">
						<Icon name="info" size="2xs" />
						Files are saved with the ticket. In the list view, a file's menu removes it from the
						ticket.
					</p>
				)
				: null}
			{!canUpload
				? (
					<p class="tkv-note">
						<Icon name="info" size="2xs" />
						Deliverables go through Submissions, where they are versioned and reviewed.
					</p>
				)
				: null}
		</div>
	);
}

/** Sort in place over a bounded set. An empty key is the third state — the order they arrived in. */
function sortFiles(
	files: TicketAttachment[],
	key: FileSortKey | "",
	dir: FileSortDir,
): TicketAttachment[] {
	if (!key) return files;
	const sign = dir === "asc" ? 1 : -1;
	return [...files].sort((a, b) => {
		switch (key) {
			case "name":
				return sign * a.name.localeCompare(b.name);
			case "size":
				return sign * (a.sizeBytes - b.sizeBytes);
			case "sender":
				return sign * a.sender.name.localeCompare(b.sender.name);
			default:
				return sign * (Date.parse(a.createdAt) - Date.parse(b.createdAt));
		}
	});
}
