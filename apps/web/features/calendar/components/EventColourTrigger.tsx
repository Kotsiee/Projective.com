import type { JSX, RefObject } from "preact";
import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { Popover, Tooltip } from "@projective/ui/feedback";
import { SwatchPicker, swatchFor } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { styleVars } from "@ui/core/style.ts";
import { accentPaint } from "@ui/calendar/core/kinds.ts";
import { pickedAccent } from "@projective/types/scheduling";

/**
 * EventColourTrigger — the entry's colour as one 24px dot ahead of its title (Decision #711).
 *
 * The dot IS the value: filled with the colour the entry is drawn in, or the palette glyph on the
 * panel's own ground while it takes the default for its type. Pressing it opens the full swatch grid
 * and the custom picker in a portalled popover, so the header keeps one line and the Details body
 * keeps only what the entry says. A pick lands at once and the popover stays open for a second try;
 * Escape or a press outside closes it.
 *
 * Whether a pick is staged or written straight away is the caller's (Decision #441): `onPick` is the
 * modal's `recolour` on an entry that exists and a plain patch on one being composed.
 */
export interface EventColourTriggerProps {
	/** The entry's stored accent: a `--swatch-*` token, a picked `#rrggbb`, or none. */
	accent: string | null | undefined;
	/** A colour was picked; `null` is the default for its type. */
	onPick: (accent: string | null) => void;
}

/** What the trigger is called: the colour by name, so a screen reader hears the value it would change. */
function colourName(accent: string | null): string {
	if (!accent) return "Default colour";
	return accent.startsWith("#") ? `Custom colour ${accent}` : `${swatchFor(accent).label} colour`;
}

export function EventColourTrigger(props: EventColourTriggerProps): JSX.Element {
	const own = pickedAccent(props.accent);
	const value = useSignal<string | null>(own);
	useEffect(() => {
		value.value = own;
	}, [own]);
	const name = colourName(own);

	return (
		<Popover
			label="Entry colour"
			placement="bottom-start"
			class="evm-colour-pop"
			trigger={(api) => (
				<Tooltip content={`${name}. Change colour`} density="compact">
					<button
						type="button"
						ref={api.ref as RefObject<HTMLButtonElement | null>}
						class="evm-colour ui-hit"
						data-set={own ? "true" : undefined}
						style={own ? styleVars({ "--evm-colour": accentPaint(own) }) : undefined}
						aria-label={`${name}. Change colour`}
						aria-haspopup="dialog"
						aria-expanded={api.expanded ? "true" : "false"}
						aria-controls={api.panelId}
						onClick={api.toggle}
					>
						{own ? null : <Icon name="palette" size="xs" />}
					</button>
				</Tooltip>
			)}
		>
			<div class="evm-colour-pop__body">
				<p class="evm-colour-pop__title" id="evm-colour-title">Colour</p>
				<SwatchPicker
					size="sm"
					allowCustom
					value={value}
					aria-labelledby="evm-colour-title"
					onValueChange={(token) => props.onPick(token)}
				/>
			</div>
		</Popover>
	);
}
