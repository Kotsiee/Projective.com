import type { JSX } from "preact";
import { MultiSelect, NumberInput, SelectButton } from "@projective/ui/fields";
import {
	conditionAnswers,
	type IntakeCondition,
	type IntakeField,
} from "@projective/types/services";
import {
	type RangeMode,
	rangeMode,
	withRangeFigure,
	withRangeMode,
} from "../../core/intake-model.ts";

/** Props for {@link FollowUpRule}. */
export interface FollowUpRuleProps {
	field: IntakeField;
	condition: IntakeCondition;
	/** The question this one follows. */
	parent: IntakeField;
	position: number;
	/** Published: when a follow-up is asked is fixed (Decision #522). */
	locked: boolean;
	onChange: (condition: IntakeCondition) => void;
}

const EFFECTS = [{ label: "Ask", value: "show" }, { label: "Skip", value: "hide" }];
const RANGES: { label: string; value: RangeMode }[] = [
	{ label: "Above", value: "above" },
	{ label: "Below", value: "below" },
	{ label: "Between", value: "between" },
];

/**
 * A number's follow-up range (SC13, Decision #639 (2)): Above · Below · Between, then the figure or
 * the two, in the question's own unit. A move that would turn the range around is not taken.
 */
function NumberRange(
	props: {
		condition: IntakeCondition;
		parent: IntakeField;
		position: number;
		locked: boolean;
		onChange: (c: IntakeCondition) => void;
	},
): JSX.Element {
	const { condition, parent, position, locked, onChange } = props;
	const mode = rangeMode(condition);
	const suffix = parent.unit ? parent.unit : undefined;
	const figure = (side: "greaterThan" | "lessThan", label: string) => (
		<NumberInput
			class="cat-qb__rule-figure"
			value={condition[side] ?? null}
			onValueChange={(raw) => {
				if (raw !== null) onChange(withRangeFigure(condition, side, raw));
			}}
			step={parent.step ?? 1}
			suffix={suffix}
			disabled={locked}
			aria-label={`Question ${position}: ${label}`}
		/>
	);
	return (
		<>
			<SelectButton
				aria-label={`Question ${position}: above, below or between`}
				value={mode}
				options={RANGES}
				disabled={locked}
				onValueChange={(v) => onChange(withRangeMode(condition, v as RangeMode, parent))}
			/>
			{mode !== "below" && figure("greaterThan", "the figure it must be above")}
			{mode === "between" && <span class="cat-qb__rule-text">and</span>}
			{mode !== "above" && figure("lessThan", "the figure it must be below")}
		</>
	);
}

/**
 * FollowUpRule — when a follow-up is asked: on the answers it follows from the question above it
 * (Yes or No, or any of the options), or, under a number, on a range of figures (Above · Below ·
 * Between, read against the buyer's figure or the starting value they left, Decision #639 (2)),
 * asked on a match or skipped on one. The question it follows is the one it hangs under in the
 * builder, so only the answers or the range are chosen here.
 */
export function FollowUpRule(props: FollowUpRuleProps): JSX.Element {
	const { condition, parent, position, locked, onChange } = props;
	const parentName = parent.label.trim() || "the question above";
	const anyOf = condition.anyOf ?? [];
	return (
		<div class="cat-qb__rule" role="group" aria-label={`Question ${position}: when it is asked`}>
			<SelectButton
				aria-label={`Question ${position}: ask or skip`}
				value={condition.effect}
				options={EFFECTS}
				disabled={locked}
				onValueChange={(v) =>
					onChange({ ...condition, effect: v === "hide" ? "hide" : "show" })}
			/>
			<span class="cat-qb__rule-text">
				{parent.kind === "number" ? `when “${parentName}” is` : `when “${parentName}” is answered`}
			</span>
			{parent.kind === "number"
				? (
					<NumberRange
						condition={condition}
						parent={parent}
						position={position}
						locked={locked}
						onChange={onChange}
					/>
				)
				: parent.kind === "boolean"
				? (
					<SelectButton
						aria-label={`Question ${position}: the answer it follows`}
						value={anyOf[0] === false ? "no" : "yes"}
						options={[{ label: "Yes", value: "yes" }, { label: "No", value: "no" }]}
						disabled={locked}
						onValueChange={(v) => onChange({ ...condition, anyOf: [v !== "no"] })}
					/>
				)
				: (
					<MultiSelect
						aria-label={`Question ${position}: the answers it follows`}
						value={anyOf.filter((v): v is string => typeof v === "string")}
						options={conditionAnswers(parent).map((a) => ({
							label: a.label,
							value: String(a.value),
						}))}
						display="chip"
						disabled={locked}
						onValueChange={(v) => {
							if (v.length > 0) {
								onChange({ ...condition, anyOf: v });
							}
						}}
					/>
				)}
		</div>
	);
}
