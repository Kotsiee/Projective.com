import type {
	ComponentChildren,
	JSX,
	RefObject,
	TargetedKeyboardEvent,
	TargetedMouseEvent,
} from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef } from "preact/hooks";
import { signal } from "@preact/signals";
import "../styles/media-slot-grid.css";
import { cx } from "../../core/cx.ts";
import { Icon, type IconName } from "../../icons/mod.ts";
import { Tooltip } from "../../feedback/mod.ts";
import DndContext from "../../dnd/islands/DndContext.tsx";
import { DragOverlay } from "../../dnd/components/DragOverlay.tsx";
import { useDnd } from "../../dnd/core/context.ts";
import { useDraggable } from "../../dnd/hooks/useDraggable.ts";
import type { DndId, DragEndEvent, DragOverEvent, DragStartEvent } from "../../dnd/core/types.ts";
import { useId } from "../../fields/hooks/useId.ts";
import { MetaLine } from "../components/MetaLine.tsx";
import { useFlipReorder } from "../hooks/useFlipReorder.ts";
import { filledIndices, moveCells, nextSlotTarget } from "../core/media-slots.ts";

// #region Types
/** What a slot holds: anything with a key that survives a reorder. */
export interface MediaSlotGridItem {
	key: string;
}

/**
 * `grid` — three columns (two below `--bp-md`), the showcase's 3 × 2. `centered` — rows of three
 * with a short last row centred under them (5 slots read 3 + 2), every card the same width; two to
 * a row when the grid itself is narrower than 26rem.
 */
export type MediaSlotGridLayout = "grid" | "centered";

/** The card's aspect ratio: the showcase's 16:10, or the portfolio tile's 4:3. */
export type MediaSlotGridRatio = "16:10" | "4:3";

/** What a media renderer is told about where it is drawing. */
export interface MediaSlotRenderCtx {
	index: number;
	/** The drag ghost — no live controls, no autoplaying media needed. */
	overlay: boolean;
}

/** Props for {@link MediaSlotGrid}. */
export interface MediaSlotGridProps<T extends MediaSlotGridItem> {
	/** One entry per slot, `null` for an empty one; its length is the number of slots. */
	cells: readonly (T | null)[];
	layout?: MediaSlotGridLayout;
	ratio?: MediaSlotGridRatio;
	/** What slot 1 is called on its label (default "Cover"), e.g. "Thumbnail". */
	coverTitle?: string;
	/** The media kind's word for the label, e.g. "Picture", "Video", "3D model". */
	kindLabel?: (item: T) => string | null | undefined;
	/** The still, video or glyph a filled card shows. */
	renderMedia: (item: T, ctx: MediaSlotRenderCtx) => ComponentChildren;
	/** Icon buttons for a filled card's top-end corner (use `MediaSlotAction`). */
	renderActions?: (item: T, index: number) => ComponentChildren;
	/** Anything under a filled card's label — a caption field, an upload's error. */
	renderFooter?: (item: T, index: number) => ComponentChildren;
	/** A sentence when the move of `from` onto `to` is refused; `null` when it is allowed. */
	canMove?: (from: number, to: number) => string | null;
	/** A move the grid has already checked with {@link canMove}: commit it. */
	onMove: (from: number, to: number) => void;
	/** An empty slot was pressed. */
	onAdd?: (index: number) => void;
	/** The accessible name of an empty slot's button (default "Add to slot N"). */
	addLabel?: (index: number) => string;
	/** Files dragged in from the desktop were dropped — on a slot, or on the grid's gaps (`null`). */
	onFiles?: (files: File[], index: number | null) => void;
	disabled?: boolean;
	class?: string;
	"aria-label"?: string;
}

/** A move in flight: what is moving and the slot it would land on. */
interface Move {
	key: string;
	target: number | null;
	/** `pointer` drags a ghost; `keyboard` and `click` carry the card itself through the slots. */
	mode: "pointer" | "keyboard" | "click";
}
// #endregion

