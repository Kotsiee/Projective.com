import type { JSX, RefObject, TargetedEvent, TargetedKeyboardEvent } from "preact";
import { useMemo, useRef } from "preact/hooks";
import { signal } from "@preact/signals";
import "../styles/field.css";
import "../styles/month-picker.css";
import { cx } from "../../core/cx.ts";
import { styleVars } from "../../core/style.ts";
import { useControllable } from "../hooks/useControllable.ts";
import { useId } from "../hooks/useId.ts";
import { useFloating } from "../hooks/useFloating.ts";
import { useDismiss } from "../hooks/useDismiss.ts";
import { useOverlayStack } from "../../hooks/useOverlayStack.ts";
import { BodyPortal } from "../../overlay/components/BodyPortal.tsx";
import { ariaInvalid, fieldModifiers } from "../core/field.ts";
import { MONTH_NAMES } from "../core/datetime.ts";
import {
	clampMonthParts,
	formatMonthValue,
	type MonthParts,
	MONTH_SHORT_NAMES,
	monthAllowed,
	parseMonthText,
	parseMonthValue,
	resolveBound,
	toMonthValue,
	yearsBetween,
} from "../core/month-value.ts";
import type { TumblerItem } from "../core/tumbler.ts";
import { TumblerColumn } from "../components/TumblerColumn.tsx";
import { Icon } from "../../icons/mod.ts";
import type { BaseFieldProps, Bindable, FieldVariant, ValueChange } from "../types/mod.ts";

// #region Props

/** Props for {@link MonthPicker}. */
export interface MonthPickerProps extends BaseFieldProps {
	/**
	 * Bound value: an ISO month (`"2019-03"`), a year whose month was never recorded (`"2019"`), or
	 * `""`. Raw (uncontrolled) or a `Signal` (controlled). See `core/month-value.ts`.
	 */
	value?: Bindable<string>;
	/** Fired with the committed value: on a month pick, a year turn, or a typed entry on Enter/blur. */
	onValueChange?: ValueChange<string>;
	/** Shown while empty — an example reads best (`"Mar 2019"`). */
	placeholder?: string;
	/**
	 * Earliest month offered, inclusive: `"YYYY-MM"`, or `"YYYY"` for that year's January. Defaults to
	 * a hundred years back. Months before it are disabled and years before it are not on the reel.
	 */
	min?: string;
	/**
	 * Latest month offered, inclusive: `"YYYY-MM"`, or `"YYYY"` for that year's December. Defaults to
	 * ten years ahead. A start date on a career history passes this month, so the future is refused.
	 */
	max?: string;
	/** Surface treatment (§ FieldVariant). */
	variant?: FieldVariant;
	class?: string;
}

// #endregion

const GRID_COLUMNS = 3;

/**
 * MonthPicker — a month-and-year field: a text box that takes a typed month (`Mar 2019`,
 * `03/2019`, `2019-03`), and, when clicked, a popover with the twelve months as a grid on the left
 * and the year as a drum on the right, the reel {@link TimeTumbler} turns.
 *
 * Picking a month commits it with the year on the reel and closes. Turning the reel moves the year
 * of a value already chosen, keeping its month, and with no value yet it only chooses which year a
 * month pick lands in. Typed text is committed on Enter or blur; text that names no month leaves the
 * committed value alone, and an emptied box clears it.
 *
 * `min`/`max` narrow what is offered: the reel holds only the years in range and stops at its ends,
 * and a month outside the bounds in the year on the reel is disabled. A value that arrives outside
 * them is pulled in on the next commit, never silently rewritten while the reader only looks.
 *
 * Keyboard: ArrowDown or Alt+ArrowDown in the box opens the popover on the months. Arrows move
 * around the grid (Up/Down a row of three), Home/End go to January/December, Enter or Space picks,
 * Tab moves to the year reel, and Escape closes and returns to the box. The popover is a
 * non-modal `role="dialog"` projected to `document.body`, positioned and dismissed by the same
 * hooks as {@link DatePicker}'s panel. Signal-first via `useControllable`.
 */
