import type { JSX } from "preact";
import { InputText, NumberInput, SelectButton } from "@projective/ui/fields";
import { RichTextEditor } from "@projective/ui/editor";
import { useMaskFigures } from "@projective/ui/utils/screen-share";
import { currencyExponent, toMinorUnits } from "@projective/types/finance";
import {
	columnsForProjectType,
	pricedAtProjectLevel,
	PROJECT_PRICE_LOCK_REASON,
	PROJECT_TITLE_REQUIRED,
	projectPriceLocked,
	type ProjectTypeChoice,
	projectTypeOf,
	SHAPE_LOCK_REASON,
	shapeLocked,
} from "../../types/projects-types.ts";
import type { ProjectSetup } from "../../types/projects-types.ts";
import { budgetSectionLabel } from "../../core/setup-sections.ts";
import { patchSetup } from "../../core/setup-state.ts";
import { stageReshapeEpoch } from "../../core/setup-store.ts";
import { belowMinimumNote } from "@features/payments/core/service-fee.ts";
import { fieldStatus } from "../../core/setup-validation.ts";
import { Field, FieldProblem, Note, Section } from "./setup-primitives.tsx";
import { DeliveryModelField } from "@web/components/DeliveryModelField.tsx";
import { PROJECT_DELIVERY_MODELS, PROJECT_MODEL_HELP } from "@web/utils/delivery-models.ts";
import {
	LEGACY_HOURLY_NOTE,
	minorUnit,
	MONEY_FIELD,
	SESSION_KIND_OPTIONS,
	SESSION_PROJECT_MODELS,
	SESSION_TYPE_VALUE,
	toMajor,
} from "./setup-format.ts";

/**
 * SetupBriefSection — the brief: what the engagement is called and what shape it takes (Basics), the
 * scope a freelancer judges their fit against (Description), and the project-level price a stage-less
 * Direct Deliverable carries (Budget).
 */

// #region Basics
/**
 * The three shape axes, held consistent in ONE patch, from the ONE type the owner picked.
 *
 * This replaces a pair of controls — a two-segment Type selector and a "Break this into stages"
 * toggle — that between them encoded three products in four combinations, one of which (a pipeline
 * with stages off) had no name anywhere in the product. The toggle is gone and the missing third
 * product, Task, is a segment: `columnsForProjectType` is the single mapping onto the stored pair,
 * and it is the same one the create write uses, so a Task minted from a profile and a Task converted
 * here are the same row.
 *
 * `structure` and `sessionKind` are each meaningful inside one format only, so a change that left
 * either behind would let the ladder and the section set disagree about what is being sold — which
 * is why all three are written together rather than patched one at a time.
 *
 * `session` never reaches here as a destination: {@link SESSION_PROJECT_MODELS} is only ever offered on a project
 * that already is one, where re-picking it is the value it already holds and fires no change.
 */
function shapeForProjectType(
	type: ProjectTypeChoice,
): Pick<ProjectSetup, "format" | "structure" | "sessionKind"> {
	return { ...columnsForProjectType(type), sessionKind: "none" };
}

