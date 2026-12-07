import type { JSX } from "preact";
import "../styles/showcase-grid.css";
import { cx } from "../../core/cx.ts";
import { Icon } from "../../icons/mod.ts";
import { ProgressiveImage } from "../components/ProgressiveImage.tsx";
import {
	addPositions,
	legalMove,
	refusalMessage,
	SHOWCASE_GRID_SLOTS,
	type ShowcaseGridSlot,
} from "../core/showcase.ts";
import { MediaSlotAction, MediaSlotGrid } from "./MediaSlotGrid.tsx";

export type { ShowcaseGridSlot } from "../core/showcase.ts";

/** Props for {@link ShowcaseGrid}. */
export interface ShowcaseGridProps {
	/** The filled slots, sparse — a missing position renders empty. */
	slots: readonly ShowcaseGridSlot[];
	/** What slot 1 is called on its label (default "Cover"), e.g. "Thumbnail" — "1 · Thumbnail". */
	coverTitle?: string;
	/** An empty slot was pressed: every empty position, the pressed one first. */
	onAdd: (positions: number[]) => void;
	onReplace: (position: number) => void;
	onRemove: (position: number) => void;
	/** A legal move of the item at `from` onto `to`. Never called for a refused move. */
	onReorder: (from: number, to: number) => void;
	onEditAlt?: (position: number) => void;
	/** Files dragged from the desktop were dropped on a slot (its position) or on the grid's gaps. */
	onFiles?: (files: File[], position: number | null) => void;
	/** From `--bp-lg` up the cover spans two columns and two rows. */
	hero?: boolean;
	disabled?: boolean;
	class?: string;
}

/** A slot as the grid keys it: its position is where it sits now, the key what it holds. */
interface Cell extends ShowcaseGridSlot {
	key: string;
}

/**
 * ShowcaseGrid — six 16:10 media slots with slot-1 cover semantics, on {@link MediaSlotGrid}.
 *
 * Pure presentation: the host owns the media and the picker; the grid reports intent. An empty slot is
 * a dashed button (a control, so it may be outlined — §B.4). A filled one shows its still with Replace,
 * Alt text and Remove in its top-end corner and the grip in its top-start corner, on hover or focus,
 * and always on a surface without hover. Each label is Meta text — `1 · Cover · Picture`, `2 · Video`.
 *
 * Reordering is the Kanban drag every media grid shares (Decision #693): the card lifts into the
 * board's ghost and the filled slots live-shift under it, gaps staying gaps; the keyboard carries it
 * from its grip. A move that would put a video in slot 1 is refused with its reason and `onReorder`
 * is not called.
 */
export function ShowcaseGrid(props: ShowcaseGridProps): JSX.Element {
	const { slots } = props;
	const coverTitle = props.coverTitle ?? "Cover";
	const byPosition = new Map(slots.map((s) => [s.position as number, s]));
	// A key must survive a reorder, so it is the still's URL (what the slot holds), never its position.
	const seen = new Map<string, number>();
	const cells: (Cell | null)[] = Array.from({ length: SHOWCASE_GRID_SLOTS }, (_, i) => {
		const slot = byPosition.get(i + 1);
		if (!slot) return null;
		const id = slot.thumb || `slot-${slot.position}`;
		const n = seen.get(id) ?? 0;
		seen.set(id, n + 1);
		return { ...slot, key: n ? `${id}#${n}` : id };
	});

	return (
		<MediaSlotGrid
			cells={cells}
			layout="grid"
			ratio="16:10"
			coverTitle={coverTitle}
			class={cx("ui-showgrid", props.hero && "ui-showgrid--hero", props.class)}
			aria-label="Showcase"
			disabled={props.disabled}
			kindLabel={(cell) => (cell.kind === "video" ? "Video" : "Picture")}
			addLabel={(i) =>
				`Add to showcase ${i + 1}${i === 0 ? ` (your ${coverTitle.toLowerCase()})` : ""}`}
			canMove={(from, to) => {
				const verdict = legalMove(slots, from + 1, to + 1);
				return verdict.ok ? null : refusalMessage(verdict.reason);
			}}
			onMove={(from, to) => props.onReorder(from + 1, to + 1)}
			onAdd={(i) => props.onAdd(addPositions(slots, i + 1))}
			onFiles={props.onFiles
				? (files, i) => props.onFiles?.(files, i === null ? null : i + 1)
				: undefined}
			renderMedia={(cell, ctx) => (
				<>
					<ProgressiveImage
						src={cell.thumb}
						alt={ctx.overlay ? "" : cell.alt || `Showcase ${cell.position}`}
						placeholder={cell.placeholder ?? null}
						loading={ctx.overlay ? "eager" : "lazy"}
					/>
					{cell.kind === "video" && (
						<span class="ui-showgrid__mark" aria-hidden="true">
							<Icon name="play" size="xs" filled />
						</span>
					)}
					{cell.pending && !ctx.overlay && (
						<span class="ui-showgrid__status" aria-live="polite">Preparing 16:10 rendition…</span>
					)}
				</>
			)}
			renderActions={(cell) => (
				<>
					<MediaSlotAction
						icon="refresh"
						label={`Replace showcase ${cell.position}`}
						tip="Replace"
						onClick={() => props.onReplace(cell.position)}
					/>
					{props.onEditAlt && (
						<MediaSlotAction
							icon="edit"
							label={`Edit the alt text of showcase ${cell.position}`}
							tip="Alt text"
							onClick={() => props.onEditAlt?.(cell.position)}
						/>
					)}
					<MediaSlotAction
						icon="trash"
						label={`Remove showcase ${cell.position}`}
						tip="Remove"
						onClick={() => props.onRemove(cell.position)}
					/>
				</>
			)}
		/>
	);
}
