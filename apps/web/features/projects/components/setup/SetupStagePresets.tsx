import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { NumberInput } from "@projective/ui/fields";
import { Tooltip } from "@projective/ui/feedback";
import { currencyExponent, toMinorUnits } from "@projective/types/finance";
import { cumulativeStageCents } from "../../types/projects-types.ts";
import type { ProjectSetup } from "../../types/projects-types.ts";
import { patchSetup } from "../../core/setup-state.ts";
import { markStagesReshaped } from "../../core/setup-store.ts";
import {
	applyStagePreset,
	splitStagesEvenly,
	STAGE_PRESETS,
	type StagePreset,
	type StageReshape,
} from "../../core/stage-presets.ts";
import { Field, newStageId } from "./setup-primitives.tsx";
import { minorUnit, MONEY_FIELD, toMajor } from "./setup-format.ts";

/**
 * SetupStagePresets — the one-press structures at the head of the Stages section: type one total,
 * then lay it across a single delivery, a 50 / 50 kickoff and delivery, or a 30 / 40 / 30 run, or
 * split it evenly over the stages already there. Every stage stays editable afterwards; a preset is a
 * starting point, never a mode.
 *
 * The arithmetic and the guards are `core/stage-presets.ts`: a preset reshapes in place and never
 * removes a stage, a frozen price is never rewritten, and the parts always sum back to the total.
 * A preset that would be refused renders `aria-disabled` with its reason as the tooltip, the same
 * pattern as a locked Preview tab, so the explanation stays reachable by keyboard and pointer alike.
 *
 * The total is the form's own scratch figure, not a stored field: a staged engagement's budget is
 * derived from its stage prices on save (`rolledUpBudget`), so once the total is split the stages are
 * the record and the figure seeds itself from their sum.
 */

/** A probe id for the refusal check, which must not consume the form's real draft ids. */
const PROBE_ID = () => "preset-probe";

export function SetupStagePresets(
	{ setup, itemLabel }: { setup: ProjectSetup; itemLabel: string },
): JSX.Element {
	const currency = setup.budget.currency;
	const exponent = currencyExponent(currency);
	const total = useSignal<number | null>(toMajor(cumulativeStageCents(setup.stages), currency));
	const status = useSignal<string | null>(null);
	const totalMinor = total.value === null ? null : toMinorUnits(total.value, currency);
	const label = setup.format === "pipeline" ? "Total per ticket" : "Total budget";

	const commit = (result: StageReshape, done: string) => {
		if (!result.ok) {
			status.value = result.reason;
			return;
		}
		patchSetup({ stages: result.stages });
		markStagesReshaped();
		status.value = done;
	};

	const onPreset = (preset: StagePreset) =>
		commit(
			applyStagePreset(setup, preset, totalMinor, itemLabel, newStageId),
			totalMinor === null
				? `${preset.label} set up. Add a total to price the ${itemLabel}s.`
				: `${preset.label} set up and priced ${preset.shares}.`,
		);

	const evenRefusal = totalMinor === null ? "Add a total to split." : (() => {
		const probe = splitStagesEvenly(setup, totalMinor);
		return probe.ok ? null : probe.reason;
	})();

	return (
		<div class="psu-presets" role="group" aria-label={`${itemLabel} structure`}>
			<div class="psu-presets__total">
				<Field
					label={label}
					htmlFor="psu-presets-total"
					hint={`Type one total, then pick a structure or split it evenly. Each ${itemLabel} stays editable.`}
				>
					<NumberInput
						{...MONEY_FIELD}
						id="psu-presets-total"
						value={total}
						onValueChange={(v: number | null) => {
							total.value = v;
							status.value = null;
						}}
						currency={currency}
						maxFractionDigits={exponent}
						minFractionDigits={exponent}
						precisionStep={minorUnit(currency)}
					/>
				</Field>
			</div>

			<div class="psu-presets__options">
				{STAGE_PRESETS.map((preset) => {
					const probe = applyStagePreset(setup, preset, totalMinor, itemLabel, PROBE_ID);
					const refusal = probe.ok ? null : probe.reason;
					const button = (
						<button
							type="button"
							class="psu-preset"
							aria-disabled={refusal ? "true" : undefined}
							onClick={() => (refusal ? (status.value = refusal) : onPreset(preset))}
						>
							<span class="psu-preset__label">{preset.label}</span>
							<span class="psu-preset__shares">{preset.shares}</span>
						</button>
					);
					return refusal
						? (
							<Tooltip key={preset.key} content={refusal} placement="bottom">
								{button}
							</Tooltip>
						)
						: <span key={preset.key} class="psu-preset__slot">{button}</span>;
				})}
				{setup.stages.length >= 2 && (
					<Tooltip
						content={evenRefusal ?? `Give each ${itemLabel} an equal share`}
						placement="bottom"
					>
						<button
							type="button"
							class="psu-add psu-add--sm"
							aria-disabled={evenRefusal ? "true" : undefined}
							onClick={() => {
								if (evenRefusal || totalMinor === null) {
									status.value = evenRefusal;
									return;
								}
								commit(
									splitStagesEvenly(setup, totalMinor),
									`Split evenly across ${setup.stages.length} ${itemLabel}s.`,
								);
							}}
						>
							Split total evenly
						</button>
					</Tooltip>
				)}
			</div>

			<p class="psu-presets__status" role="status" aria-live="polite">{status.value ?? ""}</p>
		</div>
	);
}
