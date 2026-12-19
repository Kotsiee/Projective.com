import type { JSX } from "preact";
import { Button, MultiSelect, NumberInput, Select, SelectButton } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import {
	conditionAnswers,
	conditionRules,
	INTAKE_EXTRA_RULES_MAX,
	type IntakeCondition,
	type IntakeField,
	type IntakeRule,
} from "@projective/types/services";
import {
	newRule,
	type RangeMode,
	rangeMode,
	ruleSources,
	withRangeFigure,
	withRangeMode,
	withRuleAdded,
	withRuleChanged,
	withRuleRemoved,
} from "../../core/intake-model.ts";

/** Props for {@link FollowUpRules}. */
export interface FollowUpRulesProps {
	/** The follow-up whose rules these are. */
	field: IntakeField;
	condition: IntakeCondition;
	/** Every question, which the rules may read from (those before the follow-up). */
	fields: readonly IntakeField[];
	/** How the follow-up is named in the controls' names ("Follow-up 3"). */
	name: string;
	onChange: (condition: IntakeCondition) => void;
}

const EFFECTS = [{ label: "Ask", value: "show" }, { label: "Skip", value: "hide" }];
const MATCHES = [{ label: "All of these", value: "all" }, { label: "Any of these", value: "any" }];
const RANGES: { label: string; value: RangeMode }[] = [
	{ label: "Above", value: "above" },
	{ label: "Below", value: "below" },
	{ label: "Between", value: "between" },
];

/** A question as a rule names it: its wording, else its place. */
function sourceName(source: IntakeField, fields: readonly IntakeField[]): string {
	return source.label.trim() || `Question ${fields.findIndex((f) => f.id === source.id) + 1}`;
}

/**
 * What one rule matches on its question: a range of figures under a number (Above · Below · Between,
 * in the question's own unit, SC13, Decision #639 (2)), Yes or No under a yes/no, else any of the
 * options. A move that would turn a range around is not taken; a choice keeps at least one answer.
 */
function RuleMatcher(
	props: {
		rule: IntakeRule;
		source: IntakeField;
		label: string;
		onChange: (rule: IntakeRule) => void;
	},
): JSX.Element {
	const { rule, source, label, onChange } = props;
	if (source.kind === "number") {
		const mode = rangeMode(rule);
		const figure = (side: "greaterThan" | "lessThan", what: string) => (
			<NumberInput
				class="cat-qb__rule-figure"
				value={rule[side] ?? null}
				onValueChange={(raw) => {
					if (raw !== null) onChange(withRangeFigure(rule, side, raw));
				}}
				step={source.step ?? 1}
				suffix={source.unit || undefined}
				aria-label={`${label}: ${what}`}
			/>
		);
		return (
			<>
				<SelectButton
					aria-label={`${label}: above, below or between`}
					value={mode}
					options={RANGES}
					onValueChange={(v) => onChange(withRangeMode(rule, v as RangeMode, source))}
				/>
				{mode !== "below" && figure("greaterThan", "the figure it must be above")}
				{mode === "between" && <span class="cat-qb__rule-text">and</span>}
				{mode !== "above" && figure("lessThan", "the figure it must be below")}
			</>
		);
	}
	const anyOf = rule.anyOf ?? [];
	if (source.kind === "boolean") {
		return (
			<SelectButton
				aria-label={`${label}: the answer`}
				value={anyOf[0] === false ? "no" : "yes"}
				options={[{ label: "Yes", value: "yes" }, { label: "No", value: "no" }]}
				onValueChange={(v) => onChange({ fieldId: rule.fieldId, anyOf: [v !== "no"] })}
			/>
		);
	}
	return (
		<MultiSelect
			aria-label={`${label}: the answers`}
			value={anyOf.filter((v): v is string => typeof v === "string")}
			options={conditionAnswers(source).map((a) => ({ label: a.label, value: String(a.value) }))}
			display="chip"
			onValueChange={(v) => {
				if (v.length > 0) onChange({ fieldId: rule.fieldId, anyOf: v });
			}}
		/>
	);
}

