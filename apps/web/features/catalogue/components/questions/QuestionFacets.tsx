import type { JSX } from "preact";
import { InputText, NumberInput, ToggleSwitch } from "@projective/ui/fields";
import { INTAKE_FILES_MAX, type IntakeField } from "@projective/types/services";
import { hasOptions } from "../../core/intake-model.ts";
import { IntakeOptionsEditor } from "../edit/intake/IntakeOptionsEditor.tsx";
import type { QuestionAudience } from "./QuestionInspector.tsx";

/** Props for {@link QuestionFacets}. */
export interface QuestionFacetsProps {
	field: IntakeField;
	/** The question's number in the list, for the controls' names. */
	position: number;
	/** Who answers: a listing's buyers (the default) or a project's applicants. */
	audience?: QuestionAudience;
	onChange: (field: IntakeField) => void;
}

/**
 * QuestionFacets — what a question's kind needs beyond its wording, on its card: the options of a
 * choice, how many files a file question takes, and a number's bounds, unit, starting value and
 * slider (Decision #522). Every figure is a `NumberInput` (Decision #525). The hint and example
 * answer sit on the card above, and the guide price in the inspector (Decision #780); all of it stays
 * editable after publishing.
 */
export function QuestionFacets(props: QuestionFacetsProps): JSX.Element | null {
	const { field, position, onChange } = props;
	const patch = (next: Partial<IntakeField>) => onChange({ ...field, ...next });
	const base = `cat-qb-${field.id}`;
	const buyer = (props.audience ?? "buyer") === "buyer";

	if (hasOptions(field.kind)) {
		return (
			<>
				<IntakeOptionsEditor field={field} position={position} onChange={onChange} />
				{field.kind === "pills" && (
					<ToggleSwitch
						value={field.multiple}
						onValueChange={(multiple) => patch({ multiple })}
						label={buyer ? "Buyers may pick more than one" : "Applicants may pick more than one"}
					/>
				)}
			</>
		);
	}

	// A file question (SC13, Decision #639 (1b)): how many files it takes, one to five.
	if (field.kind === "file") {
		return (
			<>
				<div class="cat-offer__row">
					<div class="cat-sec__field">
						<label class="cat-sec__label" for={`${base}-files`}>
							{buyer ? "Files a buyer may send" : "Files an applicant may send"}
						</label>
						<NumberInput
							id={`${base}-files`}
							class="cat-offer__count"
							value={field.maxFiles ?? 1}
							onValueChange={(n) =>
								patch({
									maxFiles: n === null || n <= 1
										? undefined
										: Math.min(Math.round(n), INTAKE_FILES_MAX),
								})}
							min={1}
							max={INTAKE_FILES_MAX}
							step={1}
							maxFractionDigits={0}
						/>
					</div>
				</div>
				<p class="cat-sec__hint">
					{buyer
						? "Pictures, PDFs, text, Office documents or ZIPs, 10 MB each. A buyer's files stay in their own library, and you can open them once their request, invitation or order reaches you."
						: "Pictures, PDFs, text, Office documents or ZIPs, 10 MB each. An applicant's files stay in their own library, and you can open them once their application reaches you."}
				</p>
			</>
		);
	}

	if (field.kind !== "number") return null;

	return (
		<>
			<div class="cat-offer__row">
				<div class="cat-sec__field">
					<label class="cat-sec__label" for={`${base}-min`}>Lowest</label>
					<NumberInput
						id={`${base}-min`}
						class="cat-offer__count"
						value={field.min ?? null}
						onValueChange={(min) => patch({ min: min ?? undefined })}
					/>
				</div>
				<div class="cat-sec__field">
					<label class="cat-sec__label" for={`${base}-max`}>Highest</label>
					<NumberInput
						id={`${base}-max`}
						class="cat-offer__count"
						value={field.max ?? null}
						onValueChange={(max) => patch({ max: max ?? undefined })}
						placeholder="100"
					/>
				</div>
				<div class="cat-sec__field">
					<label class="cat-sec__label" for={`${base}-unit`}>Unit</label>
					<InputText
						id={`${base}-unit`}
						value={field.unit ?? ""}
						onValueChange={(unit) => patch({ unit: unit.trim() ? unit : undefined })}
						maxLength={24}
						placeholder="words"
					/>
				</div>
			</div>
			<div class="cat-offer__row">
				<div class="cat-sec__field">
					<label class="cat-sec__label" for={`${base}-start`}>Starting value</label>
					<NumberInput
						id={`${base}-start`}
						class="cat-offer__count"
						value={field.defaultValue ?? null}
						min={field.min}
						max={field.max}
						onValueChange={(v) => patch({ defaultValue: v ?? undefined })}
					/>
				</div>
				<div class="cat-sec__field cat-intake__required">
					<ToggleSwitch
						value={field.slider}
						onValueChange={(slider) => patch({ slider })}
						label="Offer a slider"
					/>
				</div>
			</div>
		</>
	);
}
