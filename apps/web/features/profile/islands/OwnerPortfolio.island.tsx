import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { useRef } from "preact/hooks";
import { ConfirmDialog, Tooltip } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import type { WorkPiece } from "@projective/types/profile";
import "../styles/profile.css";
import { WorkGrid } from "../components/work/WorkGrid.tsx";
import { OwnerEditButton } from "../components/edit/OwnerBlock.tsx";
import { OwnerEmptyBlock } from "../components/edit/OwnerEmptyBlock.tsx";
import { PortfolioDialog } from "../components/edit/PortfolioDialog.tsx";
import type { OwnerEdit } from "../core/owner-edit.ts";
import { sortDrop } from "../core/portfolio-upload.ts";
import { isOwnerEditing } from "../core/profile-state.ts";
import { ProfileService } from "../core/ProfileService.ts";
import type { WorkAuthor } from "../core/work-grid.ts";
import { useOwnerAnchor } from "../hooks/useOwnerAnchor.ts";
import { requestDiscoveryRefresh } from "@features/discovery/core/score-live.ts";

/**
 * OwnerPortfolio — "Selected work" as its OWNER sees it on `/[handle]` (Decisions #439, #688, #689).
 *
 * **Edit mode.** The visitor's live grid, with each tile's Edit and Remove beside it (revealed on
 * hover or focus, always on touch) and a private piece marked as one, plus **Add work**, which opens
 * the {@link PortfolioDialog}. With no piece yet, the section is the one dashed invitation instead,
 * and the header's Add stays hidden (one way in, not two). Files dragged from the desktop onto the
 * section light it as a drop target ("Drop to add new work"); dropping opens Add work with them
 * already uploading.
 *
 * **Visitor preview.** Exactly the visitor's section — no controls, no private pieces, and nothing
 * at all when no piece is public (the page server-renders the visitor's own empty state for that).
 *
 * Every write answers with the portfolio as now stored, so the grid redraws at once; a removed piece
 * is archived, never deleted.
 */
export interface OwnerPortfolioProps {
	pieces: WorkPiece[];
	edit: OwnerEdit;
	author: WorkAuthor;
	authed: boolean;
}