/**
 * MediaSlotGrid — a fixed row of media slots with slot-1 cover semantics, reordered the way the
 * Kanban board reorders cards (Decision #693).
 *
 * The drag runs on `@projective/ui/dnd`, the board's own engine: a press that travels 5px lifts the
 * card into the board's ghost (`DragOverlay` — `--elevation-high`, the 1.02 lift), and the slots
 * live-shift under it into the order a drop would commit, the slot it would land in drawn as a
 * dashed `--primary` placeholder on `--surface-2`. The cover label belongs to slot 1, so whatever
 * shifts into slot 1 is the cover the moment it does. The keyboard and a plain click carry the card
 * itself: its grip takes Space or Enter to lift (or a click), ← → ↑ ↓ Home End step it through the
 * filled slots in reading order with the others shifting round it, Space or Enter drops (or a click
 * on another card), Escape cancels — each step announced, and Escape never reaching a dialog
 * underneath. Shifts glide on `--dur-medium` ⁄ `--spring-standard` (FLIP) and jump under either
 * reduced-motion channel.
 *
 * A move re-inserts within the filled run (`core/media-slots.ts`), so gaps stay gaps; the host may
 * refuse one through `canMove` (a video onto a still-only cover). Empty slots are dashed buttons;
 * files dragged from the desktop light the grid and the slot under the pointer, and are handed to
 * `onFiles`. Pure presentation: the host owns the media, the picker and the store.
 */
