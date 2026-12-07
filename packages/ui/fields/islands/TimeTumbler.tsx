import type { JSX } from "preact";
import { useEffect, useMemo } from "preact/hooks";
import "../styles/time-tumbler.css";
import { cx } from "../../core/cx.ts";
import { useControllable } from "../hooks/useControllable.ts";
import { useId } from "../hooks/useId.ts";
import { ariaInvalid } from "../core/field.ts";
import { clampToRange, MINUTES_PER_DAY } from "../core/datetime.ts";
import {
	DEFAULT_MINUTE_STEP,
	hourItems,
	type Meridiem,
	meridiemItems,
	minuteItems,
	nearestIndex,
	resolveMinutes,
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
	/** Render a 12-hour clock with an AM/PM column. The bound value stays minutes past midnight. */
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

/**
 * TimeTumbler — a drum-roll time picker: two vertical reels (three with `hour12`) drawn as a
 * combination lock, with the selected value large in the centre and its neighbours faded above and
 * below.
 *
 * Every way of turning a drum is wired: pointer drag and touch swipe with a velocity flick on
 * release, wheel and trackpad, the ▲/▼ controls, the keyboard (Up/Down, PageUp/PageDown a quarter
 * turn, Home/End the ends of the reel), and direct numeric entry into the centre cell. Each column
 * is a `role="spinbutton"` carrying full `aria-value*` state and its own name; the faded neighbours
 * are `aria-hidden`, because they are an affordance rather than content.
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

	const meridiems = useMemo(() => (hour12 ? meridiemItems(lo, hi) : []), [hour12, lo, hi]);
	const meridiemIdx = hour12
		? Math.max(0, meridiems.findIndex((m) => m.value === (hour < 12 ? 0 : 1)))
		: 0;
	const meridiem = (hour12 ? meridiems[meridiemIdx]?.value ?? 0 : 0) as Meridiem;

	const hours = useMemo(
		() => hourItems(hour12, meridiem, lo, hi),
		[hour12, meridiem, lo, hi],
	);
	const hourIdx = Math.max(0, nearestIndex(hours, hour));
	const effectiveHour = hours[hourIdx]?.value ?? hour;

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
	const pickMeridiem = (item: TumblerItem) => {
		const half = item.value as Meridiem;
		const offered = hourItems(true, half, lo, hi);
		const idx = nearestIndex(offered, (effectiveHour % 12) + half * 12);
		commit(offered[idx]?.value ?? effectiveHour, minute);
	};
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
				numeric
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
				<TumblerColumn
					id={`${rootId}-a`}
					label="AM/PM"
					stepUpLabel="Next, AM or PM"
					stepDownLabel="Previous, AM or PM"
					items={meridiems}
					index={meridiemIdx}
					// The only honest `aria-valuenow` a two-word reel has is its position; `aria-valuetext`
					// carries the fact, which is exactly the case that attribute exists for.
					valueNow={meridiemIdx}
					valueMin={0}
					valueMax={Math.max(0, meridiems.length - 1)}
					numeric={false}
					disabled={disabled}
					readOnly={readOnly}
					describedBy={describedBy}
					invalid={ariaInvalid(status)}
					onPick={pickMeridiem}
				/>
			)}
		</div>
	);
}
