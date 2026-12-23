import type { JSX } from "preact";
import { useRef } from "preact/hooks";
import { useSignal } from "@preact/signals";
import {
	ActionButton,
	InputText,
	LineListEditor,
	NumberInput,
	type NumberInputProps,
	type Option,
	Select,
	Textarea,
	ToggleSwitch,
} from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { currencyExponent, toMinorUnits } from "@projective/types/finance";
import {
	DELIVERY_AMOUNT_MAX,
	formatDeliveryTime,
	limitSeats,
	MAX_STAGE_SEATS,
	MAX_STAGE_TASKS,
	normaliseSeats,
	parseDeliveryTime,
	ROLE_INSTRUCTIONS_MAX,
	ROLE_NAME_REQUIRED,
	ROLES_EXCEED_SEATS,
	roleSeatMax,
	seatBudgetOf,
	SESSION_DURATION_UNITS,
	STAGE_DELIVERY_UNITS,
	STAGE_TASK_MAX,
} from "../../types/projects-types.ts";
import type { DeliveryUnit, StageSetup, StageStaffingRole } from "../../types/projects-types.ts";
import { FieldGuard, fieldStatus, isTouched } from "../../core/setup-validation.ts";
import { stageReshapeEpoch } from "../../core/setup-store.ts";
import { Field, FieldGroup, FieldProblem, newRowId } from "./setup-primitives.tsx";
import {
	COUNT_FIELD,
	DELIVERY_UNIT_OPTIONS,
	minorUnit,
	MONEY_FIELD,
	ROLE_BONUS_HINT,
	ROLE_INSTRUCTIONS_PLACEHOLDER,
	roleBonusLabel,
	roleInstructionsLabel,
	seatsLine,
	toMajor,
} from "./setup-format.ts";

/**
 * SetupStageEditors — the editors nested inside one stage's configuration: its default checklist, its
 * delivery time, its seats and the named roles that take them, and the three-state NDA override.
 *
 * Shared by {@link StageFields} (a stage in the run) and the flat Details section (the root stage of an
 * engagement that is not broken into stages), so both surfaces edit a stage with one control each.
 */

/** What every editor here needs: the stage, and a way to fold an edit into it. */
interface StageEditorProps {
	stage: StageSetup;
	onPatch: (patch: Partial<StageSetup>) => void;
}

// #region Default task list
/** The checklist every new ticket on a stage starts with: the shared {@link LineListEditor}. */
export function TaskList({ stage, onPatch }: StageEditorProps): JSX.Element {
	return (
		<Field label="Default task list" hint="Every new ticket starts with these steps.">
			<LineListEditor
				lines={stage.tasks}
				onChange={(tasks) => onPatch({ tasks })}
				newId={() => newRowId("task")}
				label="Default task list"
				itemLabel="step"
				placeholder="Add a step…"
				max={MAX_STAGE_TASKS}
				maxLength={STAGE_TASK_MAX}
			/>
		</Field>
	);
}
// #endregion

// #region Delivery time
/**
 * How long a stage takes, as a number and a unit; on a session, how long one sitting lasts.
 *
 * The stage stores one phrase ("2 weeks"), which this writes and reads back. Text that is not a length
 * of time, such as the deliverables a listing puts there, stays exactly as it is and is shown under the
 * control until somebody sets a time.
 */
export function DeliveryTimeField(
	{ stage, onPatch, id, session }: StageEditorProps & { id: string; session: boolean },
): JSX.Element {
	const units = session ? SESSION_DURATION_UNITS : STAGE_DELIVERY_UNITS;
	const saved = parseDeliveryTime(stage.milestone, units);
	// The unit picked before there is a number for it to belong to.
	const picked = useSignal<DeliveryUnit>(session ? "minute" : "week");
	const unit = saved?.unit ?? picked.value;
	const label = session ? "Duration" : "Delivery time";
	const kept = saved ? "" : stage.milestone.trim();
	const keptId = `${id}-kept`;

	const write = (amount: number | null, next: DeliveryUnit) => {
		picked.value = next;
		if (amount !== null) onPatch({ milestone: formatDeliveryTime({ amount, unit: next }) });
		// Leaving an empty box empty clears a time, and never the text that was there instead of one.
		else if (saved) onPatch({ milestone: "" });
	};

	return (
		<Field label={label} htmlFor={id}>
			{/* Remounted when a preset rewrites the stage, so both halves show the draft's time. */}
			<div class="psu-amount" key={stageReshapeEpoch.value}>
				<NumberInput
					{...COUNT_FIELD}
					icon="clock"
					id={id}
					value={saved?.amount ?? null}
					onValueChange={(v: number | null) => write(v, unit)}
					min={1}
					max={DELIVERY_AMOUNT_MAX}
					arrowBounds={false}
					aria-describedby={kept ? keptId : undefined}
				/>
				<Select
					options={DELIVERY_UNIT_OPTIONS.filter((o) => units.includes(o.value as DeliveryUnit))}
					value={unit}
					onValueChange={(v: string) => write(saved?.amount ?? null, v as DeliveryUnit)}
					aria-label={`${label} unit`}
				/>
			</div>
			{kept && <p class="psu-note" id={keptId}>Now “{kept}”. Setting a time replaces it.</p>}
		</Field>
	);
}
// #endregion

