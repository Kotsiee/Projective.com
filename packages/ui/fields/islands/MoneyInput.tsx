import type {
	FocusEventHandler,
	JSX,
	TargetedEvent,
	TargetedFocusEvent,
	TargetedInputEvent,
	TargetedKeyboardEvent,
} from "preact";
import { useEffect, useMemo, useRef } from "preact/hooks";
import { signal } from "@preact/signals";
import "../styles/field.css";
import "../styles/input.css";
import "../styles/number-input.css";
import "../styles/money-input.css";
import { cx } from "../../core/cx.ts";
import { currencyExponent, displayLocale } from "../../display/core/currency-store.ts";
import { useControllable } from "../hooks/useControllable.ts";
import { useHoldRepeat } from "../hooks/useHoldRepeat.ts";
import { useId } from "../hooks/useId.ts";
import { useScrub } from "../hooks/useScrub.ts";
import { ariaInvalid, fieldModifiers } from "../core/field.ts";
import {
	clampMinor,
	currencyAdornment,
	formatMoneyInput,
	parseMoneyInput,
} from "../core/money-input.ts";
import { scrubDelta, snapToStep } from "../core/number-field.ts";
import { BusyMark, FieldMark } from "../components/field-marks.tsx";
import { Button } from "../components/Button.tsx";
import { Icon } from "../../icons/mod.ts";
import {
	SCREEN_SHARE_AMOUNT_LABEL,
	SCREEN_SHARE_MASK,
	useHoldToReveal,
	useScreenShareActive,
} from "../../utils/core/screen-share.ts";
import type { BaseFieldProps, Bindable, FieldVariant, ValueChange } from "../types/mod.ts";

/**
 * Pixels of slow drag per step: the coarser travel every money `NumberInput` uses (`MONEY_FIELD`), as
 * these amounts run from a two-figure cap to a five-figure limit.
 */
const MONEY_SCRUB_PX = 3;

/** Props for {@link MoneyInput}. */
export interface MoneyInputProps extends BaseFieldProps {
	/** The amount in MINOR units (pence, cents, yen), or `null` for empty. */
	value?: Bindable<number | null>;
	/** Fired with minor units as the reader types (unclamped) and again, clamped, on blur. */
	onValueChange?: ValueChange<number | null>;
	/** ISO 4217 code; decides the decimals and the adornment. */
	currency: string;
	/** Lowest amount in minor units (default 0). */
	min?: number;
	/** Highest amount in minor units. */
	max?: number;
	/**
	 * What one stepper press, arrow or wheel notch moves, in minor units (default: one whole unit of
	 * the currency — 100 for GBP, 1 for JPY). Holding Ctrl (or Cmd) moves one minor unit instead.
	 */
	step?: number;
	/** Locale for separators and grouping (default: the display locale). */
	locale?: string;
	/**
	 * The figure an empty field shows. Defaults to the currency's own zero printed the field's way
	 * (`0.00` for GBP, `0` for JPY) — a money field's placeholder is a number, never a word
	 * (Decision #776). Pass another figure (an inherited rate, a suggested amount) to override.
	 */
	placeholder?: string;
	variant?: FieldVariant;
	onBlur?: FocusEventHandler<HTMLInputElement>;
	class?: string;
}

/**
 * MoneyInput — an amount field that speaks minor units.
 *
 * `inputmode="decimal"` brings up the right keyboard; what is typed is read in the locale (its own
 * group and decimal separators) and emitted as integer minor units, never a float. On blur the amount
 * is clamped to `[min, max]` and re-printed with the locale's grouping and the currency's decimals.
 * The currency mark sits on its locale's side as an adornment the input names in
 * `aria-describedby`, so "100" is announced with what it is 100 of, and the figure sits against it.
 *
 * It carries `NumberInput`'s gesture rig (its CSS and hooks, so the two cannot drift): dragging the
 * currency mark slides the amount on the same accelerated curve, the `−` `+` pair in the trailing slot
 * steps (press once, hold to ramp), ArrowUp/ArrowDown step, and a wheel steps while the box is focused
 * (Ctrl/Cmd + wheel on hover). A step is one whole unit of the currency; Ctrl/Cmd makes every one of
 * those gestures move a single minor unit. Typing is never snapped to the step.
 */
