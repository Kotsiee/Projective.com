import type { JSX, TargetedEvent, TargetedKeyboardEvent, TargetedPointerEvent } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { signal } from "@preact/signals";
import "../styles/time-tumbler.css";
import { cx } from "../../core/cx.ts";
import { styleVars } from "../../core/style.ts";
import {
	DRAG_THRESHOLD_PX,
	dragResidual,
	dragSteps,
	flickSteps,
	quarterTurn,
	resolveTyped,
	type TumblerItem,
	wheelDeltaPx,
	wrapIndex,
} from "../core/tumbler.ts";
import { Icon } from "../../icons/mod.ts";

/**
 * TumblerColumn — one drum reel, shared by {@link TimeTumbler}'s hour and minute columns and
 * {@link MonthPicker}'s year column. It lives outside `islands/` because the build registers every
 * function an island module exports as an island of its own.
 */

// #region Reel geometry

/**
 * How many cells are rendered either side of the selected one.
 *
 * Two, while only three are visible. The extra row on each side is what a mid-drag translate of up
 * to half a cell reveals; rendering only the immediate neighbours would open a gap at the top or
 * bottom of the viewport on every gesture.
 */
const REEL_RADIUS = 2;

/** The offsets a reel renders, top to bottom: earlier values above the selected one, later below. */
const REEL_OFFSETS = Array.from({ length: REEL_RADIUS * 2 + 1 }, (_, i) => i - REEL_RADIUS);

/**
 * The offsets the LENS renders — the copy of the reel inside the selection band.
 *
 * Only the selected cell and its immediate neighbours: the drag transform never carries more than
 * half a cell, so no cell further out can ever reach the band.
 */
const LENS_OFFSETS = [-1, 0, 1];

/**
 * How stale the last movement sample may be, in ms, and still count as a throw.
 *
 * Roughly four frames at 60Hz: long enough that an ordinary fast release still flicks, short enough
 * that a deliberate pause before lifting does not. Without the check a stationary pointer keeps
 * whatever velocity it last had, so settling on a value and then letting go threw the reel past it.
 */
const FLICK_STALE_MS = 64;

// #endregion

// #region One column

/** Props for {@link TumblerColumn}. */
export interface TumblerColumnProps {
	id: string;
	/** Accessible name — "Hours", "Minutes", "Year". */
	label: string;
	/**
	 * Accessible names for the ▲/▼ controls, supplied rather than derived from {@link label}.
	 *
	 * Deriving them produced "Increase am/pm", which is both mis-cased and semantically wrong: a
	 * two-value reel is not a quantity that goes up. Each column says what its own controls do.
	 * "Up" and "down" name the VALUE's step, as `input.stepUp()` does: `stepUpLabel` names the ▼
	 * control under the reel (the next, larger value) and `stepDownLabel` the ▲ control above it.
	 */
	stepUpLabel: string;
	stepDownLabel: string;
	items: TumblerItem[];
	/** Index of the selected item within {@link items}. */
	index: number;
	/** `aria-valuenow` — the number PRINTED on the centre cell, not the internal value. */
	valueNow: number;
	valueMin: number;
	valueMax: number;
	/**
	 * `aria-valuetext`, when the printed label is not the whole fact (default: the label).
	 *
	 * A 12-hour hour reel prints `05` twice a day; only "5 PM" says which of the two is selected.
	 */
	valueText?: string;
	/** Numeric columns take digits; a word column takes its first letter. */
	numeric: boolean;
	/**
	 * Resolve a typed entry to an index into {@link items}, or `-1` while it names nothing yet — in
	 * place of the plain label match ({@link resolveTyped}).
	 *
	 * For a reel whose labels repeat, where the label alone cannot say which cell is meant: the 12-hour
	 * hour reel passes one that resolves inside the half the reader is typing into.
	 */
	resolveEntry?: (text: string) => number;
	/**
	 * Whether the drum turns past its last cell back to its first (default `true`). A clock wraps,
	 * since 59 is followed by 00. A run of years does not: past the newest offered year the reel stops,
	 * its ▲ control disables, and the cells beyond the end render empty.
	 */
	wrap?: boolean;
	/**
	 * Characters the centre cell holds and a typed entry is read to (default `2`): `4` for a year.
	 * It is also the input's `size`, which is what keeps the column only as wide as its values.
	 */
	width?: number;
	disabled?: boolean;
	readOnly?: boolean;
	describedBy?: string;
	invalid?: boolean;
	onPick: (item: TumblerItem) => void;
}