/** Identity and shape. */
export function BasicsSection(
	{ setup, hint }: { setup: ProjectSetup; hint?: string },
): JSX.Element {
	/*
	 * The one type this engagement reads as, and it is a DERIVATION rather than a stored field: the
	 * columns are the truth and `projectTypeOf` is what turns them into the word the owner chose.
	 * `null` is the session — a shape this form can describe and never offer — and the selector shows
	 * it the value it already holds.
	 */
	const type = projectTypeOf(setup.format, setup.structure);
	/*
	 * The shape freeze, and why the control is LOCKED rather than removed.
	 *
	 * Absence is how this form expresses a capability that does not apply. This is the other case: the
	 * shape is still the owner's, it is simply no longer theirs to CHANGE, and hiding it would delete
	 * the answer along with the control — an owner returning to a staffed pipeline would find no
	 * statement anywhere of what they are selling. Locked keeps the value on screen and puts the
	 * reason next to it.
	 *
	 * ONE control to freeze now, where there used to be two. The type selector and the has-stages
	 * toggle each wrote part of the same shape, so freezing one while leaving the other open was a
	 * lock somebody could walk around by turning stages off — stranding every freelancer hired onto
	 * stages 2..n. Collapsing them into the three-way selector removes that hazard by construction.
	 */
	const shapeFrozen = shapeLocked(setup);
	// Order is Type -> Title, and it is a sequence rather than an arrangement: the type decides WHICH
	// sections the rest of the form renders, so answering it first means the page stops changing
	// shape underneath the owner once they start writing. The name is the thing they are most likely
	// to revise later, which is why it no longer leads.
	return (
		<Section sectionKey="basics" title="Basics">
			<Field
				label="Project name"
				htmlFor="psu-title"
				fieldKey="title"
				requirement={hint}
				problem={setup.title.trim() ? undefined : PROJECT_TITLE_REQUIRED}
			>
				<InputText
					id="psu-title"
					value={setup.title}
					onValueChange={(next: string) => patchSetup({ title: next })}
					placeholder="Name the engagement"
					block
					maxLength={160}
					status={fieldStatus("title", setup.title.trim() ? "default" : "required")}
				/>
			</Field>

			{
				/*
				 * Picking **Task** is what turns milestones off and **One-off** is what turns them on: the
				 * three models are the whole question, and `shapeForProjectType` writes the stored pair.
				 * Once a freelancer is onboarded the cards stay on screen, disabled, with the reason under
				 * them, because the owner still needs to read what they are selling.
				 */
			}
			<DeliveryModelField
				models={setup.format === "session" ? SESSION_PROJECT_MODELS : PROJECT_DELIVERY_MODELS}
				value={type ?? SESSION_TYPE_VALUE}
				onChange={(next) => {
					// `session` is only ever the value already held, so a change to it is not a change.
					if (next !== SESSION_TYPE_VALUE) patchSetup(shapeForProjectType(next));
				}}
				help={PROJECT_MODEL_HELP}
				locked={shapeFrozen ? SHAPE_LOCK_REASON : undefined}
			/>

			{setup.format === "session" && (
				<Field label="Session kind" hint="A group session seats a cohort in the same booking.">
					<SelectButton
						options={SESSION_KIND_OPTIONS}
						value={setup.sessionKind === "group" ? "group" : "normal"}
						onValueChange={(v: string | string[]) =>
							patchSetup({ sessionKind: v as ProjectSetup["sessionKind"] })}
						aria-label="Session kind"
					/>
				</Field>
			)}
		</Section>
	);
}
// #endregion

// #region Description
const DESCRIPTION_NOTE_ID = "psu-description-note";

/** The engagement's scope, as prose a freelancer judges their fit against. */
export function DescriptionSection(
	{ setup, hint }: { setup: ProjectSetup; hint?: string },
): JSX.Element {
	return (
		<Section sectionKey="description" title="Description">
			{
				/*
				 * Keyed on the uuid, never the slug. Quill owns its DOM after mount, so the key decides
				 * when the editor is rebuilt — and a title-derived slug moves on the first rename, which
				 * would tear down and re-seed the editor in the middle of the sentence that caused it.
				 */
			}
			<div class="psu-validated">
				<RichTextEditor
					key={setup.id}
					value={setup.description}
					onValueChange={(description: string) => patchSetup({ description })}
					placeholder="Describe the work, its goals and its context…"
					minRows={5}
					aria-label="Project description"
					aria-describedby={hint ? DESCRIPTION_NOTE_ID : undefined}
				/>
				{
					/*
					 * The ladder's own sentence, said once, here. A note rather than the amber gate: the
					 * ladder counts a description and does not require one, so publishing never waits on it.
					 */
				}
				<FieldProblem id={DESCRIPTION_NOTE_ID} text={hint} status="note" />
			</div>
		</Section>
	);
}
// #endregion

