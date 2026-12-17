import type { JSX, RefObject, TargetedKeyboardEvent } from "preact";
import { useRef } from "preact/hooks";
import { useSignal } from "@preact/signals";
import "../styles/swatch-picker.css";
import { cx } from "../../core/cx.ts";
import { styleVars } from "../../core/style.ts";
import { parseCssColor } from "../../core/colour.ts";
import { Icon } from "../../icons/components/Icon.tsx";
import { Popover } from "../../feedback/islands/Popover.tsx";
import { Button } from "../components/Button.tsx";
import { ColorPicker } from "./ColorPicker.tsx";
import {
	isHexColour,
	pickedInk,
	pickedInkPaint,
	SWATCH_COLUMNS,
	SWATCHES,
	swatchFor,
	swatchStep,
} from "../core/swatches.ts";
import { useControllable } from "../hooks/useControllable.ts";
import type { Bindable, ValueChange } from "../types/mod.ts";

/** Props for {@link SwatchPicker}. */
export interface SwatchPickerProps {
	/**
	 * The picked swatch's token name (`--swatch-teal`), a colour of one's own as lower-case
	 * `#rrggbb` (only with {@link allowCustom}), or `null` for the default.
	 */
	value?: Bindable<string | null>;
	/** Fired with the new token name, hex or `null`, on every pick. */
	onValueChange?: ValueChange<string | null>;
	/**
	 * Offer a **Custom colour** cell at the row's end (Decision #701): it opens a colour selector in a
	 * popover, and a colour used from it is stored as lower-case `#rrggbb`. Off by default, for a host
	 * whose store holds token names only.
	 */
	allowCustom?: boolean;
	/** `sm` draws the 24px hit target; `md` the `/files` menu's 26px. */
	size?: "sm" | "md";
	disabled?: boolean;
	"aria-label"?: string;
	"aria-labelledby"?: string;
	"aria-describedby"?: string;
	class?: string;
}

/** How many tracks the fluid grid lays a row out in now, for the arrows' up and down. */
function columnsOf(grid: HTMLElement | null): number {
	if (!grid) return SWATCH_COLUMNS;
	const tracks = getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean).length;
	return tracks > 0 ? tracks : SWATCH_COLUMNS;
}

/** A cell's painted fill as `#rrggbb`, so the colour selector opens on the colour already chosen. */
function hexOfCell(cell: Element | null | undefined): string | null {
	if (!cell) return null;
	const rgba = parseCssColor(getComputedStyle(cell).backgroundColor);
	if (!rgba || rgba.a === 0) return null;
	const to = (n: number) => Math.round(n).toString(16).padStart(2, "0");
	return `#${to(rgba.r)}${to(rgba.g)}${to(rgba.b)}`;
}

/**
 * SwatchPicker — the colour something is drawn in: "Default" and the eleven hues of the `/files`
 * folder menu (Decision #408), as one full-width row that wraps (a fluid grid of cells at least
 * 1.75rem wide), and with {@link SwatchPickerProps.allowCustom} a **Custom colour** cell at its end
 * (Decision #701). A radio group with one tab stop, as a native radio set is: the arrows move and pick
 * (rows wrap; up and down step a row of the grid as laid out), Home and End jump, Tab leaves for the
 * Custom colour cell. The picked cell carries a ring drawn outside it, so it reads on every hue; the
 * default cell is a neutral tile with a cross.
 *
 * Custom colour opens a portalled popover with the colour selector (a saturation and brightness area
 * over a hue rail, and a hex field) and a sample of text in the ink a block of that colour takes (its
 * own hue, {@link pickedInkPaint}), so the reader sees it will stay legible before using it.
 */