/** Live state of one pointer drag. Held in a ref: none of it may cause a render on its own. */
interface DragState {
	pointerId: number;
	startY: number;
	/** Cell height measured at press. Captured once so a re-render mid-drag cannot change the scale. */
	itemH: number;
	/** Selected index at press — every subsequent position is `base + steps`, never incremental. */
	baseIndex: number;
	/** Whether travel has passed {@link DRAG_THRESHOLD_PX}; below it the press is still a click. */
	active: boolean;
	steps: number;
	lastY: number;
	lastT: number;
	prevY: number;
	prevT: number;
}

/**
 * One reel of the tumbler: a `role="spinbutton"` whose centre cell is a real text input, so the
 * column that can be dragged, spun and stepped is the same element that can be TYPED into — rather
 * than a display with a hidden input beside it that has to be kept in agreement.
 *
 * The faded neighbours are `aria-hidden`: they are an affordance telling the eye which way the drum
 * turns, not content. A screen-reader listener gets the value once, from the spinbutton.
 *
 * The reel is drawn twice, and only one copy is content. The BASE reel is the drum in its resting
 * inks, wholly `aria-hidden`. The LENS is a three-cell copy inside the solid selection band, clipped
 * to it and inked `--on-primary`, and its centre cell is the spinbutton. Both copies take the same
 * `--tmb-drag`, so a glyph is light exactly where it sits over the band and dark everywhere else —
 * one static fill under one moving reel could only colour a cell by which cell it is, and mid-drag
 * the value would slide out of the band still white while its neighbour slid in grey on the brand.
 */
