import type { JSX, TargetedKeyboardEvent } from "preact";
import { useEffect, useMemo, useRef } from "preact/hooks";
import "../styles/time-tumbler.css";
import { cx } from "../../core/cx.ts";
import { useControllable } from "../hooks/useControllable.ts";
import { useId } from "../hooks/useId.ts";
import { ariaInvalid } from "../core/field.ts";
import { clampToRange, MINUTES_PER_DAY } from "../core/datetime.ts";
import {
	DEFAULT_MINUTE_STEP,
	halfOf,
	hourInHalf,
	hourReel,
	hourValueText,
	type Meridiem,
	meridiemItems,
	minuteItems,
	nearestIndex,
	resolveMinutes,
	resolveTypedHour,
	type TumblerItem,
} from "../core/tumbler.ts";
import type { BaseFieldProps, Bindable, ValueChange } from "../types/mod.ts";
import { TumblerColumn } from "../components/TumblerColumn.tsx";

// #region Props

/** Props for {@link TimeTumbler}. */
export interface TimeTumblerProps extends Omit<BaseFieldProps, "fluid"> {
	/**
	 * Bound value — MINUTES SINCE LOCAL MIDNIGHT (0–1439). Raw (uncontrolled) or a `Signal`
	 * (controlled).
	 *
	 * A minute count rather than a `Date` on purpose: a time of day is not an instant, and binding
	 * one to a `Date` forces every consumer to carry a calendar day it does not have and to answer
	 * DST questions it cannot. {@link DateTimePicker} is the component that owns a day, and it is the
	 * one that converts.
	 */
	value?: Bindable<number>;
	/** Fired whenever the committed time changes. */
	onValueChange?: ValueChange<number>;
	/**
	 * Render a 12-hour clock with an AM/PM switch beside the reels. The bound value stays minutes
	 * past midnight.
	 */
	hour12?: boolean;
	/**
	 * Minute granularity (default `5`).
	 *
	 * Five, not one, because a drum is a *coarse* instrument: a 60-cell minute reel puts every value
	 * behind a long drag or a held arrow key, and every scheduling surface this control was built for
	 * — sessions, discovery calls, stage deadlines — is expressed in five-minute grains. A caller who
	 * genuinely needs the minute passes `minuteStep={1}`, and typing into the centre cell reaches any
	 * offered value at any step. A `min`/`max` that does not sit on the grid is still offered, so a
	 * coarse step can never make the earliest legal time unreachable.
	 */
	minuteStep?: number;
	/** Earliest selectable minute of the day, inclusive (default `0`). */
	minMinutes?: number;
	/** Latest selectable minute of the day, inclusive (default `1439`). */
	maxMinutes?: number;
	class?: string;
}

// #endregion

// #region AM/PM switch

/** The two halves, in the order the switch stacks them. */
const HALVES: ReadonlyArray<{ value: Meridiem; label: string }> = [
	{ value: 0, label: "AM" },
	{ value: 1, label: "PM" },
];

/** Props for {@link MeridiemSwitch}. */
interface MeridiemSwitchProps {
	id: string;
	/** The half the selected hour is in — the switch REPORTS it; the hour reel is what sets it. */
	half: Meridiem;
	/** The halves the window offers ({@link meridiemItems}); the other one renders disabled. */
	offered: readonly TumblerItem[];
	disabled?: boolean;
	readOnly?: boolean;
	describedBy?: string;
	invalid?: boolean;
	onPick: (half: Meridiem) => void;
}

/**
 * The AM/PM switch — two stacked segments beside the minutes reel, the height of the drum.
 *
 * A switch rather than a third reel, because a two-value drum is not a quantity: a reel of two turns
 * one cell and wraps, its ▲/▼ name nothing that goes up, and its spinbutton's `aria-valuenow` can
 * only be an index. Here both halves are visible at once and one press reaches either.
 *
 * A `role="radiogroup"` of two `role="radio"` buttons with a roving tab stop on the checked one.
 * Every arrow moves to the other half AND selects it (with two options, next and previous are the
 * same radio), Home/End reach AM/PM, Space/Enter press the focused one. A half with no legal hour in
 * the window is `disabled`, as {@link SelectButton} disables an unavailable segment: skipped by the
 * arrows, unpressable, still announced. Read-only keeps the stops and the announcement and drops the
 * press.
 *
 * It owns no value. The selected half is derived from the hour, so the reel crossing 11 ↔ 12 moves
 * the switch with nothing to synchronise, and a press is a commit of an HOUR ({@link hourInHalf}).
 */