export function MediaSlotGrid<T extends MediaSlotGridItem>(
	props: MediaSlotGridProps<T>,
): JSX.Element {
	const { cells, disabled } = props;
	const layout = props.layout ?? "grid";
	const ratio = props.ratio ?? "16:10";
	const coverTitle = props.coverTitle ?? "Cover";
	const uid = useId(undefined, "ui-mediagrid");
	const hintId = `${uid}-hint`;
	const state = useMemo(() => ({
		move: signal<Move | null>(null),
		announcement: signal(""),
		filesOver: signal(false),
		fileSlot: signal<number | null>(null),
	}), []);
	const listRef = useRef<HTMLOListElement>(null);
	const fileDepth = useRef(0);
	const focusKey = useRef<string | null>(null);
	const latest = useRef(props);
	latest.current = props;

	const dragType = uid;
	const dragId = (key: string) => `${uid}:item:${key}`;
	const keyOf = (id: DndId | null) =>
		typeof id === "string" && id.startsWith(`${uid}:item:`)
			? id.slice(`${uid}:item:`.length)
			: null;
	const slotOf = (id: DndId | null) => {
		const n = typeof id === "string" ? Number(id.split(":slot:")[1]) : NaN;
		return Number.isInteger(n) ? n : null;
	};
	const indexOfKey = (key: string) => latest.current.cells.findIndex((c) => c?.key === key);
	const filled = filledIndices(cells);
	const canDrag = !disabled && filled.length > 1;

	const say = (text: string) => {
		state.announcement.value = "";
		queueMicrotask(() => (state.announcement.value = text));
	};
	const slotName = (index: number) =>
		index === 0 ? `slot 1, the ${coverTitle.toLowerCase()}` : `slot ${index + 1}`;

	/** Commit `from` → `to` through the host, or say why not. */
	const commit = (from: number, to: number | null, key: string, refocus: boolean): boolean => {
		if (to === null || from < 0) return false;
		if (from === to) {
			say(`Dropped back in ${slotName(from)}.`);
			return false;
		}
		const refusal = latest.current.canMove?.(from, to) ?? null;
		if (refusal) {
			say(refusal);
			return false;
		}
		if (refocus) focusKey.current = key;
		latest.current.onMove(from, to);
		say(`Moved to ${slotName(to)}.`);
		return true;
	};

	// #region The preview a move draws
	const move = state.move.value;
	const from = move ? indexOfKey(move.key) : -1;
	let preview: readonly (T | null)[] = cells;
	let refusedAt: number | null = null;
	if (move && from >= 0 && move.target !== null && move.target !== from) {
		if (props.canMove?.(from, move.target)) refusedAt = move.target;
		else preview = moveCells(cells, from, move.target);
	}
	useFlipReorder(listRef, preview.map((c, i) => c?.key ?? `empty-${i}`).join("|"));
	// #endregion

	// #region Keyboard and click lift
	const lift = (key: string, mode: "keyboard" | "click") => {
		const at = indexOfKey(key);
		if (at < 0) return;
		state.move.value = { key, target: at, mode };
		say(
			mode === "keyboard"
				? `${
					capital(slotName(at))
				} picked up. Use the arrow keys to move it, Space to drop, Escape to cancel.`
				: `${
					capital(slotName(at))
				} picked up. Press another card to put it there, or its grip again to cancel.`,
		);
	};

	const cancel = () => {
		if (!state.move.peek()) return;
		state.move.value = null;
		say("Move cancelled.");
	};

	const drop = (target: number) => {
		const current = state.move.peek();
		if (!current) return;
		state.move.value = null;
		commit(indexOfKey(current.key), target, current.key, true);
	};

	useEffect(() => {
		if (!move || move.mode === "pointer") return;
		const onKey = (e: KeyboardEvent) => {
			const current = state.move.peek();
			if (!current) return;
			if (e.key === "Escape") {
				e.preventDefault();
				e.stopPropagation();
				cancel();
				return;
			}
			if (current.mode !== "keyboard") return;
			if (e.key === "Tab") {
				cancel();
				return;
			}
			if (e.key === " " || e.key === "Spacebar" || e.key === "Enter") {
				e.preventDefault();
				e.stopPropagation();
				drop(current.target ?? indexOfKey(current.key));
				return;
			}
			const rtl = listRef.current ? getComputedStyle(listRef.current).direction === "rtl" : false;
			const key = rtl && e.key === "ArrowLeft"
				? "ArrowRight"
				: rtl && e.key === "ArrowRight"
				? "ArrowLeft"
				: e.key;
			const target = current.target ?? indexOfKey(current.key);
			const next = nextSlotTarget(filledIndices(latest.current.cells), target, key);
			if (next === null) return;
			e.preventDefault();
			e.stopPropagation();
			if (next === target) return;
			state.move.value = { ...current, target: next };
			const start = indexOfKey(current.key);
			const refusal = next === start ? null : latest.current.canMove?.(start, next) ?? null;
			say(refusal ? `Over ${slotName(next)}. ${refusal}` : `Over ${slotName(next)}.`);
		};
		globalThis.addEventListener("keydown", onKey, true);
		return () => globalThis.removeEventListener("keydown", onKey, true);
	}, [move?.mode, move?.key]);

	// The lifted card moves through the DOM as it shifts; its grip keeps the focus, and after a drop
	// the moved card's grip takes it. A host that disables the grid while it saves hides the grips, so
	// the hand-back waits for the grip to return, and then reclaims only a focus that was lost (to the
	// page, or still inside the grid), never one the person has since moved elsewhere.
	useLayoutEffect(() => {
		const lifted = move && move.mode === "keyboard" ? move.key : null;
		const key = lifted ?? focusKey.current;
		if (!key) return;
		if (!lifted && indexOfKey(key) < 0) {
			focusKey.current = null;
			return;
		}
		const grip = listRef.current?.querySelector<HTMLElement>(
			`[data-grip-key="${cssEscape(key)}"]`,
		);
		if (!grip) return;
		if (!lifted) focusKey.current = null;
		const active = document.activeElement;
		const lost = !active || active === document.body || !!listRef.current?.contains(active);
		if ((lifted || lost) && active !== grip) grip.focus({ preventScroll: true });
	});

	// A host that stops listening mid-lift (a disabled grid) puts the card back.
	useEffect(() => {
		if (disabled && state.move.peek()) state.move.value = null;
	}, [disabled]);
	// #endregion

	// #region Pointer drag
	const onDragStart = (e: DragStartEvent) => {
		const key = keyOf(e.active.id);
		if (!key) return;
		focusKey.current = null;
		state.move.value = { key, target: indexOfKey(key), mode: "pointer" };
	};
	const onDragOver = (e: DragOverEvent) => {
		const current = state.move.peek();
		if (!current || current.mode !== "pointer") return;
		const target = slotOf(e.over);
		if (target !== current.target) state.move.value = { ...current, target };
	};
	const onDragEnd = (e: DragEndEvent) => {
		const current = state.move.peek();
		state.move.value = null;
		if (!current || current.mode !== "pointer") return;
		if (e.canceled) {
			say("Move cancelled.");
			return;
		}
		commit(indexOfKey(current.key), slotOf(e.over), current.key, false);
	};
	// #endregion

	// #region Desktop files
	const takesFiles = (e: DragEvent) =>
		!!latest.current.onFiles && !latest.current.disabled &&
		!!e.dataTransfer?.types.includes("Files");
	const slotUnder = (target: EventTarget | null): number | null => {
		const el = (target as Element | null)?.closest?.("[data-slot-index]");
		const n = Number(el?.getAttribute("data-slot-index"));
		return Number.isInteger(n) && n >= 0 ? n : null;
	};
	const endFiles = () => {
		fileDepth.current = 0;
		state.filesOver.value = false;
		state.fileSlot.value = null;
	};
	// #endregion

	const ghostItem = move?.mode === "pointer"
		? cells.find((c) => c?.key === move.key) ?? null
		: null;

	return (
		<DndContext onDragStart={onDragStart} onDragOver={onDragOver} onDragEnd={onDragEnd}>
			<SlotTargets listRef={listRef} count={cells.length} filled={filled} type={dragType} />
			<div
				class={cx("ui-mediagrid-scope", props.class)}
				data-files-over={state.filesOver.value || undefined}
			>
				<ol
					ref={listRef}
					class="ui-mediagrid"
					data-layout={layout}
					data-ratio={ratio}
					data-moving={move ? move.mode : undefined}
					aria-label={props["aria-label"]}
					aria-disabled={disabled || undefined}
					onDragEnter={(e) => {
						if (!takesFiles(e)) return;
						e.preventDefault();
						fileDepth.current += 1;
						state.filesOver.value = true;
					}}
					onDragOver={(e) => {
						if (!takesFiles(e)) return;
						e.preventDefault();
						if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
						state.filesOver.value = true;
						state.fileSlot.value = slotUnder(e.target);
					}}
					onDragLeave={(e) => {
						if (!e.dataTransfer?.types.includes("Files")) return;
						fileDepth.current = Math.max(0, fileDepth.current - 1);
						if (fileDepth.current === 0) endFiles();
					}}
					onDrop={(e) => {
						if (!e.dataTransfer?.types.includes("Files")) return;
						e.preventDefault();
						const at = slotUnder(e.target);
						endFiles();
						if (!takesFiles(e)) return;
						latest.current.onFiles?.([...(e.dataTransfer?.files ?? [])], at);
					}}
				>
					{preview.map((item, index) => {
						const label = [String(index + 1), index === 0 && coverTitle];
						if (!item) {
							return (
								<li
									key={`empty-${index}`}
									class="ui-mediagrid__cell"
									data-flip-key={`empty-${index}`}
									data-slot-index={index}
									data-primary={index === 0 || undefined}
									data-file-over={state.fileSlot.value === index || undefined}
								>
									<button
										type="button"
										class="ui-mediagrid__empty"
										aria-label={props.addLabel?.(index) ??
											`Add to slot ${index + 1}${
												index === 0 ? `, the ${coverTitle.toLowerCase()}` : ""
											}`}
										disabled={disabled || !props.onAdd}
										onClick={() => props.onAdd?.(index)}
									>
										<Icon name="plus" size="md" />
									</button>
									<MetaLine as="p" size="xs" class="ui-mediagrid__label" items={label} />
								</li>
							);
						}
						const moving = move?.key === item.key;
						return (
							<FilledCell
								key={item.key}
								item={item}
								index={index}
								label={[...label, props.kindLabel?.(item)]}
								dragId={dragId(item.key)}
								dragType={dragType}
								canDrag={canDrag}
								placeholder={moving && move?.mode === "pointer"}
								lifted={moving && move?.mode !== "pointer"}
								refused={refusedAt === index}
								fileOver={state.fileSlot.value === index}
								hintId={hintId}
								name={slotName(index)}
								disabled={disabled}
								clickLift={move?.mode === "click" ? move.key : null}
								onGripClick={(e) => {
									if (e.detail === 0) return;
									const current = state.move.peek();
									if (current?.key === item.key) cancel();
									else if (current?.mode === "click") drop(index);
									else lift(item.key, "click");
								}}
								onGripKey={(e) => {
									if (state.move.peek()) return;
									if (e.key === " " || e.key === "Spacebar" || e.key === "Enter") {
										e.preventDefault();
										lift(item.key, "keyboard");
									}
								}}
								onCardClick={() => {
									const current = state.move.peek();
									if (current?.mode === "click" && current.key !== item.key) drop(index);
								}}
								renderMedia={props.renderMedia}
								renderActions={props.renderActions}
								renderFooter={props.renderFooter}
							/>
						);
					})}
				</ol>
				<span id={hintId} class="ui-visually-hidden">
					Drag the card, or press Space on its grip to pick it up, the arrow keys to move it, Space
					to drop and Escape to cancel.
				</span>
				<span class="ui-visually-hidden" role="status" aria-live="polite" aria-atomic="true">
					{state.announcement.value}
				</span>
			</div>
			<DragOverlay>
				{ghostItem && (
					<div class="ui-mediagrid__ghost" data-ratio={ratio}>
						{props.renderMedia(ghostItem, { index: indexOfKey(ghostItem.key), overlay: true })}
					</div>
				)}
			</DragOverlay>
		</DndContext>
	);
}

