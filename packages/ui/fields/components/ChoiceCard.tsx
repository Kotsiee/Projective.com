import type { ComponentChildren, JSX } from "preact";
import "../styles/choice-card.css";

/** Props for {@link ChoiceCardBody}. */
export interface ChoiceCardBodyProps {
	/** The option's glyph, drawn large and centred: an `<Icon>` with no `size`, which takes the card's. */
	icon?: ComponentChildren;
	label: ComponentChildren;
	/** One short line: what picking this means. */
	description?: ComponentChildren;
}

/**
 * ChoiceCardBody — what a `.ui-choice-card` control holds: the centred glyph, the name and one short
 * line. It draws no selection mark; the control's own state raises the card. The control around it owns the role, the state and the
 * press. `SelectButton layout="cards"` is the radio group; a step whose press moves on to the next
 * screen wraps this in plain buttons (`class="ui-choice-card"`, `aria-current` on the chosen one).
 */
export function ChoiceCardBody(props: ChoiceCardBodyProps): JSX.Element {
	return (
		<>
			{props.icon && <span class="ui-choice-card__icon" aria-hidden="true">{props.icon}</span>}
			<span class="ui-choice-card__label">{props.label}</span>
			{props.description && <span class="ui-choice-card__description">{props.description}</span>}
		</>
	);
}

/** Props for {@link ChoiceCardGrid}. */
export interface ChoiceCardGridProps {
	/** How many cards it holds, which decides how they split into columns. */
	count: number;
	children: ComponentChildren;
}

/** The recessed tray the cards sit in, split into even columns by its own width. Its parent is the `.ui-choice-cards` query container. */
export function ChoiceCardGrid({ count, children }: ChoiceCardGridProps): JSX.Element {
	return <div class="ui-choice-cards__grid" data-count={count}>{children}</div>;
}
