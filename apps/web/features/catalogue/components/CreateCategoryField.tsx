import type { JSX } from "preact";
import { useComputed, useSignal } from "@preact/signals";
import { FormControl, Select } from "@projective/ui/fields";
import { CreateCategory } from "@projective/types/org";
import { CREATE_CATEGORY_OPTIONS } from "../core/catalogue-model.ts";

const NOT_YET = "none";

const OPTIONS = [
	...CREATE_CATEGORY_OPTIONS.map((c) => ({ label: c.label, value: c.value, description: c.hint })),
	{ label: "Not yet", value: NOT_YET, description: "Decide later; it counts towards no category." },
];

const HINT =
	"Which kind of work this is. It decides where the listing counts towards your standing. You can choose it later, before you publish.";

/** Props for {@link CreateCategoryField}. */
export interface CreateCategoryFieldProps {
	/** `null` is "Not yet". */
	value: CreateCategory | null;
	onChange: (value: CreateCategory | null) => void;
}

/**
 * CreateCategoryField — a listing's CREATE category, the one control for it in the New listing modal
 * and on the Edit page. A `Select` rather than segments, because there are seven answers and each needs
 * the line that explains it.
 */
export function CreateCategoryField(props: CreateCategoryFieldProps): JSX.Element {
	const held = useSignal<string>(props.value ?? NOT_YET);
	if (held.peek() !== (props.value ?? NOT_YET)) held.value = props.value ?? NOT_YET;
	const value = useComputed(() => held.value);

	return (
		<FormControl label="CREATE category" hint={HINT} collapseHint>
			{({ id, describedBy }) => (
				<Select
					id={id}
					options={OPTIONS}
					value={value}
					onValueChange={(next) => {
						const parsed = CreateCategory.safeParse(next);
						props.onChange(parsed.success ? parsed.data : null);
					}}
					aria-describedby={describedBy}
					fluid
				/>
			)}
		</FormControl>
	);
}