// #region Drop targets
/**
 * The slots as drop targets, registered by POSITION rather than by item: slot `i` is always the
 * `i`-th cell's layout box (offsets, so a gliding cell's transform never moves its target). A
 * live-shifting grid therefore never moves a target out from under a held pointer. Empty slots are
 * not targets — a pointer over one resolves to the nearest filled slot.
 */
function SlotTargets(
	props: {
		listRef: RefObject<HTMLOListElement | null>;
		count: number;
		filled: number[];
		type: string;
	},
): null {
	const { store } = useDnd();
	const filledKey = props.filled.join(",");
	useEffect(() => {
		const ids: string[] = [];
		for (let i = 0; i < props.count; i++) {
			const index = i;
			const id = `${props.type}:slot:${index}`;
			ids.push(id);
			store.registerDroppable({
				id,
				data: { type: `${props.type}:slot`, accepts: [props.type] },
				disabled: !props.filled.includes(index),
				getRect: () => slotRect(props.listRef.current, index),
			});
		}
		return () => ids.forEach((id) => store.unregisterDroppable(id));
	}, [props.count, filledKey, props.type]);
	return null;
}

function slotRect(list: HTMLElement | null, index: number): DOMRect | null {
	const cell = list?.children[index] as HTMLElement | undefined;
	if (!list || !cell) return null;
	const origin = list.getBoundingClientRect();
	return new DOMRect(
		origin.left + cell.offsetLeft,
		origin.top + cell.offsetTop,
		cell.offsetWidth,
		cell.offsetHeight,
	);
}
// #endregion

