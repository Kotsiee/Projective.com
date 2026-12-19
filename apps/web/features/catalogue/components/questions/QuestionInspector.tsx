import type { JSX } from "preact";
import { Button, NumberInput, ToggleSwitch } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import {
	INTAKE_GUIDE_MINOR_MAX,
	type IntakeField,
	type IntakeFieldKind,
} from "@projective/types/services";
import { MONEY_FIELD, moneyDigits } from "@web/utils/money-field.ts";
import {
	canBeFollowed,
	hasOptions,
	INTAKE_KIND_LABELS,
	type IntakeNode,
} from "../../core/intake-model.ts";
import { signedMajorOf, signedMinorOf } from "../../core/pricing-model.ts";
import { FollowUpRules } from "./FollowUpRule.tsx";
import { AddQuestionMenu, KIND_ICONS } from "./QuestionPalette.tsx";

/** Who answers the questions: a buyer on the way to paying, or a freelancer applying to join. */
export type QuestionAudience = "buyer" | "freelancer";

/** Props for {@link QuestionInspector}. */
export interface QuestionInspectorProps {
	node: IntakeNode;
	/** Every question, in branch order. */
	fields: readonly IntakeField[];
	nodes: readonly IntakeNode[];
	/** The currency a guide price is in. */
	currency: string;
	audience: QuestionAudience;
	/** The list holds as many questions as it may. */
	full: boolean;
	/** Whether the question can step up or down among its siblings. */
	canStep: { up: boolean; down: boolean };
	onChange: (field: IntakeField) => void;
	onAddFollowUp: (parentId: string, kind: IntakeFieldKind) => void;
	onStep: (id: string, direction: "up" | "down") => void;
	onRemove: (id: string) => void;
}

/** A guide-price figure: whole units in, signed minor units out, held inside the schema's bounds. */
function GuidePrice(
	props: {
		id: string;
		label: string;
		minor: number | undefined;
		currency: string;
		onChange: (minor: number | undefined) => void;
	},
): JSX.Element {
	const max = signedMajorOf(INTAKE_GUIDE_MINOR_MAX, props.currency) ?? undefined;
	return (
		<div class="cat-sec__field">
			<label class="cat-sec__label" for={props.id}>{props.label}</label>
			<NumberInput
				{...MONEY_FIELD}
				{...moneyDigits(props.currency)}
				id={props.id}
				value={signedMajorOf(props.minor ?? 0, props.currency)}
				min={max === undefined ? undefined : -max}
				max={max}
				onValueChange={(whole) => {
					const minor = signedMinorOf(whole, props.currency) ?? 0;
					props.onChange(minor === 0 ? undefined : minor);
				}}
			/>
		</div>
	);
}

/**
 * The guide price a question moves (Decision #780, after #522's number pricing): each option of a
 * choice, a Yes, or each unit of a number past those included. Only a buyer's questions are priced; it
 * guides a quote request, and the price the seller sends (or the listing's own) is the one charged.
 */
function GuidePricing(
	props: { field: IntakeField; currency: string; onChange: (field: IntakeField) => void },
): JSX.Element | null {
	const { field, currency, onChange } = props;
	const base = `cat-qi-${field.id}`;
	const patch = (next: Partial<IntakeField>) => onChange({ ...field, ...next });
	const note = (
		<p class="cat-sec__hint">
			Moves the guide buyers see when they ask for a quote. It never changes a fixed price, and the
			price you send is the one charged.
		</p>
	);

	if (hasOptions(field.kind)) {
		return (
			<>
				<ul class="cat-qi__prices" role="list">
					{field.options.map((option, i) => (
						<li key={option.value} class="cat-qi__price">
							<GuidePrice
								id={`${base}-opt-${i}`}
								label={option.label.trim() || `Option ${i + 1}`}
								minor={option.priceMinor}
								currency={currency}
								onChange={(priceMinor) =>
									patch({
										options: field.options.map((o, j) => (j === i ? { ...o, priceMinor } : o)),
									})}
							/>
						</li>
					))}
				</ul>
				{note}
			</>
		);
	}

	if (field.kind === "boolean") {
		return (
			<>
				<GuidePrice
					id={`${base}-yes`}
					label="A Yes adds"
					minor={field.yesPriceMinor}
					currency={currency}
					onChange={(yesPriceMinor) => patch({ yesPriceMinor })}
				/>
				{note}
			</>
		);
	}

	if (field.kind !== "number") return null;
	const unitWord = field.unit ? field.unit.replace(/s$/, "") : "unit";
	return (
		<>
			<ToggleSwitch
				value={!!field.pricing}
				onValueChange={(on) =>
					patch({
						pricing: on
							? {
								model: "linear",
								perUnitMinor: field.pricing?.perUnitMinor ?? 0,
								includedUnits: field.pricing?.includedUnits ?? 0,
							}
							: undefined,
					})}
				label="Each unit moves the guide"
			/>
			{field.pricing && (
				<div class="cat-offer__row">
					<GuidePrice
						id={`${base}-perunit`}
						label={`Per ${unitWord}`}
						minor={field.pricing.perUnitMinor}
						currency={currency}
						onChange={(minor) =>
							field.pricing &&
							patch({ pricing: { ...field.pricing, perUnitMinor: minor ?? 0 } })}
					/>
					<div class="cat-sec__field">
						<label class="cat-sec__label" for={`${base}-included`}>Included</label>
						<NumberInput
							id={`${base}-included`}
							class="cat-offer__count"
							value={field.pricing.includedUnits}
							min={0}
							onValueChange={(v) =>
								field.pricing &&
								patch({ pricing: { ...field.pricing, includedUnits: Math.max(0, v ?? 0) } })}
						/>
					</div>
				</div>
			)}
			{note}
		</>
	);
}

