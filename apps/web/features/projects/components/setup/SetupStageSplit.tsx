import type { JSX } from "preact";
import { useComputed, useSignal } from "@preact/signals";
import {
	formatSplitPercent,
	NumberInput,
	SplitBar,
	type SplitSegment,
	ToggleButton,
} from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { currencyExponent, formatMoney, toMinorUnits } from "@projective/types/finance";
import type { ProjectSetup } from "../../types/projects-types.ts";
import { patchSetup } from "../../core/setup-state.ts";
import { markStagesReshaped, setupDraft } from "../../core/setup-store.ts";
import {
	amountsFromShares,
	isPaidStage,
	retotal,
	sharesOf,
	type SplitStage,
	splitStages,
	splitTotal,
	withSplitAmounts,
} from "../../core/stage-split.ts";
import { Field } from "./setup-primitives.tsx";
import { minorUnit, MONEY_FIELD, toMajor } from "./setup-format.ts";

/**
 * SetupStageSplit — the Total-per-ticket split at the head of the Stages section (Decision #779): type
 * one total, then drag the shared `SplitBar` to lay it across the paid stages, or hold any stage at
 * the figure typed in its own row and let the rest share what is left. Pricing a stage by hand in
 * its row stays the other way in; the two are one record, because each stage saves a fixed amount
 * and the bar's shares are derived from those amounts on every render (`core/stage-split.ts`).
 *
 * Offered only where the owner prices two or more stages; a personal stage is never a segment. A
 * stage with a freelancer onboarded is held for good and says so in its row.
 *
 * The total box is bound to a read-only computed over the draft, so it shows the live sum after a
 * stage is priced by hand, and the owner's figure reaches the split only on commit (Enter or leaving
 * the box), never per keystroke: a total passing through "1" on its way to "1000" would otherwise
 * flatten every proportion it passed.
 */
export function SetupStageSplit(
	{ setup, itemLabel }: { setup: ProjectSetup; itemLabel: string },
): JSX.Element | null {
	const pinned = useSignal<ReadonlySet<string>>(new Set());
	const preview = useSignal<readonly SplitSegment[] | null>(null);
	const status = useSignal<string | null>(null);
	const totalShown = useComputed(() => {
		const draft = setupDraft.value;
		if (!draft) return null;
		const paid = draft.stages.filter(isPaidStage);
		return toMajor(
			splitTotal(paid.map((s) => ({ amount: s.unitPriceCents ?? 0 }))),
			draft.budget.currency,
		);
	});

	const stages = splitStages(setup, pinned.value);
	if (stages.length < 2) return null;

	const currency = setup.budget.currency;
	const exponent = currencyExponent(currency);
	const total = splitTotal(stages);
	const shares = sharesOf(stages.map((stage) => stage.amount));
	const segments: readonly SplitSegment[] = preview.value ?? stages.map((stage, i) => ({
		key: stage.id,
		label: stage.name || `${itemLabel} ${i + 1}`,
		bp: shares[i],
		held: stage.held,
	}));
	const amounts = preview.value
		? amountsFromShares(stages, preview.value.map((segment) => segment.bp), total)
		: stages.map((stage) => stage.amount);
	const label = setup.format === "pipeline" ? "Total per ticket" : "Total budget";

	const write = (next: readonly number[]) => {
		patchSetup({ stages: withSplitAmounts(setup.stages, stages, next) });
		markStagesReshaped();
	};

	const onTotal = (major: number | null) => {
		const minor = toMinorUnits(major, currency);
		if (minor === null) return;
		const outcome = retotal(stages, minor);
		if (!outcome.ok) {
			status.value = outcome.reason;
			return;
		}
		status.value = null;
		write(outcome.amounts);
	};

	const onCommit = (next: readonly SplitSegment[]) => {
		preview.value = null;
		write(amountsFromShares(stages, next.map((segment) => segment.bp), total));
	};

	const toggleHold = (stage: SplitStage, hold: boolean) => {
		const next = new Set(pinned.value);
		if (hold) next.add(stage.id);
		else next.delete(stage.id);
		pinned.value = next;
	};

	return (
		<div class="psu-split" role="group" aria-label={`${label} split`}>
			<Field
				label={label}
				htmlFor="psu-split-total"
				hint={`One total, laid across the ${itemLabel}s below. Drag the bar to share it out, or hold a ${itemLabel} at its own price. Each ${itemLabel} saves a fixed amount.`}
			>
				<NumberInput
					{...MONEY_FIELD}
					id="psu-split-total"
					value={totalShown}
					onValueChange={onTotal}
					currency={currency}
					maxFractionDigits={exponent}
					minFractionDigits={exponent}
					precisionStep={minorUnit(currency)}
				/>
			</Field>

			<SplitBar
				class="psu-split__bar"
				value={segments}
				legend={false}
				readOnly={total === 0}
				onValueChange={(next) => (preview.value = next)}
				onCommit={onCommit}
				aria-label={`How the ${label.toLowerCase()} is shared across the ${itemLabel}s`}
			/>

			<ul class="psu-split__rows" aria-label={`${label} by ${itemLabel}`}>
				{stages.map((stage, i) => (
					<li class="psu-split__row" key={stage.id}>
						<span class="psu-split__name">{segments[i]?.label}</span>
						<span class="psu-split__amount">
							{formatMoney(amounts[i], currency)}
							<span class="psu-split__share">· {formatSplitPercent(segments[i]?.bp ?? 0)}</span>
						</span>
						{stage.locked
							? (
								<span class="psu-split__fixed">
									<Icon name="lock" size="sm" aria-hidden="true" />
									Staffed
								</span>
							)
							: (
								<ToggleButton
									class="psu-split__hold"
									value={stage.held}
									onValueChange={(hold: boolean) => toggleHold(stage, hold)}
									onLabel="Held"
									offLabel="Hold"
									onIcon={<Icon name="lock" size="sm" />}
									offIcon={<Icon name="unlock" size="sm" />}
									aria-label={`Hold ${segments[i]?.label} at ${
										formatMoney(stage.amount, currency)
									}`}
								/>
							)}
					</li>
				))}
			</ul>

			<p class="psu-split__status" role="status" aria-live="polite">
				{status.value ?? (total === 0 ? "Type a total to share it across the bar." : "")}
			</p>
		</div>
	);
}
