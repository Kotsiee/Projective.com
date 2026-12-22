import type { ComponentChildren, JSX } from "preact";
import "../styles/choice-row.css";
import { cx } from "../../core/cx.ts";
import { useId } from "../hooks/useId.ts";

/** Props for {@link ChoiceRows}. */
export interface ChoiceRowsProps {
	/** Names the group and makes it a `radiogroup`. Omit inside a `<fieldset>`, whose legend names it. */
	"aria-label"?: string;
	"aria-describedby"?: string;
	/** Two short options side by side instead of stacked. */
	pair?: boolean;
	children: ComponentChildren;
}

/** The recessed tray a set of {@link ChoiceRow}s sits in. */
export function ChoiceRows(props: ChoiceRowsProps): JSX.Element {
	return (
		<div
			class={cx("ui-choice-rows", props.pair && "ui-choice-rows--pair")}
			role={props["aria-label"] ? "radiogroup" : undefined}
			aria-label={props["aria-label"]}
			aria-describedby={props["aria-describedby"]}
		>
			{props.children}
		</div>
	);
}

/** Props for {@link ChoiceRow}. */
export interface ChoiceRowProps {
	/** Shared by every row of the group, so the browser runs them as one radio group. */
	name: string;
	value: string;
	checked: boolean;
	onSelect: () => void;
	icon?: ComponentChildren;
	label: ComponentChildren;
	/** What picking this means. Announced as the radio's description, not as part of its name. */
	description?: ComponentChildren;
	disabled?: boolean;
	/** A control of the row's own (a preview button), beside the label and never inside it. */
	aside?: ComponentChildren;
}

/**
 * ChoiceRow — one radio drawn as a row: a glyph, a name and a sentence. The whole row is the target and
 * the selected one rises out of its {@link ChoiceRows} tray, so it needs no radio dot or tick.
 *
 * The radio is a native `<input>`: the browser owns the arrow keys and the single tab stop. `checked` is
 * written on every render rather than seeded once, so a write the server refuses and the owner reverts
 * never leaves the row showing a state that does not hold.
 */
export function ChoiceRow(props: ChoiceRowProps): JSX.Element {
	const id = useId(undefined, "choice-row");
	const labelId = `${id}-label`;
	const descriptionId = `${id}-description`;
	return (
		<div class="ui-choice-row">
			<label class="ui-choice-row__press">
				<input
					type="radio"
					class="ui-choice-row__input"
					name={props.name}
					value={props.value}
					checked={props.checked}
					disabled={props.disabled}
					aria-labelledby={labelId}
					aria-describedby={props.description ? descriptionId : undefined}
					onChange={props.onSelect}
				/>
				{props.icon && <span class="ui-choice-row__icon" aria-hidden="true">{props.icon}</span>}
				<span class="ui-choice-row__text">
					<span class="ui-choice-row__label" id={labelId}>{props.label}</span>
					{props.description && (
						<span class="ui-choice-row__description" id={descriptionId}>{props.description}</span>
					)}
				</span>
			</label>
			{props.aside && <span class="ui-choice-row__aside">{props.aside}</span>}
		</div>
	);
}