// #region Filled cell
interface FilledCellProps<T extends MediaSlotGridItem> {
	item: T;
	index: number;
	label: ReadonlyArray<string | null | undefined | false>;
	dragId: string;
	dragType: string;
	canDrag: boolean;
	/** The pointer drag's landing slot: drawn as the dashed placeholder. */
	placeholder: boolean;
	/** Carried by the keyboard or a click: drawn lifted where it would land. */
	lifted: boolean;
	refused: boolean;
	fileOver: boolean;
	hintId: string;
	name: string;
	disabled?: boolean;
	clickLift: string | null;
	onGripClick: (e: TargetedMouseEvent<HTMLButtonElement>) => void;
	onGripKey: (e: TargetedKeyboardEvent<HTMLButtonElement>) => void;
	onCardClick: () => void;
	renderMedia: MediaSlotGridProps<T>["renderMedia"];
	renderActions?: MediaSlotGridProps<T>["renderActions"];
	renderFooter?: MediaSlotGridProps<T>["renderFooter"];
}

function FilledCell<T extends MediaSlotGridItem>(props: FilledCellProps<T>): JSX.Element {
	const { item, index, canDrag } = props;
	const draggable = useDraggable({
		id: props.dragId,
		data: { type: props.dragType },
		disabled: !canDrag,
		roleDescription: "media card",
	});
	return (
		<li
			class="ui-mediagrid__cell"
			data-flip-key={item.key}
			data-slot-index={index}
			data-primary={index === 0 || undefined}
			data-lifted={props.lifted || undefined}
			data-drop-target={props.refused ? "refused" : undefined}
			data-file-over={props.fileOver || undefined}
		>
			{props.placeholder ? <div class="ui-mediagrid__placeholder" aria-hidden="true" /> : (
				<div
					ref={draggable.setNodeRef}
					class="ui-mediagrid__card"
					data-draggable={canDrag ? "true" : "false"}
					data-target={props.clickLift && props.clickLift !== item.key ? "true" : undefined}
					onPointerDown={(e) => {
						if (!canDrag || props.lifted) return;
						if ((e.target as Element).closest("[data-mediagrid-nodrag]")) return;
						draggable.listeners.onPointerDown(e);
					}}
					onClick={props.onCardClick}
				>
					{props.renderMedia(item, { index, overlay: false })}
					{!props.disabled && (
						<span class="ui-mediagrid__tools">
							{canDrag && (
								<Tooltip content="Move" placement="top">
									<button
										type="button"
										class="ui-mediagrid__grip"
										data-grip-key={item.key}
										aria-label={`Move ${props.name}`}
										aria-describedby={props.hintId}
										aria-roledescription="drag handle"
										aria-pressed={props.lifted}
										onClick={props.onGripClick}
										onKeyDown={props.onGripKey}
									>
										<Icon name="grip" size="sm" />
									</button>
								</Tooltip>
							)}
							{props.renderActions && (
								<span class="ui-mediagrid__actions" data-mediagrid-nodrag="">
									{props.renderActions(item, index)}
								</span>
							)}
						</span>
					)}
				</div>
			)}
			<MetaLine as="p" size="xs" class="ui-mediagrid__label" items={props.label} />
			{props.renderFooter?.(item, index)}
		</li>
	);
}
// #endregion

// #region Action button
/** Props for {@link MediaSlotAction}. */
export interface MediaSlotActionProps {
	icon: IconName;
	/** The accessible name; the tooltip shows {@link tip} when given, else this. */
	label: string;
	tip?: string;
	onClick: () => void;
}

/** One round icon button for a filled card's corner — Replace, Alt text, Remove. */
export function MediaSlotAction(props: MediaSlotActionProps): JSX.Element {
	return (
		<Tooltip content={props.tip ?? props.label} placement="top">
			<button
				type="button"
				class="ui-mediagrid__action"
				aria-label={props.label}
				onClick={(e) => {
					e.stopPropagation();
					props.onClick();
				}}
			>
				<Icon name={props.icon} size="sm" />
			</button>
		</Tooltip>
	);
}
// #endregion

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const cssEscape = (s: string) =>
	typeof CSS !== "undefined" && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, "\\$&");