// #region Budget
/**
 * What the engagement pays, at the project level — rendered only where no stage carries that figure.
 *
 * The section is WITHHELD from a staged run and from a flat project alike, because each of those
 * already prices itself somewhere the money path can see: a staged run prices every stage, and a flat
 * one prices its root stage inside the Details section. `finance.fn_hold_ticket_escrow` reads
 * `COALESCE(t.unit_price_cents, ps.unit_price_cents)`, so a project-level amount beside either of
 * those would be a second figure that no escrow hold ever consults — two answers to what the work
 * costs, with nothing on the page to say which one is being charged.
 *
 * What is left is the Direct Deliverable, which has no stage at all and so has nowhere else to put
 * its price. {@link pricedAtProjectLevel} is that rule, and it is the SAME predicate `pricingSatisfied`
 * branches on, so this section is present exactly when the ladder requires the field inside it.
 *
 * The amount is only a problem while NOTHING anywhere is priced. A project that prices every stage
 * individually has satisfied the pricing rung, and painting its empty project-level field amber would
 * be reporting a requirement the ladder beside it says is met.
 */
export function BudgetSection(
	{ setup, hint }: { setup: ProjectSetup; hint?: string },
): JSX.Element | null {
	const mask = useMaskFigures();
	// Defensive, not the rule: `setupSections` is what decides, and it withholds both this section and
	// its nav row from one predicate. The guard is here so the component cannot be mounted directly
	// into a shape it would give a second, uncharged price to.
	if (!pricedAtProjectLevel(setup.structure)) return null;

	const session = setup.format === "session";
	const currency = setup.budget.currency;
	const exponent = currencyExponent(currency);
	/*
	 * `projectPriceLocked`, not `lockedStagePriceIds`, and the two are not interchangeable here.
	 * This section renders only for the one structure that prices itself at the PROJECT level — the
	 * role-staffed Direct Deliverable — and on that shape `lockedStagePriceIds` returns an empty set
	 * by design, because the figure the escrow hold reads is this one and not a stage's. Asking the
	 * stage rule would leave this field open on exactly the shape it governs.
	 */
	const priceLocked = projectPriceLocked(setup);
	const tooLow = belowMinimumNote(
		setup.budget.amountCents,
		currency,
		session ? "booking" : "project",
	);

	return (
		<Section sectionKey="budget" title={budgetSectionLabel(setup)}>
			{
				/*
				 * No `.psu-row` around a lone field: that class is a two-column grid, so a single child
				 * leaves an empty half-width column beside it.
				 *
				 * Currency has moved to Advanced Options, where the brief puts it — it is set once, is
				 * usually inherited from the owner's own display preference, and does not belong in the
				 * reading path of a form somebody fills in every time.
				 */
			}
			<Field
				label={session ? "Rate per session" : "Amount"}
				htmlFor="psu-budget-amount"
				fieldKey="budget.amount"
				requirement={priceLocked ? undefined : hint}
				hint={priceLocked ? PROJECT_PRICE_LOCK_REASON : undefined}
			>
				<NumberInput
					{...MONEY_FIELD}
					// Remounted when the fee breakdown reprices the Task (`stageReshapeEpoch`).
					key={`budget-${stageReshapeEpoch.value}`}
					id="psu-budget-amount"
					value={toMajor(setup.budget.amountCents, currency)}
					onValueChange={(v: number | null) =>
						patchSetup({ budget: { amountCents: toMinorUnits(v, currency) } })}
					currency={currency}
					maxFractionDigits={exponent}
					minFractionDigits={exponent}
					precisionStep={minorUnit(currency)}
					// A locked field is never also accused of being unfinished. The `gate` ramp means "this
					// is what publishing is waiting on", and a figure the owner is forbidden to change is not
					// something they can be waiting to supply — painting it amber would name an action that
					// does not exist. Unlocked, this is the original verdict unchanged.
					disabled={priceLocked}
					status={fieldStatus(
						"budget.amount",
						!priceLocked && setup.budget.amountCents === null ? "gate" : "default",
					)}
				/>
			</Field>

			{!priceLocked && tooLow && <Note>{mask(tooLow)}</Note>}

			{setup.budget.budgetType === "hourly_cap" && <Note>{LEGACY_HOURLY_NOTE}</Note>}

			{session && (
				<Note>
					{setup.stages.length === 0
						? "No sessions scheduled yet."
						: `${setup.stages.length} session${setup.stages.length === 1 ? "" : "s"} scheduled`}
				</Note>
			)}
		</Section>
	);
}
// #endregion