/**
 * FollowUpRules — when a follow-up is asked (Decision #780, on the engine of #522 and #639): asked or
 * skipped on a match, the match read from the question it hangs under and, when the seller adds them,
 * up to {@link INTAKE_EXTRA_RULES_MAX} more rules on any earlier yes/no, choice or number question,
 * joined by All of these or Any of these. The first rule's question is the one the follow-up sits under
 * in the builder, so only its answers or range are chosen; an added rule also chooses its question.
 */
export function FollowUpRules(props: FollowUpRulesProps): JSX.Element {
	const { field, condition, fields, name, onChange } = props;
	const byId = new Map(fields.map((f) => [f.id, f]));
	const rules = conditionRules(condition);
	const sources = ruleSources(fields, field.id);
	const extra = condition.also?.length ?? 0;

	const setFirst = (rule: IntakeRule) => {
		const { anyOf: _answers, greaterThan: _above, lessThan: _below, ...rest } = condition;
		onChange({ ...rest, ...rule, fieldId: condition.fieldId });
	};

	return (
		<div class="cat-qb__rules" role="group" aria-label={`When ${name} is asked`}>
			<div class="cat-qb__rule">
				<SelectButton
					aria-label={`${name}: ask or skip`}
					value={condition.effect}
					options={EFFECTS}
					onValueChange={(v) => onChange({ ...condition, effect: v === "hide" ? "hide" : "show" })}
				/>
				<span class="cat-qb__rule-text">
					{rules.length > 1 ? "it when" : "it when the answer to"}
				</span>
			</div>
			{rules.length > 1 && (
				<SelectButton
					aria-label={`${name}: every rule or any one`}
					value={condition.match ?? "all"}
					options={MATCHES}
					onValueChange={(v) => onChange({ ...condition, match: v === "any" ? "any" : "all" })}
				/>
			)}
			<ol class="cat-qb__rule-list">
				{rules.map((rule, i) => {
					const source = byId.get(rule.fieldId);
					const label = `${name}, rule ${i + 1}`;
					return (
						<li class="cat-qb__rule-item" key={i}>
							<div class="cat-qb__rule">
								{i === 0 || sources.length === 0
									? (
										<span class="cat-qb__rule-source">
											“{source ? sourceName(source, fields) : "A question that is gone"}”
										</span>
									)
									: (
										<Select
											class="cat-qb__rule-pick"
											aria-label={`${label}: the question it reads`}
											value={rule.fieldId}
											options={sources.map((s) => ({ label: sourceName(s, fields), value: s.id }))}
											onValueChange={(id) => {
												const next = sources.find((s) => s.id === id);
												if (next) onChange(withRuleChanged(condition, i - 1, newRule(next)));
											}}
										/>
									)}
								<span class="cat-qb__rule-text">is</span>
								{i > 0 && (
									<Button
										iconOnly
										icon={<Icon name="close" size="xs" />}
										severity="neutral"
										variant="outlined"
										size="sm"
										class="cat-qb__rule-remove"
										aria-label={`Remove ${label}`}
										onClick={() => onChange(withRuleRemoved(condition, i - 1))}
									/>
								)}
							</div>
							{source && (
								<div class="cat-qb__rule">
									<RuleMatcher
										rule={rule}
										source={source}
										label={label}
										onChange={(next) =>
											i === 0 ? setFirst(next) : onChange(withRuleChanged(condition, i - 1, next))}
									/>
								</div>
							)}
						</li>
					);
				})}
			</ol>
			{extra < INTAKE_EXTRA_RULES_MAX && sources.length > 0 && (
				<div class="cat-offer__add">
					<Button
						label="Add a rule"
						icon={<Icon name="plus" size="xs" />}
						severity="neutral"
						variant="outlined"
						size="sm"
						onClick={() => onChange(withRuleAdded(condition, sources[sources.length - 1]))}
					/>
				</div>
			)}
		</div>
	);
}
