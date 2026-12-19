import { lockedStagePriceIds } from "../types/projects-types.ts";
import type { ProjectSetup, StageSetup } from "../types/projects-types.ts";

/**
 * stage-split — the Total-per-ticket split on the Stages section of `/projects/[slug]/details`
 * (Decision #779): one total, laid across the paid stages by the shared `SplitBar`, with any stage
 * held at a figure the owner typed. Pure: every function returns numbers or a refusal in words.
 *
 * **The record is the amount, never the share.** Each stage stores a fixed price in minor units
 * (`project_stages.unit_price_cents`); the shares the bar draws are derived from those amounts on
 * every render and are never saved. So pricing by the total, pricing each stage by hand, and a mix
 * of the two all write the same column, and a stage priced by hand simply changes the total.
 *
 * **A held stage keeps its amount.** The owner can hold a stage at its figure, and a stage with a
 * freelancer onboarded is held for good (`lockedStagePriceIds`): retyping the total or dragging the
 * bar moves only the stages that are not held, and a total below what the held stages already cost
 * is refused rather than taken out of them.
 *
 * **A personal stage is not in the split.** It carries no price at all (Decision #779), so it is
 * neither a segment nor part of the total.
 *
 * **Parts truncate and the remainder goes to the last stage that moves**, so the parts always sum
 * back to the total exactly: 1,000.01 over 30/40/30 is 300.00 · 400.00 · 300.01.
 */

// #region Model
/** One stage as the split sees it. */
export interface SplitStage {
	id: string;
	name: string;
	/** The stage's price in minor units; an unpriced stage counts as 0. */
	amount: number;
	/** Kept at its amount by the owner's hold or a lock. */
	held: boolean;
	/** Held because a freelancer is onboarded: the owner cannot release it. */
	locked: boolean;
}

/** The outcome of a re-total: the new amounts in split order, or why it was refused. */
export type SplitOutcome =
	| { ok: true; amounts: number[] }
	| { ok: false; reason: string };

/** The basis points a whole split sums to. */
export const SPLIT_BP = 10_000;

/** Whether a stage is priced at all: every stage but a personal one. */
export function isPaidStage(stage: Pick<StageSetup, "personal">): boolean {
	return stage.personal !== true;
}

/**
 * The paid stages, in list order, with whether each is held. `pinned` is the owner's holds, by
 * stage id; a locked stage is held whether or not it is pinned.
 */
export function splitStages(setup: ProjectSetup, pinned: ReadonlySet<string>): SplitStage[] {
	const locked = lockedStagePriceIds(setup, setup.stages);
	return setup.stages.filter(isPaidStage).map((stage) => ({
		id: stage.id,
		name: stage.name,
		amount: stage.unitPriceCents ?? 0,
		held: pinned.has(stage.id) || locked.has(stage.id),
		locked: locked.has(stage.id),
	}));
}

/** The total the split stands for: the sum of the paid stages' amounts. */
export function splitTotal(stages: readonly Pick<SplitStage, "amount">[]): number {
	return stages.reduce((sum, stage) => sum + stage.amount, 0);
}
// #endregion

// #region Arithmetic
/**
 * Lay `total` minor units across `weights`: each part truncated, the leftover on the last part, so
 * the parts sum to the total. All-zero weights split it evenly.
 */
export function distribute(total: number, weights: readonly number[]): number[] {
	if (weights.length === 0) return [];
	const whole = Math.max(0, Math.round(total));
	const sum = weights.reduce((a, b) => a + Math.max(0, b), 0);
	const parts = sum > 0
		? weights.map((w) => Math.floor((whole * Math.max(0, w)) / sum))
		: weights.map(() => Math.floor(whole / weights.length));
	const used = parts.reduce((a, b) => a + b, 0);
	parts[parts.length - 1] += whole - used;
	return parts;
}

/**
 * Each amount's share of their sum, in basis points that sum to exactly {@link SPLIT_BP}: floored,
 * then the leftover points go to the largest remainders (ties to the earlier stage). A zero sum is an
 * even split, the leftover on the last.
 */
export function sharesOf(amounts: readonly number[]): number[] {
	if (amounts.length === 0) return [];
	const sum = amounts.reduce((a, b) => a + b, 0);
	if (sum <= 0) return distribute(SPLIT_BP, amounts.map(() => 0));
	const exact = amounts.map((a) => (a * SPLIT_BP) / sum);
	const shares = exact.map(Math.floor);
	let left = SPLIT_BP - shares.reduce((a, b) => a + b, 0);
	const order = exact
		.map((value, index) => ({ index, rest: value - Math.floor(value) }))
		.sort((a, b) => b.rest - a.rest || a.index - b.index);
	for (const { index } of order) {
		if (left <= 0) break;
		shares[index] += 1;
		left -= 1;
	}
	return shares;
}

/** What the held stages already cost. */
function heldSum(stages: readonly SplitStage[]): number {
	return stages.reduce((sum, stage) => sum + (stage.held ? stage.amount : 0), 0);
}

/**
 * Re-total the split: the held stages keep their amounts, and the rest share what is left by their
 * current proportions (evenly when none is priced yet).
 */
export function retotal(stages: readonly SplitStage[], total: number): SplitOutcome {
	const moving = stages.filter((stage) => !stage.held);
	if (moving.length === 0) {
		return { ok: false, reason: "Every stage is held. Release one to change the total." };
	}
	const fixed = heldSum(stages);
	if (total < fixed) {
		return { ok: false, reason: "The total is less than the held stages already cost." };
	}
	const parts = distribute(total - fixed, moving.map((stage) => stage.amount));
	let next = 0;
	return { ok: true, amounts: stages.map((stage) => stage.held ? stage.amount : parts[next++]) };
}

/**
 * The amounts a dragged bar stands for: the held stages keep theirs, and the rest share what is left
 * of `total` by their basis points on the bar.
 */
export function amountsFromShares(
	stages: readonly SplitStage[],
	bp: readonly number[],
	total: number,
): number[] {
	const moving = stages.flatMap((stage, i) => stage.held ? [] : [bp[i] ?? 0]);
	const parts = distribute(Math.max(0, total - heldSum(stages)), moving);
	let next = 0;
	return stages.map((stage) => stage.held ? stage.amount : parts[next++]);
}

/** The stage list with the split's amounts written onto its paid stages, in split order. */
export function withSplitAmounts(
	stages: readonly StageSetup[],
	split: readonly SplitStage[],
	amounts: readonly number[],
): StageSetup[] {
	const byId = new Map(split.map((stage, i) => [stage.id, amounts[i]] as const));
	return stages.map((stage) => {
		const amount = byId.get(stage.id);
		return amount === undefined || amount === stage.unitPriceCents
			? stage
			: { ...stage, unitPriceCents: amount };
	});
}
// #endregion
