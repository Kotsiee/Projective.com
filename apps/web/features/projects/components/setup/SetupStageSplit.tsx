import type { JSX } from "preact";
import { useComputed } from "@preact/signals";
import { NumberInput, SplitBar } from "@projective/ui/fields";
import { useMaskFigures } from "@projective/ui/utils/screen-share";
import { currencyExponent, toMinorUnits } from "@projective/types/finance";
import type { ProjectSetup } from "../../types/projects-types.ts";
import { setupDraft } from "../../core/setup-store.ts";
import { isPaidStage, splitTotal } from "../../core/stage-split.ts";
import type { StageSplit } from "../../hooks/useStageSplit.ts";
import { Field } from "./setup-primitives.tsx";
import { minorUnit, MONEY_FIELD, toMajor } from "./setup-format.ts";
import { STAGE_TONES } from "./SetupStageHeader.tsx";

/**
 * SetupStageSplit — the overview at the head of the Stages section (Decisions #779, #796): the total,
 * and the shared `SplitBar` that lays it across the paid stages. It lists no stage of its own. Each
 * stage's amount, share and Hold are in its header in the list below, whose number wears the tone of
 * its segment here; both ends draw one split (`hooks/useStageSplit.ts`), so a drag moves the figures as
 * it goes.
 *
 * Offered only where the owner prices two or more stages; a personal stage is never a segment.
 *
 * The total box is bound to a read-only computed over the draft, so it shows the live sum after a
 * stage is priced by hand, and the owner's figure reaches the split only on commit (Enter or leaving
 * the box), never per keystroke: a total passing through "1" on its way to "1000" would otherwise
 * flatten every proportion it passed.
 */
export function SetupStageSplit(
	{ setup, itemLabel, split }: { setup: ProjectSetup; itemLabel: string; split: StageSplit },
): JSX.Element {
	const totalShown = useComputed(() => {
		const draft = setupDraft.value;
		if (!draft) return null;
		const paid = draft.stages.filter(isPaidStage);
		return toMajor(
			splitTotal(paid.map((s) => ({ amount: s.unitPriceCents ?? 0 }))),
			draft.budget.currency,
		);
	});

	const currency = setup.budget.currency;
	const exponent = currencyExponent(currency);
	const label = setup.format === "pipeline" ? "Total per ticket" : "Total budget";
	const mask = useMaskFigures();
	const notice = split.notice.value;
	// A refusal of one stage's own figure is said in that stage's row instead.
	const said = notice && notice.refusedId === null
		? mask(notice.text)
		: split.total === 0
		? "Type a total to share it out."
		: "";

	return (
		<div class="psu-split" role="group" aria-label={`${label} split`}>
			<Field
				label={label}
				htmlFor="psu-split-total"
				hint={`Set one total, then drag the bar to share it out. Hold keeps a ${itemLabel} at its price.`}
			>
				<NumberInput
					{...MONEY_FIELD}
					id="psu-split-total"
					value={totalShown}
					onValueChange={(major: number | null) => {
						const minor = toMinorUnits(major, currency);
						if (minor !== null) split.setTotal(minor);
					}}
					currency={currency}
					maxFractionDigits={exponent}
					minFractionDigits={exponent}
					precisionStep={minorUnit(currency)}
				/>
			</Field>

			<SplitBar
				class="psu-split__bar"
				value={split.live().segments}
				tones={STAGE_TONES}
				legend={false}
				readOnly={split.total === 0}
				onValueChange={split.drag}
				onCommit={split.settle}
				aria-label={`How the ${label.toLowerCase()} is shared across the ${itemLabel}s`}
			/>

			<p class="psu-split__status" role="status" aria-live="polite">
				{said}
			</p>
		</div>
	);
}