export function MonthPicker(props: MonthPickerProps): JSX.Element {
	const {
		value,
		onValueChange,
		placeholder,
		min,
		max,
		variant = "outlined",
		fluid,
		size = "md",
		status = "default",
		id,
		name,
		disabled,
		readOnly,
		required,
		class: className,
		"aria-label": ariaLabel,
		"aria-describedby": ariaDescribedby,
	} = props;

	const ctrl = useControllable<string>(value, "", onValueChange);
	const rootId = useId(id, "monthpicker");
	const panelId = `${rootId}-panel`;

	// #region Bounds and domain
	const thisYear = new Date().getFullYear();
	const minBound = useMemo(
		() => resolveBound(min, "min") ?? { year: thisYear - 100, month: 1 },
		[min, thisYear],
	);
	const maxBound = useMemo(
		() => resolveBound(max, "max") ?? { year: thisYear + 10, month: 12 },
		[max, thisYear],
	);
	const yearItems = useMemo<TumblerItem[]>(
		() => yearsBetween(minBound, maxBound).map((y) => ({ value: y, label: String(y) })),
		[minBound, maxBound],
	);
	// #endregion

	// #region Local UI state
	const committed = parseMonthValue(ctrl.signal.value);
	const open = useRef(signal(false)).current;
	/** The year on the reel, which is the year a month pick lands in. */
	const viewYear = useRef(signal(committed?.year ?? thisYear)).current;
	/** The grid cell holding the roving tab stop, 1–12. */
	const activeMonth = useRef(signal(committed?.month ?? 1)).current;
	/** What is typed but not yet committed, or `null` while the box shows the committed value. */
	const draft = useRef(signal<string | null>(null)).current;

	const triggerRef = useRef<HTMLDivElement>(null);
	const inputRef = useRef<HTMLInputElement>(null);
	const panelRef = useRef<HTMLDivElement>(null);
	// #endregion

	// #region Overlay positioning + dismissal
	const stack = useOverlayStack({ active: open.value, layer: "popover" });
	const floating = useFloating({
		open: open.value,
		triggerRef: triggerRef as RefObject<HTMLElement | null>,
		panelRef: panelRef as RefObject<HTMLElement | null>,
		placement: "bottom-start",
		matchWidth: false,
	});
	useDismiss({
		open: open.value,
		onDismiss: () => close(true),
		panelRef: panelRef as RefObject<HTMLElement | null>,
		triggerRef: triggerRef as RefObject<HTMLElement | null>,
		enabled: stack.isTop,
	});
	// #endregion

	// #region Commits
	const commit = (parts: MonthParts | null) => {
		if (disabled || readOnly) return;
		const next = parts ? clampMonthParts(parts, minBound, maxBound) : null;
		const v = toMonthValue(next);
		if (v !== ctrl.signal.peek()) ctrl.set(v);
		if (next) {
			viewYear.value = next.year;
			if (next.month !== null) activeMonth.value = next.month;
		}
	};

	/** Commit what is typed, if it names a month; otherwise put the committed value back. */
	const commitDraft = () => {
		const text = draft.peek();
		draft.value = null;
		if (text === null) return;
		const parsed = parseMonthText(text);
		if (parsed !== undefined) commit(parsed);
	};

	const focusInput = () => inputRef.current?.focus();

	function close(returnFocus: boolean) {
		if (!open.peek()) return;
		open.value = false;
		const active = panelRef.current?.ownerDocument.activeElement;
		if (returnFocus && active && panelRef.current?.contains(active)) focusInput();
	}

	const openPanel = (focusGrid: boolean) => {
		if (disabled || readOnly) return;
		const current = parseMonthValue(ctrl.signal.peek());
		const seedYear = current?.year ?? Math.min(Math.max(thisYear, minBound.year), maxBound.year);
		viewYear.value = seedYear;
		activeMonth.value = current?.month ?? activeMonth.peek();
		open.value = true;
		if (focusGrid) focusMonthSoon();
	};

	/** Focus the active month once the portalled panel exists. One task, like DatePicker's grid. */
	const focusMonthSoon = () => {
		setTimeout(() => {
			const cell = panelRef.current?.querySelector<HTMLButtonElement>(
				`[data-month="${activeMonth.peek()}"]`,
			);
			cell?.focus();
		}, 0);
	};

	const pickMonth = (month: number) => {
		if (!monthAllowed(viewYear.peek(), month, minBound, maxBound)) return;
		draft.value = null;
		commit({ year: viewYear.peek(), month });
		close(false);
		focusInput();
	};

	const pickYear = (item: TumblerItem) => {
		viewYear.value = item.value;
		// The reel edits the year of a value already chosen. With nothing chosen yet it only says
		// which year the next month pick lands in, so turning it never invents a value.
		const current = parseMonthValue(ctrl.signal.peek());
		if (current) commit({ year: item.value, month: current.month });
	};
	// #endregion

	// #region Keyboard
	const onInputKeyDown = (e: TargetedKeyboardEvent<HTMLInputElement>) => {
		if (e.ctrlKey || e.metaKey) return;
		if (e.key === "ArrowDown") {
			e.preventDefault();
			if (!open.peek()) openPanel(true);
			else focusMonthSoon();
		} else if (e.key === "Enter") {
			e.preventDefault();
			commitDraft();
			close(false);
		} else if (e.key === "Escape" && draft.peek() !== null) {
			// The first Escape abandons the typing; the panel's own Escape layer closes it after.
			draft.value = null;
		}
	};

	const onGridKeyDown = (e: TargetedKeyboardEvent<HTMLDivElement>) => {
		const deltas: Record<string, number> = {
			ArrowLeft: -1,
			ArrowRight: 1,
			ArrowUp: -GRID_COLUMNS,
			ArrowDown: GRID_COLUMNS,
		};
		let next: number | null = null;
		if (e.key in deltas) next = activeMonth.peek() + deltas[e.key];
		else if (e.key === "Home") next = 1;
		else if (e.key === "End") next = 12;
		if (next === null) return;
		e.preventDefault();
		activeMonth.value = Math.min(12, Math.max(1, next));
		focusMonthSoon();
	};
	// #endregion

	// #region Typing and focus
	/** Hold the typed text, and preview it on the panel as soon as it parses. */
	const onInput = (e: TargetedEvent<HTMLInputElement>) => {
		const text = e.currentTarget.value;
		draft.value = text;
		const parsed = parseMonthText(text);
		if (!parsed) return;
		const held = clampMonthParts(parsed, minBound, maxBound);
		viewYear.value = held.year;
		if (held.month !== null) activeMonth.value = held.month;
	};

	/**
	 * Close once focus has left both the box and the panel: Tab out of the box, or out of the reel.
	 * Deferred one task so the next element has focus before it is checked. Focus landing on `body`
	 * is not a departure: a browser that does not focus a clicked button reports exactly that while a
	 * month is being picked.
	 */
	const onFocusLeave = () => {
		setTimeout(() => {
			if (!open.peek()) return;
			const doc = inputRef.current?.ownerDocument;
			const active = doc?.activeElement;
			if (!active || active === doc.body) return;
			if (triggerRef.current?.contains(active) || panelRef.current?.contains(active)) return;
			open.value = false;
		}, 0);
	};
	// #endregion

	const shown = draft.value ?? formatMonthValue(ctrl.signal.value);
	const reelYear = viewYear.value;
	const yearIdx = Math.max(0, yearItems.findIndex((y) => y.value === reelYear));
	const selectedMonth = committed && committed.year === reelYear ? committed.month : null;

	return (
		<div class={cx("ui-monthpicker", fluid && "ui-monthpicker--fluid", className)}>
			<div
				ref={triggerRef}
				class={cx(
					"ui-field",
					"ui-monthpicker__trigger",
					...fieldModifiers("ui-field", {
						size,
						variant,
						status,
						fluid,
						disabled,
						readOnly,
						open: open.value,
					}),
				)}
			>
				<input
					ref={inputRef}
					id={rootId}
					type="text"
					class="ui-field__input ui-monthpicker__entry"
					value={shown}
					placeholder={placeholder}
					autocomplete="off"
					spellcheck={false}
					disabled={disabled}
					readOnly={readOnly}
					required={required}
					role="combobox"
					aria-haspopup="dialog"
					aria-expanded={open.value}
					aria-controls={panelId}
					aria-autocomplete="none"
					aria-label={ariaLabel}
					aria-describedby={ariaDescribedby}
					aria-invalid={ariaInvalid(status)}
					aria-required={required || undefined}
					onClick={() => {
						if (!open.peek()) openPanel(false);
					}}
					onInput={onInput}
					onKeyDown={onInputKeyDown}
					onBlur={() => {
						commitDraft();
						onFocusLeave();
					}}
				/>
				<button
					type="button"
					class="ui-monthpicker__icon"
					aria-label="Choose month and year"
					aria-haspopup="dialog"
					aria-expanded={open.value}
					aria-controls={panelId}
					disabled={disabled || readOnly}
					tabIndex={-1}
					onClick={() => {
						if (open.peek()) close(false);
						else openPanel(true);
					}}
				>
					<Icon name="calendar" />
				</button>
			</div>

			{name !== undefined && <input type="hidden" name={name} value={ctrl.signal.value} />}

			{open.value && (
				<BodyPortal>
					<div
						id={panelId}
						ref={panelRef}
						class="ui-monthpicker__panel ui-menu-surface"
						role="dialog"
						aria-modal="false"
						aria-label={ariaLabel ?? "Choose month and year"}
						onFocusOut={onFocusLeave}
						style={styleVars({
							"--float-top": floating ? `${floating.top}px` : undefined,
							"--float-left": floating ? `${floating.left}px` : undefined,
							"--z-portal": String(stack.zIndex),
						})}
					>
						<div
							class="ui-monthpicker__months"
							role="group"
							aria-label={`Month in ${reelYear}`}
							onKeyDown={onGridKeyDown}
						>
							{MONTH_SHORT_NAMES.map((label, i) => {
								const month = i + 1;
								const allowed = monthAllowed(reelYear, month, minBound, maxBound);
								const selected = selectedMonth === month;
								return (
									<button
										key={month}
										type="button"
										class={cx(
											"ui-monthpicker__month",
											selected && "ui-monthpicker__month--selected",
										)}
										data-month={month}
										tabIndex={activeMonth.value === month ? 0 : -1}
										aria-label={`${MONTH_NAMES[i]} ${reelYear}`}
										aria-pressed={selected}
										disabled={!allowed}
										onClick={() => pickMonth(month)}
										onFocus={() => (activeMonth.value = month)}
									>
										{label}
									</button>
								);
							})}
						</div>

						<div class="ui-monthpicker__years ui-tumbler ui-tumbler--size-sm">
							<TumblerColumn
								id={`${rootId}-year`}
								label="Year"
								stepUpLabel="Next year"
								stepDownLabel="Previous year"
								items={yearItems}
								index={yearIdx}
								valueNow={reelYear}
								valueMin={yearItems[0]?.value ?? reelYear}
								valueMax={yearItems[yearItems.length - 1]?.value ?? reelYear}
								numeric
								wrap={false}
								width={4}
								disabled={disabled}
								readOnly={readOnly}
								onPick={pickYear}
							/>
						</div>
					</div>
				</BodyPortal>
			)}
		</div>
	);
}