/**
 * QuestionInspector — the right rail's settings for the selected question (Decision #780): whether
 * it must be answered, the guide price its answers move (a buyer's questions only), when a follow-up
 * is asked (one or more rules, all or any), its own follow-ups, and its place among its siblings. The
 * question's wording, hint, example answer and options stay on its card, so each value has one control.
 * Sections are separated by space and a section-header register, never boxed (DESIGN_SYSTEM anti-card).
 */
export function QuestionInspector(props: QuestionInspectorProps): JSX.Element {
	const { node, fields, nodes, currency, audience, full, canStep } = props;
	const { field } = node;
	const isFollowUp = node.parentId !== null;
	const name = `${isFollowUp ? "Follow-up" : "Question"} ${node.index + 1}`;
	const title = field.label.trim() || "Untitled question";
	const followUps = nodes.filter((n) => n.parentId === field.id).length;
	const priced = audience === "buyer" &&
		(hasOptions(field.kind) || field.kind === "boolean" || field.kind === "number");
	const patch = (next: Partial<IntakeField>) => props.onChange({ ...field, ...next });

	return (
		<section class="cat-qi" aria-labelledby="cat-qi-h">
			<header class="cat-qi__head">
				<span class="cat-qi__kind">
					<Icon name={KIND_ICONS[field.kind]} size="sm" />
					{name} · {INTAKE_KIND_LABELS[field.kind]}
				</span>
				<h3 class="cat-qi__title" id="cat-qi-h">{title}</h3>
			</header>

			<div class="cat-qi__group">
				<ToggleSwitch
					value={field.required}
					onValueChange={(required) => patch({ required })}
					label="Must be answered"
				/>
			</div>

			{priced && (
				<div class="cat-qi__group">
					<h4 class="cat-qi__group-head">Guide price</h4>
					<GuidePricing field={field} currency={currency} onChange={props.onChange} />
				</div>
			)}

			{isFollowUp && field.condition && (
				<div class="cat-qi__group">
					<h4 class="cat-qi__group-head">When it is asked</h4>
					<FollowUpRules
						field={field}
						condition={field.condition}
						fields={fields}
						name={name}
						onChange={(condition) => patch({ condition })}
					/>
				</div>
			)}

			{canBeFollowed(field) && (
				<div class="cat-qi__group">
					<h4 class="cat-qi__group-head">Follow-ups</h4>
					<p class="cat-sec__hint">
						{followUps === 0
							? "Ask something more only when this answer calls for it."
							: `${followUps} ${
								followUps === 1 ? "follow-up hangs" : "follow-ups hang"
							} under this question.`}
					</p>
					{!full && (
						<div class="cat-offer__add">
							<AddQuestionMenu
								label="Add follow-up"
								menuLabel={`Follow-up types for ${name}`}
								onPick={(kind) => props.onAddFollowUp(field.id, kind)}
							/>
						</div>
					)}
				</div>
			)}

			<div class="cat-qi__group cat-qi__moves">
				<Button
					label="Move up"
					icon={<Icon name="arrow-up" size="xs" />}
					severity="neutral"
					variant="outlined"
					size="sm"
					disabled={!canStep.up}
					onClick={() => props.onStep(field.id, "up")}
				/>
				<Button
					label="Move down"
					icon={<Icon name="arrow-down" size="xs" />}
					severity="neutral"
					variant="outlined"
					size="sm"
					disabled={!canStep.down}
					onClick={() => props.onStep(field.id, "down")}
				/>
				<Button
					label={followUps > 0 ? "Remove with follow-ups" : "Remove"}
					icon={<Icon name="trash" size="xs" />}
					severity="danger"
					variant="outlined"
					size="sm"
					onClick={() => props.onRemove(field.id)}
				/>
			</div>
		</section>
	);
}