export function TumblerColumn(props: TumblerColumnProps): JSX.Element {
	const {
		id,
		label,
		stepUpLabel,
		stepDownLabel,
		items,
		index,
		valueNow,
		valueMin,
		valueMax,
		valueText,
		numeric,
		resolveEntry,
		wrap = true,
		width = 2,
		disabled,
		readOnly,
		describedBy,
		invalid,
		onPick,
	} = props;

	const viewportRef = useRef<HTMLDivElement>(null);
	const reelRef = useRef<HTMLDivElement>(null);
	const drag = useRef<DragState | null>(null);
	const wheelAcc = useRef(0);

	/**
	 * The sub-cell drag offset and the "a finger is down" flag.
	 *
	 * Signals rather than state because they are written from a raw pointer handler on every move;
	 * and the offset is DECORATION ONLY — the selected cell is chosen by `index`, which is layout, so
	 * a frozen animation clock leaves the reel resting in exactly the right place with this at zero.
	 */
	const residual = useRef(signal(0)).current;
	const dragging = useRef(signal(false)).current;

	const len = items.length;
	const current = items[index] ?? items[0];

	// #region Movement
	/** The index a requested position lands on: around the drum, or held at its ends. */
	const landAt = (next: number): number =>
		wrap ? wrapIndex(next, len) : Math.min(len - 1, Math.max(0, Math.trunc(next)));

	const pickAt = (next: number) => {
		if (disabled || readOnly || len === 0) return;
		const item = items[landAt(next)];
		if (item) onPick(item);
	};
	const move = (delta: number) => pickAt(index + delta);

	/**
	 * The live `move` closure, for the non-passive wheel listener.
	 *
	 * That listener is bound once per enablement rather than on every render — re-adding a
	 * `{ passive: false }` listener each time a cell changes would mean adding and removing one on
	 * every notch of the wheel. Going through a ref is what keeps the handler current without making
	 * `index` a dependency of the binding.
	 */
	const moveRef = useRef(move);
	moveRef.current = move;

	const cellHeight = (): number => {
		const cell = reelRef.current?.firstElementChild as HTMLElement | null;
		return cell ? cell.getBoundingClientRect().height : 0;
	};
	// #endregion

	// #region Pointer drag
	const onPointerDown = (e: TargetedPointerEvent<HTMLDivElement>) => {
		if (disabled || readOnly || len === 0) return;
		const itemH = cellHeight();
		// An unmeasured cell means the reel is not laid out. Substituting a pixel guess would make the
		// same gesture mean different numbers of steps in different states, so the drag simply does not
		// start; the arrows, wheel, keyboard and typed entry all still work.
		if (!(itemH > 0)) return;
		drag.current = {
			pointerId: e.pointerId,
			startY: e.clientY,
			itemH,
			baseIndex: index,
			active: false,
			steps: 0,
			lastY: e.clientY,
			lastT: e.timeStamp,
			prevY: e.clientY,
			prevT: e.timeStamp,
		};
	};

	const onPointerMove = (e: TargetedPointerEvent<HTMLDivElement>) => {
		const d = drag.current;
		if (!d || d.pointerId !== e.pointerId) return;
		const dy = e.clientY - d.startY;

		if (!d.active) {
			// Below the threshold this is still a click, and a click is how the centre cell is focused
			// for typing. Promote to a drag only once the reader has clearly meant one.
			if (Math.abs(dy) < DRAG_THRESHOLD_PX) return;
			try {
				e.currentTarget.setPointerCapture(e.pointerId);
			} catch {
				// `setPointerCapture` throws NotFoundError when the pointer is already gone, and in Preact
				// this is a native listener, so an uncaught throw would abort the rest of the handler.
				//
				// Capture is NOT an optimisation here, so this abandons rather than carrying on: without
				// it a release outside the reel is delivered to whatever is under the pointer, `endDrag`
				// never runs, and the drag is stranded — `dragging` stuck on and the reel frozen at its
				// last sub-cell offset. The pointer is already gone in this case anyway.
				drag.current = null;
				dragging.value = false;
				residual.value = 0;
				return;
			}
			d.active = true;
			dragging.value = true;
		}

		d.prevY = d.lastY;
		d.prevT = d.lastT;
		d.lastY = e.clientY;
		d.lastT = e.timeStamp;

		const steps = dragSteps(dy, d.itemH);
		residual.value = dragResidual(dy, d.itemH, steps);
		if (steps !== d.steps) {
			d.steps = steps;
			pickAt(d.baseIndex + steps);
		}
	};

	const endDrag = (e: TargetedPointerEvent<HTMLDivElement>) => {
		const d = drag.current;
		drag.current = null;
		if (!d || !d.active) return;
		if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
			try {
				e.currentTarget.releasePointerCapture(e.pointerId);
			} catch {
				// Same NotFoundError window as capture — releasing a capture that is already gone must not
				// abort the flick and the reset below.
			}
		}

		// The flick is resolved to a whole number of cells HERE, from the velocity of the last two
		// samples, and committed in the same tick. There is no coasting animation to sample and nothing
		// to cancel, so a hidden tab lands on the same value as a visible one.
		//
		// The samples are only evidence of a THROW if the pointer was still moving when it left. A
		// reader who drags to a value, pauses to read it and then lifts produces a stale pair from
		// whenever they stopped — and flinging them past the value they had deliberately settled on is
		// the opposite of what they asked for. So the last sample has to be recent relative to the
		// release itself, which `e.timeStamp` measures on the same clock the samples were taken with.
		const sinceLastSample = e.timeStamp - d.lastT;
		const dt = d.lastT - d.prevT;
		const moving = sinceLastSample <= FLICK_STALE_MS;
		const flick = moving && dt > 0 ? flickSteps((d.lastY - d.prevY) / dt, d.itemH) : 0;
		if (flick !== 0) pickAt(index + flick);

		residual.value = 0;
		dragging.value = false;
	};
	// #endregion

	// #region Wheel
	useEffect(() => {
		const el = viewportRef.current;
		if (!el || disabled || readOnly) return;
		const onWheel = (e: WheelEvent) => {
			const itemH = cellHeight();
			if (!(itemH > 0)) return;
			// Non-passive so this can hold: without it the page scrolls behind an open picker while the
			// reader is trying to set a time.
			e.preventDefault();
			wheelAcc.current += wheelDeltaPx(e.deltaY, e.deltaMode, itemH);
			const steps = Math.trunc(wheelAcc.current / itemH);
			if (steps !== 0) {
				wheelAcc.current -= steps * itemH;
				// Scrolling DOWN moves the viewport down the list, so it reaches later values — the
				// opposite sign to a drag, which moves the drum itself. Both match the physical metaphor.
				moveRef.current(steps);
			}
		};
		el.addEventListener("wheel", onWheel, { passive: false });
		return () => el.removeEventListener("wheel", onWheel);
	}, [disabled, readOnly]);
	// #endregion

	// #region Typed entry
	/**
	 * What the reader has typed so far, or `null` when the cell is showing the committed label.
	 *
	 * A buffer is needed because a partial entry is often not yet a value: on a 12-hour reel `0` names
	 * no hour, and refusing the keystroke would make `09` untypeable.
	 */
	const draft = useRef(signal<string | null>(null)).current;

	/** The index a typed entry names: the column's own resolver when it has one, else the label. */
	const resolveText = (text: string): number =>
		resolveEntry ? resolveEntry(text) : resolveTyped(items, text, numeric, width);

	const onInput = (e: TargetedEvent<HTMLInputElement>) => {
		const text = e.currentTarget.value;
		draft.value = text;
		const found = resolveText(text);
		if (found >= 0) pickAt(found);
	};

	const commitDraft = () => {
		const text = draft.value;
		if (text !== null) {
			const found = resolveText(text);
			if (found >= 0) pickAt(found);
		}
		draft.value = null;
	};

	const onKeyDown = (e: TargetedKeyboardEvent<HTMLInputElement>) => {
		if (disabled || readOnly) return;
		switch (e.key) {
			case "ArrowUp":
				e.preventDefault();
				move(1);
				break;
			case "ArrowDown":
				e.preventDefault();
				move(-1);
				break;
			case "PageUp":
				e.preventDefault();
				move(quarterTurn(len));
				break;
			case "PageDown":
				e.preventDefault();
				move(-quarterTurn(len));
				break;
			case "Home":
				e.preventDefault();
				pickAt(0);
				break;
			case "End":
				e.preventDefault();
				pickAt(len - 1);
				break;
			case "Enter":
				e.preventDefault();
				commitDraft();
				break;
			default:
				return;
		}
		draft.value = null;
	};
	// #endregion

	const stepDisabled = disabled || readOnly || len < 2;
	// A reel that does not wrap stops at its ends, so the control that would push past one is off.
	const prevDisabled = stepDisabled || (!wrap && index <= 0);
	const nextDisabled = stepDisabled || (!wrap && index >= len - 1);

	/** The label printed `k` cells from the selected one: around the drum, or blank past its ends. */
	const labelAt = (k: number): string => {
		const at = index + k;
		const item = wrap ? items[wrapIndex(at, len)] : items[at];
		return item?.label ?? "";
	};
	const reelClass = cx("ui-tumbler__reel", dragging.value && "ui-tumbler__reel--dragging");

	return (
		<div class="ui-tumbler__col">
			{
				/*
				 * The controls point at their target: the reel ascends downward, so the top one brings the
				 * smaller neighbour ABOVE the centre into it (the previous value) and the bottom one the
				 * larger neighbour below (the next) — the way the wheel and scroll already turn it (Decision
				 * #415: forward on scroll-down). Each takes the matching accessible name, so the top control
				 * reads "Decrease hours" ⁄ "Previous year". The keys keep the spinbutton convention
				 * (ArrowUp increases), which is what a screen reader announces for `role="spinbutton"`.
				 *
				 * `tabIndex={-1}`, like a native spinner's buttons: Tab moves between COLUMNS, and the same
				 * function is on the focused column's Up/Down keys, so putting these in the tab order would
				 * triple its length without adding a capability.
				 */
			}
			<button
				type="button"
				class="ui-tumbler__step"
				aria-label={stepDownLabel}
				tabIndex={-1}
				disabled={prevDisabled}
				onClick={() => move(-1)}
			>
				<Icon name="chevron-up" />
			</button>

			<div
				ref={viewportRef}
				class="ui-tumbler__viewport"
				// On the viewport rather than on a reel, so the base reel and the lens inherit ONE offset
				// and can never be a frame apart.
				style={styleVars({ "--tmb-drag": `${residual.value}px` })}
				onPointerDown={onPointerDown}
				onPointerMove={onPointerMove}
				onPointerUp={endDrag}
				onPointerCancel={endDrag}
			>
				<div ref={reelRef} class={reelClass} aria-hidden="true">
					{REEL_OFFSETS.map((k) => (
						<span
							key={k}
							class={cx("ui-tumbler__cell", k !== 0 && "ui-tumbler__cell--ghost")}
							data-depth={Math.abs(k)}
						>
							{
								/*
								 * The centre's resting copy sits under the band's opaque fill and shows only
								 * the part of the value a drag carries outside it. Out of flow, as the input
								 * is, so it adds nothing to the column's width.
								 */
							}
							{k === 0 ? <span class="ui-tumbler__face">{labelAt(0)}</span> : labelAt(k)}
						</span>
					))}
				</div>

				<div class="ui-tumbler__band">
					<div class={cx(reelClass, "ui-tumbler__reel--lens")}>
						{LENS_OFFSETS.map((k) => (
							<span
								key={k}
								class={cx("ui-tumbler__cell", k !== 0 && "ui-tumbler__cell--ghost")}
								data-depth={Math.abs(k)}
								aria-hidden={k === 0 ? undefined : "true"}
							>
								{k === 0
									? (
										<input
											id={id}
											type="text"
											class="ui-tumbler__value"
											role="spinbutton"
											inputMode={numeric ? "numeric" : undefined}
											autocomplete="off"
											maxLength={width}
											// Load-bearing, and measured: an `<input>` defaults to `size="20"`, and a
											// percentage `inline-size` contributes nothing during intrinsic sizing, so
											// the centre cell's max-content was 20 characters. The reel is a column
											// flex container, so that width stretched every cell — a two-digit drum
											// measured 291px per cell and 600px overall. Two, because two is what the
											// column can ever hold.
											size={width}
											value={draft.value ?? current?.label ?? ""}
											aria-label={label}
											aria-describedby={describedBy}
											aria-valuenow={valueNow}
											aria-valuemin={valueMin}
											aria-valuemax={valueMax}
											// The printed label by default, so what is announced and what is on screen
											// are the same string; a column whose label is not the whole fact supplies
											// `valueText` instead ("5 PM" for a 12-hour `05`).
											aria-valuetext={valueText ?? current?.label ?? ""}
											aria-disabled={disabled || undefined}
											aria-readonly={readOnly || undefined}
											aria-invalid={invalid || undefined}
											disabled={disabled}
											readOnly={readOnly}
											onInput={onInput}
											onKeyDown={onKeyDown}
											onBlur={commitDraft}
										/>
									)
									: labelAt(k)}
							</span>
						))}
					</div>
				</div>
			</div>

			<button
				type="button"
				class="ui-tumbler__step"
				aria-label={stepUpLabel}
				tabIndex={-1}
				disabled={nextDisabled}
				onClick={() => move(1)}
			>
				<Icon name="chevron-down" />
			</button>
		</div>
	);
}

// #endregion