// #region Seats and roles
/**
 * A whole number of seats that is never blank: an emptied box goes back to the fewest it may hold, so
 * what it shows is always what the stage holds.
 */
function SeatStepper(
	{ value, min, onValueChange, ...rest }:
		& Omit<NumberInputProps, "value" | "onValueChange" | "min">
		& { value: number; min: number; onValueChange: (seats: number) => void },
): JSX.Element {
	const seats = useSignal<number | null>(value);
	return (
		<NumberInput
			{...COUNT_FIELD}
			icon="members"
			{...rest}
			value={seats}
			min={min}
			onValueChange={(v: number | null) => {
				const next = v ?? min;
				seats.value = next;
				onValueChange(next);
			}}
		/>
	);
}

/**
 * Who a stage takes on: whether its seats are limited, how many there are, and the named roles that
 * share them.
 *
 * One line under the switch always says where the seats stand, and it is the only place that does: open
 * to anyone, how many are still unassigned, or that the roles take too many. The last cannot be reached
 * from these controls, which stop at the limit; a stage saved before the rule can still arrive that way.
 */
export function StageCapacityGroup(
	{ stage, onPatch, id, currency }: StageEditorProps & { id: string; currency: string },
): JSX.Element {
	const budget = seatBudgetOf(stage);
	const limited = stage.capacity === "limited";
	const lineId = `${id}-seats-line`;

	return (
		<FieldGroup id={`${id}-capacity-head`} label="Capacity & resourcing">
			<div class="psu-seats">
				<ToggleSwitch
					size="sm"
					label="Limit seats"
					value={limited}
					onValueChange={(on: boolean) =>
						onPatch(on ? limitSeats(stage, stage.seatCount) : normaliseSeats("unlimited", null))}
					aria-describedby={lineId}
				/>
				{limited && (
					<div class="psu-seats__count">
						<Field label="Seats" htmlFor={`${id}-seats`}>
							<SeatStepper
								key={stageReshapeEpoch.value}
								id={`${id}-seats`}
								value={stage.seatCount ?? 1}
								onValueChange={(seats) => onPatch(limitSeats(stage, seats))}
								min={Math.min(MAX_STAGE_SEATS, Math.max(1, budget.assigned))}
								max={MAX_STAGE_SEATS}
								aria-describedby={lineId}
							/>
						</Field>
					</div>
				)}
				<p
					class={budget.over > 0 ? "psu-field__problem" : "psu-seats__line"}
					data-status={budget.over > 0 ? "required" : undefined}
					id={lineId}
					role="status"
				>
					{budget.over > 0 ? ROLES_EXCEED_SEATS : seatsLine(budget)}
				</p>
			</div>

			<StageRoleList stage={stage} currency={currency} onPatch={onPatch} />
		</FieldGroup>
	);
}

/**
 * Named roles this stage staffs.
 *
 * Distinct from the project-level roles a Direct Deliverable takes: these hang off one stage, and a
 * project may have several sets of them. An empty list is a real answer — the stage is then an
 * unnamed pool governed by its seat settings alone.
 *
 * On a stage with fixed seats every stepper stops at the seats nobody has taken, so the roles can never
 * add up past the limit ({@link seatBudgetOf}).
 */