function MeridiemSwitch(props: MeridiemSwitchProps): JSX.Element {
	const { id, half, offered, disabled, readOnly, describedBy, invalid, onPick } = props;
	const refs = useRef<Array<HTMLButtonElement | null>>([null, null]);

	const available = (h: Meridiem) => offered.some((m) => m.value === h);

	/** Select `h`, moving the tab stop with it when a key asked; an unavailable half is a no-op. */
	const choose = (h: Meridiem, moveFocus: boolean) => {
		if (disabled || readOnly || !available(h)) return;
		if (moveFocus) refs.current[h]?.focus();
		if (h !== half) onPick(h);
	};

	const onKeyDown = (e: TargetedKeyboardEvent<HTMLButtonElement>, h: Meridiem) => {
		switch (e.key) {
			case "ArrowUp":
			case "ArrowDown":
			case "ArrowLeft":
			case "ArrowRight":
				e.preventDefault();
				choose(h === 0 ? 1 : 0, true);
				break;
			case "Home":
				e.preventDefault();
				choose(0, true);
				break;
			case "End":
				e.preventDefault();
				choose(1, true);
				break;
		}
	};

	return (
		<div
			id={id}
			class="ui-tumbler__meridiem"
			role="radiogroup"
			aria-label="AM or PM"
			aria-describedby={describedBy}
			aria-disabled={disabled || undefined}
			aria-readonly={readOnly || undefined}
			aria-invalid={invalid || undefined}
		>
			{HALVES.map(({ value, label }) => {
				const checked = value === half;
				return (
					<button
						key={value}
						ref={(el) => {
							refs.current[value] = el;
						}}
						type="button"
						role="radio"
						class="ui-tumbler__meridiem-option"
						aria-checked={checked}
						tabIndex={checked ? 0 : -1}
						disabled={disabled || !available(value)}
						onClick={() => choose(value, false)}
						onKeyDown={(e) => onKeyDown(e, value)}
					>
						{label}
					</button>
				);
			})}
		</div>
	);
}

// #endregion

/**
 * TimeTumbler — a drum-roll time picker: two vertical reels drawn as a combination lock, with the
 * selected value large in the centre and its neighbours faded above and below, and under `hour12`
 * an AM/PM switch beside them.
 *
 * Every way of turning a drum is wired: pointer drag and touch swipe with a velocity flick on
 * release, wheel and trackpad, the ▲/▼ controls, the keyboard (Up/Down, PageUp/PageDown a quarter
 * turn, Home/End the ends of the reel), and direct numeric entry into the centre cell. Each column
 * is a `role="spinbutton"` carrying full `aria-value*` state and its own name; the faded neighbours
 * are `aria-hidden`, because they are an affordance rather than content. The selected value sits in
 * a solid `--primary` band under `--on-primary` ink.
 *
 * **In 12-hour mode the hour reel is the whole day** ({@link hourReel}): 12, 01 … 11, 12, 01 … 11
 * in 24-hour order, one continuous turn. So 11 AM steps, scrolls, drags or flicks into 12 PM and 11
 * PM into 12 AM — and back — on the reel alone, and the switch only reports the half of the hour it
 * lands on. PageUp/PageDown are six hours; Home/End are the first and last offered hours of the day.
 * A typed hour resolves inside the half on the switch (`3` at 5 PM is 3 PM, `12` there is noon), and
 * the spinbutton's `aria-valuetext` carries the half ("5 PM").
 *
 * **No committed value ever depends on an animation frame.** The selected cell is placed by LAYOUT,
 * a drag's whole cells are committed the moment they are crossed, and a flick is resolved from the
 * release velocity synchronously — so in a background tab, where `requestAnimationFrame` and every
 * CSS transition are frozen, the drum still lands on exactly the value the gesture asked for. The
 * reel's transform carries only the sub-cell remainder, which is decoration.
 *
 * `minMinutes`/`maxMinutes` narrow the reels themselves rather than merely rejecting a bad value
 * afterwards: an hour with no legal minute is not offered, a bounded hour offers only its legal
 * minutes, and a bound that does not sit on the `minuteStep` grid is offered anyway — otherwise a
 * coarse step would make the earliest legal time unreachable. Signal-first via `useControllable`.
 */