export function SwatchPicker(props: SwatchPickerProps): JSX.Element {
	const { size = "md", disabled, allowCustom = false, class: className } = props;
	const ctrl = useControllable<string | null>(props.value, null, props.onValueChange);
	const group = useRef<HTMLDivElement>(null);
	const value = ctrl.signal.value;
	const custom = allowCustom && isHexColour(value) ? value.toLowerCase() : null;
	const picked = custom ? -1 : SWATCHES.indexOf(swatchFor(value));
	const stop = Math.max(picked, 0);
	const customOpen = useSignal(false);
	const draft = useSignal(custom ?? "");
	const customInk = pickedInkPaint(custom) ?? undefined;
	const draftValid = isHexColour(draft.value);
	const draftInk = draftValid ? pickedInk(draft.value) : null;
	const draftPaint = draftValid ? pickedInkPaint(draft.value) ?? undefined : undefined;

	const onKeyDown = (e: TargetedKeyboardEvent<HTMLButtonElement>, index: number) => {
		const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
		const next = swatchStep(e.key, index, rtl, columnsOf(group.current));
		if (next === null) return;
		e.preventDefault();
		ctrl.set(SWATCHES[next].token);
		group.current?.querySelectorAll<HTMLButtonElement>("[role=radio]")[next]?.focus();
	};

	return (
		<div
			class={cx("ui-swatches", `ui-swatches--size-${size}`, className)}
			role="radiogroup"
			aria-label={props["aria-label"]}
			aria-labelledby={props["aria-labelledby"]}
			aria-describedby={props["aria-describedby"]}
			aria-disabled={disabled ? "true" : undefined}
			ref={group}
		>
			{SWATCHES.map((swatch, index) => (
				<button
					key={swatch.slug}
					type="button"
					role="radio"
					class={cx("ui-swatches__swatch", `ui-swatches__swatch--${swatch.slug}`)}
					aria-checked={index === picked}
					aria-label={swatch.label}
					tabIndex={index === stop ? 0 : -1}
					disabled={disabled}
					onClick={() => ctrl.set(swatch.token)}
					onKeyDown={(e) => onKeyDown(e, index)}
				>
					{swatch.token === null && <Icon name="close" size="xs" />}
				</button>
			))}
			{allowCustom && (
				<Popover
					open={customOpen}
					placement="bottom-end"
					label="Custom colour"
					class="ui-swatches__custom-pop"
					onOpenChange={(open) => {
						if (!open) return;
						// The picked swatch's colour, or the first hue's while Default (a neutral tile) is picked.
						const cells = group.current?.querySelectorAll("[role=radio]");
						const at = cells?.[picked > 0 ? picked : 1] ?? null;
						draft.value = custom ?? hexOfCell(at) ?? draft.peek();
					}}
					trigger={(api) => (
						<button
							type="button"
							ref={api.ref as RefObject<HTMLButtonElement | null>}
							class="ui-swatches__swatch ui-swatches__swatch--custom"
							data-picked={custom ? "true" : undefined}
							style={custom
								? styleVars({ "--swp-fill": custom, "--swp-ink": customInk })
								: undefined}
							aria-label={custom ? `Custom colour, ${custom}` : "Custom colour"}
							aria-haspopup="dialog"
							aria-expanded={api.expanded ? "true" : "false"}
							aria-controls={api.panelId}
							disabled={disabled}
							onClick={api.toggle}
						>
							<Icon name="palette" size="xs" />
						</button>
					)}
				>
					<div class="ui-swatches__custom">
						<ColorPicker inline size="sm" value={draft} aria-label="Custom colour" />
						<div class="ui-swatches__custom-foot">
							<span
								class="ui-swatches__custom-sample"
								style={draftValid
									? styleVars({ "--swp-fill": draft.value, "--swp-ink": draftPaint })
									: undefined}
								aria-hidden="true"
							>
								Aa
							</span>
							<span class="ui-swatches__custom-ratio">
								{draftInk ? `Text ${draftInk.ratio.toFixed(1)}:1` : "Enter a colour like #3b82f6"}
							</span>
						</div>
						<div class="ui-swatches__custom-actions">
							<Button
								variant="text"
								severity="secondary"
								size="sm"
								label="Cancel"
								onClick={() => (customOpen.value = false)}
							/>
							<Button
								size="sm"
								label="Use colour"
								disabled={!draftValid}
								onClick={() => {
									ctrl.set(draft.peek().toLowerCase());
									customOpen.value = false;
								}}
							/>
						</div>
					</div>
				</Popover>
			)}
		</div>
	);
}