function StageRoleList(
	{ stage, onPatch, currency }: StageEditorProps & { currency: string },
): JSX.Element {
	const exponent = currencyExponent(currency);
	const budget = seatBudgetOf(stage);
	/** The role just added, until its name box has taken the caret. */
	const added = useRef<string | null>(null);

	const patchRole = (id: string, patch: Partial<StageStaffingRole>) => {
		onPatch({ roles: stage.roles.map((r) => (r.id === id ? { ...r, ...patch } : r)) });
	};

	const add = () => {
		const id = newRowId("srole");
		added.current = id;
		onPatch({
			roles: [...stage.roles, { id, name: "", quantity: 1, description: "", budgetCents: null }],
		});
	};

	const focusAdded = (id: string) => (row: HTMLLIElement | null) => {
		if (row === null || added.current !== id) return;
		added.current = null;
		row.querySelector("input")?.focus();
	};

	return (
		<Field
			label="Named roles"
			hint={`Leave empty for one open pool. ${ROLE_BONUS_HINT}`}
		>
			{stage.roles.length > 0 && (
				<ul class="psu-sroles" role="list">
					{stage.roles.map((role: StageStaffingRole) => {
						const key = `stage:${stage.id}:role:${role.id}:name`;
						const problemId = `psu-staffing-${role.id}-problem`;
						const unnamed = !role.name.trim() && isTouched(key);
						return (
							<li key={role.id} class="psu-srole" ref={focusAdded(role.id)}>
								<div class="psu-srole__row">
									<FieldGuard fieldKey={key} class="psu-srole__grow">
										<InputText
											value={role.name}
											onValueChange={(name: string) => patchRole(role.id, { name })}
											block
											maxLength={120}
											placeholder="e.g. Lead designer"
											aria-label="Role name"
											aria-describedby={unnamed ? problemId : undefined}
											status={fieldStatus(key, role.name.trim() ? "default" : "required")}
										/>
										<FieldProblem
											id={problemId}
											text={unnamed ? ROLE_NAME_REQUIRED : null}
											status="required"
										/>
									</FieldGuard>
									<SeatStepper
										class="psu-srole__seats"
										value={role.quantity}
										onValueChange={(quantity) => patchRole(role.id, { quantity })}
										min={1}
										max={roleSeatMax(budget, role.quantity)}
										aria-label={`Seats for ${role.name.trim() || "this role"}`}
									/>
									<button
										type="button"
										class="psu-stage__remove"
										aria-label={`Remove ${role.name.trim() || "role"}`}
										onClick={() => onPatch({ roles: stage.roles.filter((r) => r.id !== role.id) })}
									>
										<Icon name="trash" />
									</button>
								</div>
								<div class="psu-srole__row">
									<NumberInput
										{...MONEY_FIELD}
										class="psu-srole__price"
										value={toMajor(role.budgetCents, currency)}
										onValueChange={(v: number | null) =>
											patchRole(role.id, { budgetCents: toMinorUnits(v, currency) })}
										currency={currency}
										maxFractionDigits={exponent}
										minFractionDigits={exponent}
										precisionStep={minorUnit(currency)}
										suffix="bonus"
										aria-label={roleBonusLabel(role.name)}
									/>
									<Textarea
										class="psu-srole__grow"
										value={role.description}
										onValueChange={(description: string) => patchRole(role.id, { description })}
										rows={1}
										autoResize
										maxLength={ROLE_INSTRUCTIONS_MAX}
										placeholder={ROLE_INSTRUCTIONS_PLACEHOLDER}
										aria-label={roleInstructionsLabel(role.name)}
									/>
								</div>
							</li>
						);
					})}
				</ul>
			)}
			<ActionButton
				label="Add role"
				icon="plus"
				disabled={budget.unassigned === 0}
				onClick={add}
			/>
		</Field>
	);
}
// #endregion

// #region NDA override
/**
 * The per-stage NDA override, as THREE states.
 *
 * `null` inherits the project's own term, which is not the same as "not required": a copied boolean
 * goes stale the moment the project-level term changes, and nothing would then say which of the two
 * the stage actually meant. So the control offers Inherit / Required / Not required, and Inherit is
 * what a stage nobody has thought about carries.
 */
export function ndaOverrideOptions(projectRequiresNda: boolean): Option[] {
	return [
		{
			value: "inherit",
			label: `Follow the project (${projectRequiresNda ? "NDA required" : "no NDA"})`,
		},
		{ value: "required", label: "Require an NDA for this stage" },
		{ value: "none", label: "No NDA for this stage" },
	];
}

/** The stored override as the option value the NDA `Select` binds — `null` reads as Inherit. */
export function ndaOverrideValue(value: boolean | null): string {
	if (value === null) return "inherit";
	return value ? "required" : "none";
}

/** The NDA `Select`'s option value back as the stored override — Inherit writes `null`. */
export function ndaOverrideFrom(value: string): boolean | null {
	if (value === "required") return true;
	if (value === "none") return false;
	return null;
}
// #endregion