export default function OwnerPortfolio(props: OwnerPortfolioProps): JSX.Element | null {
	const handle = props.edit.handle;
	const pieces = useSignal<WorkPiece[]>(props.pieces);
	const dialogOpen = useSignal(false);
	const dialogPiece = useSignal<WorkPiece | null>(null);
	const dialogFiles = useSignal<readonly File[]>([]);
	const dialogSeq = useSignal(0);
	const removing = useSignal<WorkPiece | null>(null);
	const confirmOpen = useSignal(false);
	const notice = useSignal("");
	const dropping = useSignal(false);
	const depth = useRef(0);
	const inner = useRef(false);
	const editing = isOwnerEditing(props.edit);
	useOwnerAnchor("work", () => openDialog(null), editing);

	function openDialog(piece: WorkPiece | null, files: readonly File[] = []): void {
		dialogPiece.value = piece;
		dialogFiles.value = files;
		dialogSeq.value += 1;
		dialogOpen.value = true;
	}

	async function archive(): Promise<void> {
		const piece = removing.peek();
		removing.value = null;
		if (!piece) return;
		const res = await ProfileService.archivePortfolioPiece(handle, piece.id);
		if (!res.ok || !res.data) {
			notice.value = res.message ?? "That piece couldn't be removed.";
			return;
		}
		pieces.value = res.data.pieces;
		notice.value = `“${piece.title}” was removed from your portfolio.`;
		requestDiscoveryRefresh();
	}

	/** A drag from OUTSIDE the page carrying files (a tile's own picture dragged inside it is not one). */
	const carriesFiles = (e: DragEvent) =>
		!inner.current && !!e.dataTransfer?.types.includes("Files");
	const endDrop = () => {
		depth.current = 0;
		dropping.value = false;
	};

	const list = pieces.value;
	const headingId = "pf-work-selected";

	if (!editing) {
		const visible = list.filter((p) => p.isPublic !== false);
		if (!visible.length) return null;
		return (
			<section class="pf-work__section" id="work" aria-labelledby={headingId}>
				<h2 class="pf-h" id={headingId}>Selected work</h2>
				<WorkGrid pieces={visible} author={props.author} authed={props.authed} mode="preview" />
			</section>
		);
	}

	return (
		<section
			class="pf-work__section pf-wdrop"
			id="work"
			aria-labelledby={headingId}
			data-dropping={dropping.value || undefined}
			onDragStart={() => (inner.current = true)}
			onDragEnd={() => (inner.current = false)}
			onDragEnter={(e) => {
				if (!carriesFiles(e)) return;
				e.preventDefault();
				depth.current += 1;
				dropping.value = true;
			}}
			onDragOver={(e) => {
				if (!carriesFiles(e)) return;
				e.preventDefault();
				if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
			}}
			onDragLeave={(e) => {
				if (!carriesFiles(e)) return;
				depth.current = Math.max(0, depth.current - 1);
				if (depth.current === 0) dropping.value = false;
			}}
			onDrop={(e) => {
				if (!carriesFiles(e)) return;
				e.preventDefault();
				endDrop();
				const files = [...(e.dataTransfer?.files ?? [])];
				const { take, refused } = sortDrop(files, Number.POSITIVE_INFINITY);
				if (!take.length) {
					notice.value = refused ?? "Drop pictures, videos or 3D models (.glb).";
					return;
				}
				notice.value = "";
				openDialog(null, files);
			}}
		>
			<div class="pf-ownerhead">
				<h2 class="pf-h" id={headingId}>Selected work</h2>
				{list.length > 0 && (
					<Button
						size="sm"
						variant="text"
						class="pf-edit__ghost"
						aria-haspopup="dialog"
						icon={<Icon name="plus" size="sm" />}
						onClick={() => openDialog(null)}
					>
						Add work
					</Button>
				)}
			</div>
			<p class="pf-inline__status" role="status" aria-live="polite">{notice.value}</p>
			{list.length
				? (
					<WorkGrid
						pieces={list}
						author={props.author}
						authed={props.authed}
						mode="editing"
						onEdit={(piece) => openDialog(piece)}
						ownerChrome={(piece) => (
							<>
								{piece.isPublic === false && <span class="pf-wtile__private">Only you</span>}
								<div class="pf-wtile__owner">
									<OwnerEditButton label={`“${piece.title}”`} onClick={() => openDialog(piece)} />
									<Tooltip content="Remove" density="compact">
										<Button
											size="sm"
											severity="neutral"
											variant="outlined"
											iconOnly
											class="pf-owneredit"
											aria-label={`Remove “${piece.title}”`}
											icon={<Icon name="trash" size="sm" />}
											onClick={() => {
												removing.value = piece;
												confirmOpen.value = true;
											}}
										/>
									</Tooltip>
								</div>
							</>
						)}
					/>
				)
				: (
					<OwnerEmptyBlock
						icon="image"
						title="Showcase your best work"
						note="Pictures, videos or 3D models — or drop files here"
						onAdd={() => openDialog(null)}
					/>
				)}
			<div class="pf-wdrop__veil" aria-hidden="true">
				<Icon name="upload" size="md" />
				<span class="pf-wdrop__text">Drop to add new work</span>
			</div>
			{dialogSeq.value > 0 && (
				<PortfolioDialog
					key={dialogSeq.value}
					open={dialogOpen}
					handle={handle}
					ownerId={props.author.userId}
					piece={dialogPiece.value}
					initialFiles={dialogFiles.value}
					onSaved={(next, added) => {
						pieces.value = next;
						notice.value = added ? "Added to your portfolio." : "Piece saved.";
						requestDiscoveryRefresh();
					}}
				/>
			)}
			<ConfirmDialog
				visible={confirmOpen}
				header="Remove this piece?"
				message="It leaves your profile, with all its items. The files stay in your library."
				acceptLabel="Remove"
				rejectLabel="Keep"
				acceptSeverity="danger"
				onAccept={() => void archive()}
				onReject={() => (removing.value = null)}
			/>
		</section>
	);
}
