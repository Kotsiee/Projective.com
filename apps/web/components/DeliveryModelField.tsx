import type { JSX } from "preact";
import { useComputed, useSignal } from "@preact/signals";
import { FormControl, SelectButton } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import type { DeliveryModelChoice, DeliveryModelHelp } from "@web/utils/delivery-models.ts";

/** The field's label, everywhere it appears. */
export const DELIVERY_MODEL_LABEL = "Delivery model";

/** Props for {@link DeliveryModelField}. */
export interface DeliveryModelFieldProps<T extends string> {
	models: readonly DeliveryModelChoice<T>[];
	value: T | null;
	onChange: (value: T) => void;
	help: DeliveryModelHelp;
	/** Why the choice can no longer change. The cards stay, disabled, so what was chosen still reads. */
	locked?: string;
	/** A refusal from the write. */
	error?: string;
}

/**
 * DeliveryModelField — how the work is delivered and paid for, as a radio group of cards: a centred
 * glyph, the model's name, and one short line saying what it commits the reader to. The one control for
 * it, in the New project and New listing modals and on both edit pages, so a model never looks or
 * behaves differently between making a thing and editing it.
 *
 * The "?" holds the overview and a link to the help centre, which opens in a new tab so a half-filled
 * form is never left. A choice that can no longer change says why in the line under the cards, where it
 * is read without asking.
 */
export function DeliveryModelField<T extends string>(
	props: DeliveryModelFieldProps<T>,
): JSX.Element {
	const { models, onChange, help, locked, error } = props;
	// The owner's state is the only state: the control reads it through a computed and never writes it,
	// so a value that changes elsewhere (a reload after a conflict, a discarded edit) shows here too.
	const held = useSignal<string>(props.value ?? "");
	if (held.peek() !== (props.value ?? "")) held.value = props.value ?? "";
	const value = useComputed(() => held.value);

	return (
		<FormControl
			label={DELIVERY_MODEL_LABEL}
			hint={`${help.overview} ${help.change}`}
			help={
				<>
					<p>{help.overview}</p>
					<p>{help.change}</p>
					<p>
						<a class="ui-hit-line" href={help.href} target="_blank" rel="noopener">
							{help.linkLabel}
							<span class="ui-visually-hidden">(opens in a new tab)</span>
						</a>
					</p>
				</>
			}
			note={locked}
			error={error}
			status={error ? "invalid" : "default"}
			collapseHint
		>
			{({ id, describedBy, status }) => (
				<SelectButton
					id={id}
					layout="cards"
					aria-label={DELIVERY_MODEL_LABEL}
					aria-describedby={describedBy}
					options={models.map((m) => ({
						value: m.value,
						label: m.label,
						description: m.commitment,
						icon: <Icon name={m.icon} />,
					}))}
					value={value}
					onValueChange={(next) => {
						const picked = models.find((m) => m.value === next);
						if (picked && picked.value !== props.value) onChange(picked.value);
					}}
					disabled={locked !== undefined}
					status={status}
				/>
			)}
		</FormControl>
	);
}