export function MoneyInput(props: MoneyInputProps): JSX.Element {
	const {
		value,
		onValueChange,
		currency,
		min = 0,
		max,
		step: stepProp,
		placeholder,
		variant = "outlined",
		size = "md",
		status = "default",
		fluid,
		id,
		name,
		disabled,
		readOnly,
		loading,
		required,
		class: className,
		"aria-label": ariaLabel,
		"aria-describedby": describedBy,
	} = props;

	const locale = props.locale ?? displayLocale.value;
	const ctrl = useControllable<number | null>(value, null, onValueChange);
	const inputId = useId(id, "money");
	const currencyId = `${inputId}-currency`;
	const editing = useMemo(() => signal<string | null>(null), []);
	const mark = currencyAdornment(currency, locale);
	const minor = ctrl.signal.value;
	const shown = editing.value ?? (minor === null ? "" : formatMoneyInput(minor, currency, locale));
	const hold = useHoldToReveal();
	const obscurable = useScreenShareActive();
	const hidden = obscurable && !hold.revealing;
	const locked = disabled || readOnly;
	const rootRef = useRef<HTMLSpanElement | null>(null);
	const inputRef = useRef<HTMLInputElement | null>(null);

	// #region Gestures
	const exponent = currencyExponent(currency);
	const wholeUnit = 10 ** exponent;
	const step = stepProp !== undefined && stepProp > 0 ? stepProp : wholeUnit;
	/** Ctrl (Windows/Linux) or Cmd (macOS) asks every gesture to move one minor unit. */
	const isFine = (event: { ctrlKey?: boolean; metaKey?: boolean }): boolean =>
		event.ctrlKey === true || event.metaKey === true;
	const unitFor = (fine: boolean): number => (fine ? 1 : step);

	/** A gesture lands on its unit's grid from `min`, inside the bounds. */
	const settleGesture = (n: number, unit: number): number =>
		clampMinor(snapToStep(n, unit, min), min, max);

	/**
	 * Commit a gesture's amount. The draft text is dropped so the box shows the figure the gesture
	 * produced, printed the locale's way, rather than whatever was half-typed before it.
	 */
	const commit = (next: number): boolean => {
		if (next === ctrl.get()) return false;
		editing.value = null;
		ctrl.set(next);
		return true;
	};

	const stepBy = (direction: 1 | -1, fine: boolean): boolean => {
		if (locked) return false;
		const unit = unitFor(fine);
		return commit(settleGesture((ctrl.get() ?? 0) + direction * unit, unit));
	};

	const atMax = max !== undefined && minor !== null && minor >= max;
	const atMin = minor !== null && minor <= min;
	const incHold = useHoldRepeat({ onTick: (e) => stepBy(1, isFine(e)), disabled: locked || atMax });
	const decHold = useHoldRepeat({
		onTick: (e) => stepBy(-1, isFine(e)),
		disabled: locked || atMin,
	});

	// Refs, not signals: the scrub writes these on every pointer sample and nothing renders them.
	const anchor = useRef(0);
	const banked = useRef(0);
	const scrub = useScrub({
		axis: "x",
		disabled: locked,
		onStart: () => {
			anchor.current = ctrl.get() ?? 0;
			banked.current = 0;
		},
		onMove: (movementPx, elapsedMs, event) => {
			// Read per sample, so Ctrl can be taken mid-drag to creep onto the exact penny.
			const unit = unitFor(isFine(event));
			banked.current += scrubDelta({
				movementPx,
				elapsedMs,
				step: unit,
				pixelsPerStep: MONEY_SCRUB_PX,
			});
			const snapped = snapToStep(anchor.current + banked.current, unit, min);
			const next = clampMinor(snapped, min, max);
			if (next !== snapped) {
				// Re-anchor at a bound, so a drag that overshot does not have to travel back first.
				anchor.current = next;
				banked.current = 0;
			}
			commit(next);
		},
	});

	// A non-passive listener on the root, as on `NumberInput`: a plain wheel needs focus (scrolling a
	// form past the box must not rewrite it), Ctrl/Cmd + wheel needs only hover and must cancel the
	// browser's zoom.
	const stepRef = useRef(stepBy);
	stepRef.current = stepBy;
	useEffect(() => {
		const root = rootRef.current;
		const input = inputRef.current;
		if (!root || !input) return;
		const onWheel = (event: WheelEvent) => {
			const modified = event.ctrlKey || event.metaKey;
			if (!modified && input.ownerDocument.activeElement !== input) return;
			const delta = event.deltaY !== 0 ? -event.deltaY : event.deltaX;
			if (delta === 0) return;
			event.preventDefault();
			stepRef.current(delta > 0 ? 1 : -1, modified);
		};
		root.addEventListener("wheel", onWheel, { passive: false });
		return () => root.removeEventListener("wheel", onWheel);
	}, []);

	const onKeyDown = (e: TargetedKeyboardEvent<HTMLInputElement>) => {
		if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
		e.preventDefault();
		stepBy(e.key === "ArrowUp" ? 1 : -1, isFine(e));
	};
	// #endregion

	/** The amount as a listener hears it, currency included (the box shows only the figure). */
	const spokenFormatter = useMemo(() => {
		try {
			return new Intl.NumberFormat(locale, { style: "currency", currency: currency.toUpperCase() });
		} catch {
			return null;
		}
	}, [locale, currency]);
	const major = (m: number): number => m / wholeUnit;

	const onBeforeInput = (e: TargetedInputEvent<HTMLInputElement>) => {
		if (!hidden) return;
		e.preventDefault();
		const el = e.currentTarget;
		const current = editing.peek() ?? shown;
		const whole = el.value.length > 0 && el.selectionStart === 0 &&
			el.selectionEnd === el.value.length;
		const type = e.inputType;
		let next = current;
		if (type.startsWith("insert")) {
			next = (whole ? "" : current) + (e.data ?? e.dataTransfer?.getData("text/plain") ?? "");
		} else if (whole || (type.startsWith("delete") && type.endsWith("Backward"))) {
			next = whole || type !== "deleteContentBackward" ? "" : current.slice(0, -1);
		}
		editing.value = next;
		ctrl.set(parseMoneyInput(next, currency, locale));
		el.setSelectionRange(el.value.length, el.value.length);
	};

	const onInput = (e: TargetedEvent<HTMLInputElement>) => {
		const text = e.currentTarget.value;
		editing.value = text;
		ctrl.set(parseMoneyInput(text, currency, locale));
	};

	const onBlur = (e: TargetedFocusEvent<HTMLInputElement>) => {
		const text = editing.peek();
		editing.value = null;
		if (text !== null) {
			const parsed = parseMoneyInput(text, currency, locale);
			ctrl.set(parsed === null ? null : clampMinor(parsed, min, max));
		}
		props.onBlur?.(e);
	};

	// The mark is `NumberInput`'s lead element, so it slides the amount exactly as a money
	// `NumberInput`'s symbol does; the money modifier only moves its spacing to the trailing side.
	const adornment = (
		<span
			id={currencyId}
			class={cx(
				"ui-number-input__lead",
				!locked && "ui-number-input__lead--scrub",
				"ui-money-input__currency",
				`ui-money-input__currency--${mark.position}`,
			)}
			data-axis={locked ? undefined : "x"}
			{...(locked ? {} : scrub.handlers)}
		>
			<span aria-hidden="true">{mark.symbol}</span>
			<span class="ui-visually-hidden">{currency.toUpperCase()}</span>
		</span>
	);

	const stepper = (direction: 1 | -1) => {
		const inc = direction === 1;
		const press = inc ? incHold : decHold;
		return (
			<button
				type="button"
				class={cx(
					"ui-number-input__step",
					inc ? "ui-number-input__step--inc" : "ui-number-input__step--dec",
				)}
				aria-label={inc ? "Increment" : "Decrement"}
				aria-controls={inputId}
				// Out of the tab order, as on `NumberInput`: ArrowUp/ArrowDown on the input does this.
				tabIndex={-1}
				disabled={locked || (inc ? atMax : atMin)}
				data-holding={press.holding.value ? "true" : undefined}
				{...press.handlers}
			>
				<Icon name={inc ? "plus" : "minus"} size="2xs" />
			</button>
		);
	};

	return (
		<span
			ref={rootRef}
			data-scrubbing={scrub.active.value ? "true" : undefined}
			class={cx(
				"ui-field",
				"ui-input",
				"ui-number-input",
				"ui-money-input",
				mark.position === "end" && "ui-money-input--trailing",
				...fieldModifiers("ui-field", {
					size,
					variant,
					status,
					fluid,
					disabled,
					readOnly,
					loading,
				}),
				className,
			)}
		>
			{mark.position === "start" && adornment}
			{hidden && name
				? <input type="hidden" name={name} value={minor === null ? "" : String(minor)} />
				: null}
			<input
				ref={inputRef}
				id={inputId}
				name={hidden ? undefined : name}
				type="text"
				inputMode="decimal"
				autoComplete="off"
				// A spinbutton, as `NumberInput` is: ArrowUp/ArrowDown step it, and the value it holds is
				// announced in whole currency units with the currency named.
				role="spinbutton"
				class="ui-field__input ui-input__input ui-money-input__input"
				value={hidden && shown !== "" ? SCREEN_SHARE_MASK : shown}
				placeholder={placeholder ?? formatMoneyInput(0, currency, locale)}
				disabled={disabled}
				readOnly={readOnly}
				required={required}
				aria-label={ariaLabel}
				aria-describedby={cx(currencyId, describedBy)}
				aria-description={hidden ? SCREEN_SHARE_AMOUNT_LABEL : undefined}
				aria-valuenow={minor !== null && !hidden ? major(minor) : undefined}
				aria-valuemin={major(min)}
				aria-valuemax={max === undefined ? undefined : major(max)}
				aria-valuetext={minor !== null && !hidden && spokenFormatter
					? spokenFormatter.format(major(minor))
					: undefined}
				aria-invalid={ariaInvalid(status)}
				aria-required={required || undefined}
				aria-busy={loading || undefined}
				onBeforeInput={onBeforeInput}
				onInput={onInput}
				onBlur={onBlur}
				onKeyDown={onKeyDown}
			/>
			{obscurable
				? (
					<Button
						type="button"
						variant="text"
						severity="secondary"
						size="sm"
						class="ui-money-input__show"
						icon={<Icon name="eye" size="xs" />}
						label="Show"
						aria-controls={inputId}
						disabled={disabled}
						{...hold.handlers}
					/>
				)
				: null}
			{mark.position === "end" && adornment}
			<span class="ui-field__mark" aria-hidden="true">
				{loading ? <BusyMark /> : <FieldMark status={status} />}
			</span>
			<span class="ui-number-input__steppers ui-number-input__steppers--adjacent">
				{stepper(-1)}
				{stepper(1)}
			</span>
		</span>
	);
}