export function TimeTumbler(props: TimeTumblerProps): JSX.Element {
	const {
		value,
		onValueChange,
		hour12 = false,
		minuteStep = DEFAULT_MINUTE_STEP,
		minMinutes = 0,
		maxMinutes = MINUTES_PER_DAY - 1,
		id,
		name,
		disabled,
		readOnly,
		required,
		status = "default",
		size = "md",
		class: className,
		"aria-label": ariaLabel,
		"aria-describedby": describedBy,
	} = props;

	const ctrl = useControllable<number>(value, 0, onValueChange);
	const rootId = useId(id, "tumbler");

	// A caller may hand over a reversed pair; ordering them is cheaper than refusing to render.
	const lo = clampToRange(Math.min(minMinutes, maxMinutes), 0, MINUTES_PER_DAY - 1);
	const hi = clampToRange(Math.max(minMinutes, maxMinutes), 0, MINUTES_PER_DAY - 1);

	// Reading `.value` here is what subscribes the component (§C.2 signal-first).
	const bound = ctrl.signal.value;
	const resolved = resolveMinutes(bound, minuteStep, lo, hi, hour12);

	/**
	 * Pull an out-of-range bound value onto a position the reels actually offer.
	 *
	 * Written in an effect rather than during render because a render must not have side effects, and
	 * keyed on both numbers so it settles in one pass and never loops: once `resolved === bound` there
	 * is nothing left to write. It also re-runs when the WINDOW moves, which is the real case — the
	 * day changed under a value that was legal on the previous one.
	 */
	useEffect(() => {
		if (resolved !== bound) ctrl.set(resolved);
	}, [resolved, bound]);

	// #region Column domains
	const hour = Math.floor(resolved / 60);
	const minute = resolved % 60;

	const hours = useMemo(() => hourReel(hour12, lo, hi), [hour12, lo, hi]);
	const hourIdx = Math.max(0, nearestIndex(hours, hour));
	const effectiveHour = hours[hourIdx]?.value ?? hour;
	// Derived, never stored: the half is a fact about the hour, which is what lets the reel flip it.
	const half = halfOf(effectiveHour);
	const halves = useMemo(() => (hour12 ? meridiemItems(lo, hi) : []), [hour12, lo, hi]);

	const minutes = useMemo(
		() => minuteItems(effectiveHour, minuteStep, lo, hi),
		[effectiveHour, minuteStep, lo, hi],
	);
	const minuteIdx = Math.max(0, nearestIndex(minutes, minute));
	// #endregion

	// #region Commits
	/**
	 * Commit an hour with a minute that hour actually offers.
	 *
	 * Spinning the hour to a boundary is exactly where a naive picker goes wrong: keeping 17:45 while
	 * moving to an hour that ends at 17:00 produces a time the caller declared illegal, and the reader
	 * has no way to see that it happened.
	 */
	const commit = (h: number, m: number) => {
		if (disabled || readOnly) return;
		const offered = minuteItems(h, minuteStep, lo, hi);
		const idx = nearestIndex(offered, m);
		ctrl.set(clampToRange(h * 60 + (offered[idx]?.value ?? 0), lo, hi));
	};

	const pickHour = (item: TumblerItem) => commit(item.value, minute);
	const pickMinute = (item: TumblerItem) => commit(effectiveHour, item.value);
	const pickHalf = (to: Meridiem) => commit(hourInHalf(effectiveHour, to, lo, hi), minute);
	/** Typed hours resolve inside the half on the switch; the 24-hour reel's labels are unique. */
	const resolveHourEntry = hour12
		? (text: string) => resolveTypedHour(hours, text, half)
		: undefined;
	// #endregion

	const hourLabels = hours.map((h) => Number(h.label));
	const minuteLabels = minutes.map((m) => Number(m.label));

	return (
		<div
			class={cx(
				"ui-tumbler",
				`ui-tumbler--size-${size}`,
				status !== "default" && `ui-tumbler--${status}`,
				disabled && "ui-tumbler--disabled",
				readOnly && "ui-tumbler--readonly",
				className,
			)}
			role="group"
			aria-label={ariaLabel ?? "Time"}
			aria-describedby={describedBy}
			aria-disabled={disabled || undefined}
			aria-required={required || undefined}
		>
			{name !== undefined && <input type="hidden" name={name} value={String(resolved)} />}

			<TumblerColumn
				id={`${rootId}-h`}
				label="Hours"
				stepUpLabel="Increase hours"
				stepDownLabel="Decrease hours"
				items={hours}
				index={hourIdx}
				valueNow={hourLabels[hourIdx] ?? 0}
				valueMin={hourLabels.length > 0 ? Math.min(...hourLabels) : 0}
				valueMax={hourLabels.length > 0 ? Math.max(...hourLabels) : 0}
				valueText={hour12 && hours.length > 0 ? hourValueText(effectiveHour) : undefined}
				numeric
				resolveEntry={resolveHourEntry}
				disabled={disabled}
				readOnly={readOnly}
				describedBy={describedBy}
				invalid={ariaInvalid(status)}
				onPick={pickHour}
			/>

			<span class="ui-tumbler__sep" aria-hidden="true">:</span>

			<TumblerColumn
				id={`${rootId}-m`}
				label="Minutes"
				stepUpLabel="Increase minutes"
				stepDownLabel="Decrease minutes"
				items={minutes}
				index={minuteIdx}
				valueNow={minuteLabels[minuteIdx] ?? 0}
				valueMin={minuteLabels.length > 0 ? Math.min(...minuteLabels) : 0}
				valueMax={minuteLabels.length > 0 ? Math.max(...minuteLabels) : 0}
				numeric
				disabled={disabled}
				readOnly={readOnly}
				describedBy={describedBy}
				invalid={ariaInvalid(status)}
				onPick={pickMinute}
			/>

			{hour12 && (
				<MeridiemSwitch
					id={`${rootId}-a`}
					half={half}
					offered={halves}
					disabled={disabled}
					readOnly={readOnly}
					describedBy={describedBy}
					invalid={ariaInvalid(status)}
					onPick={pickHalf}
				/>
			)}
		</div>
	);
}
