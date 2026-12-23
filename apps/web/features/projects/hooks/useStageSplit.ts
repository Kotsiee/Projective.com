import { type ReadonlySignal, useSignal } from "@preact/signals";
import type { SplitSegment } from "@projective/ui/fields";
import { formatMoney } from "@projective/types/finance";
import type { ProjectSetup } from "../types/projects-types.ts";
import { patchSetup } from "../core/setup-state.ts";
import { markStagesReshaped } from "../core/setup-store.ts";
import {
	amountsFromShares,
	priceStage,
	retotal,
	sharesOf,
	shareStage,
	shownShares,
	type SplitOutcome,
	type SplitStage,
	splitStages,
	splitTotal,
	withSplitAmounts,
} from "../core/stage-split.ts";

/**
 * useStageSplit — the one split behind the Stages section: the total and bar above the list, and the
 * amount, share and Hold in each stage's own header (Decisions #779, #796).
 *
 * The rules are `core/stage-split.ts`; this holds what is not saved (the owner's holds, the drag in
 * progress, the last thing worth saying) and writes the outcome onto the draft. The drag lives in a
 * signal read through {@link StageSplit.live}, so a pointer frame redraws the bar and the figures and
 * never the list, whose open stage carries a rich-text editor.
 */

// #region Types
/** What the bar and the headers draw: the saved split, or the drag in progress. */
export interface StageSplitFigures {
	segments: readonly SplitSegment[];
	/** Each stage's amount, in minor units. */
	amounts: readonly number[];
	/** Each stage's share as its header states it, in basis points; all zero at a zero total. */
	shares: readonly number[];
}

/** The last thing the split has to say. */
export interface StageSplitNotice {
	text: string;
	/** The stage whose header was refused; `null` when it is about the total. */
	refusedId: string | null;
}

/** The split, as the section and its rows use it. */
export interface StageSplit {
	/** The paid stages in list order; a personal stage is never one. */
	stages: readonly SplitStage[];
	/** Their sum, in minor units. */
	total: number;
	/** Whether there is anything to share between: two paid stages or more. */
	shared: boolean;
	notice: ReadonlySignal<StageSplitNotice | null>;
	/** The figures to draw now. Subscribes the component that calls it to the drag. */
	live: () => StageSplitFigures;
	drag: (next: readonly SplitSegment[]) => void;
	settle: (next: readonly SplitSegment[]) => void;
	setTotal: (minor: number) => void;
	setAmount: (stageId: string, minor: number) => void;
	setShare: (stageId: string, bp: number) => void;
	hold: (stageId: string, on: boolean) => void;
}
// #endregion

export function useStageSplit(setup: ProjectSetup, itemLabel: string): StageSplit {
	const pinned = useSignal<ReadonlySet<string>>(new Set());
	const preview = useSignal<StageSplitFigures | null>(null);
	const notice = useSignal<StageSplitNotice | null>(null);

	const currency = setup.budget.currency;
	const stages = splitStages(setup, pinned.value);
	const total = splitTotal(stages);
	const amounts = stages.map((stage) => stage.amount);
	const bar = sharesOf(amounts);
	const saved: StageSplitFigures = {
		segments: stages.map((stage, i) => ({
			key: stage.id,
			label: stage.name.trim() || `${itemLabel} ${i + 1}`,
			bp: bar[i],
			held: stage.held,
		})),
		amounts,
		shares: shownShares(stages),
	};

	const write = (next: readonly number[]) => {
		preview.value = null;
		patchSetup({ stages: withSplitAmounts(setup.stages, stages, next) });
		markStagesReshaped();
	};

	/** Write an outcome, or say why not beside the control that asked (`stageId`, or the total). */
	const apply = (outcome: SplitOutcome, stageId: string | null) => {
		if (!outcome.ok) {
			notice.value = { text: outcome.reason, refusedId: stageId };
			return;
		}
		const next = outcome.amounts.reduce((sum, amount) => sum + amount, 0);
		// Pricing one stage moves others the reader may not be looking at, so what the total did is said.
		notice.value = stageId === null || stages.length < 2 ? null : {
			text: `${next === total ? "Total kept at" : "Total is now"} ${formatMoney(next, currency)}.`,
			refusedId: null,
		};
		write(outcome.amounts);
	};

	const at = (stageId: string) => stages.findIndex((stage) => stage.id === stageId);

	return {
		stages,
		total,
		shared: stages.length > 1,
		notice,
		live: () => {
			const dragged = preview.value;
			return dragged && dragged.segments.length === stages.length ? dragged : saved;
		},
		drag: (next) => {
			const shares = next.map((segment) => segment.bp);
			// Back where it started (Escape, or a drag returned): the saved figures, not a copy of them.
			preview.value = shares.every((bp, i) => bp === bar[i])
				? null
				: { segments: next, amounts: amountsFromShares(stages, shares, total), shares };
		},
		settle: (next) => {
			notice.value = null;
			write(amountsFromShares(stages, next.map((segment) => segment.bp), total));
		},
		setTotal: (minor) => apply(retotal(stages, minor), null),
		setAmount: (stageId, minor) => apply(priceStage(stages, at(stageId), minor), stageId),
		setShare: (stageId, bp) => apply(shareStage(stages, at(stageId), bp), stageId),
		hold: (stageId, on) => {
			const next = new Set(pinned.value);
			if (on) next.add(stageId);
			else next.delete(stageId);
			pinned.value = next;
			// A refusal is usually about a hold, so changing one is the answer to it.
			notice.value = null;
		},
	};
}
