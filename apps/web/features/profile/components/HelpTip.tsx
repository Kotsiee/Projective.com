import type { ComponentChildren, JSX } from "preact";
import "../styles/help-tip.css";
import { Tooltip } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import type { Placement } from "@projective/ui/hooks";

/**
 * HelpTip — the inline `?` that explains a label in place (Decision #690): an 18px circled `help`
 * glyph on a 24px hit area that opens a raised `surface` Tooltip on hover, on keyboard focus and on
 * a press (`toggleOnPress`, so a touch reader who never hovers can pin it; Escape, blur or a second
 * press closes it). `interactive`, so the pointer may move onto the explanation (WCAG 1.4.13).
 *
 * Text only. An explanation that must carry a link is a `HintPopover`, never this: a tooltip may hold
 * no interactive content. The button's accessible name says what it explains (`About profile
 * visibility`), so a page of several never reads as a list of identical "More information" entries.
 */
export interface HelpTipProps {
	/** The button's accessible name: what the tip explains. */
	label: string;
	/** The explanation: a sentence, or a short definition list. */
	children: ComponentChildren;
	/** Preferred side; flips on overflow (default `top`). */
	placement?: Placement;
	class?: string;
}

export function HelpTip(props: HelpTipProps): JSX.Element {
	return (
		<Tooltip
			content={<span class="help-tip__body">{props.children}</span>}
			variant="surface"
			placement={props.placement ?? "top"}
			toggleOnPress
			interactive
			class="help-tip__panel"
		>
			<button
				type="button"
				class={props.class ? `help-tip ui-hit ${props.class}` : "help-tip ui-hit"}
				aria-label={props.label}
			>
				<Icon name="help" class="help-tip__icon" aria-hidden="true" />
			</button>
		</Tooltip>
	);
}
