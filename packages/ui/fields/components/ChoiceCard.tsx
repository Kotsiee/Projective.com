import type { ComponentChildren, JSX } from "preact";
import "../styles/choice-card.css";
import { SelectionCheck } from "./SelectionCheck.tsx";

/** Props for {@link ChoiceCardBody}. */
export interface ChoiceCardBodyProps {
	/** The option's glyph, drawn large and centred: an `<Icon>` with no `size`, which takes the card's. */
	icon?: ComponentChildren;
	label: ComponentChildren;
	/** One short line: what picking this means. */
	description?: ComponentChildren;
	selected: boolean;
}

/**
 * ChoiceCardBody — what a `.ui-choice-card` control holds: the centred glyph, the name, one short line
 * and the {@link SelectionCheck} in its corner. The control around it owns the role, the state and the
 * press. `SelectButton layout="cards"` is the radio group; a step whose press moves on to the next
 * screen wraps this in plain buttons (`class="ui-choice-card"`, `aria-current` on the chosen one).
 */
export function ChoiceCardBody(props: ChoiceCardBodyProps): JSX.Element {
	return (
		<>
			<SelectionCheck checked={props.selected} size="sm" class="ui-choice-card__check" />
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

/** The responsive grid the cards sit in. Its parent is the `.ui-choice-cards` query container. */
export function ChoiceCardGrid({ count, children }: ChoiceCardGridProps): JSX.Element {
	return <div class="ui-choice-cards__grid" data-count={count}>{children}</div>;
}
