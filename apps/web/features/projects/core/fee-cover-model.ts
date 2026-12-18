import {
	buyerTotalFor,
	type FeeTerms,
	publishedFeeTerms,
	stageFeeFor,
} from "@projective/types/finance/fee";
import type { PreviewStage } from "./escrow-preview-model.ts";

/**
 * fee-cover-model — the live panel's "who covers the commission" aid (Decision #777).
 *
 * **What it is not.** It is not a fee setting. The freelancer's commission is always charged to the
 * payee at release, in the published brackets on what the same client has released to them before
 * (`finance-model.md` §1.1, Decision #764), and no project carries a "who pays" column. Nothing here is
 * stored, and nothing here changes what the fee engine charges.
 *
 * **What it is.** A pricing aid: the prices at which a freelancer new to this client is still released
 * at least the price the owner set, taking the stages in order exactly as the escrow preview does. An
 * owner who wants to "cover" the commission does it the only way the rules allow: by pricing it in.
 * Every figure comes from {@link stageFeeFor}, the one function the escrow panel, the checkout and the
 * SQL mirror share, so the aid cannot promise a payout the release would not pay.
 *
 * A stage whose price is locked (somebody has taken a seat on it, `lockedStagePriceIds`) keeps its price:
 * it is listed, never rewritten, and the stages after it start from where its own release leaves them.
 *
 * Card processing has no counterpart here: Projective absorbs it (Decision #531 (A)), so there is no
 * choice to model.
 */

// #region Types
/** Who the panel shows covering the freelancer's commission. A what-if, never a stored value. */
export type CommissionCover = "payee" | "client";

/** One priced stage under the aid. */
export interface CoveredStage {
	id: string;
	/** 1-based position in the form's list. */
	position: number;
	name: string;
	/** The price the owner set — what the freelancer should be released when the commission is covered. */
	baseCents: number;
	/** The price that releases at least {@link baseCents}; equal to it on a locked stage. */
	coveredCents: number;
	/** What a freelancer new to this client is released at {@link coveredCents}. */
	netCents: number;
	/** Whether the stage's price is locked by an onboarded seat, so the aid leaves it as it is. */
	locked: boolean;
}

/** The aid's whole answer for one configuration. */
export interface CommissionCoverPlan {
	/** Every priced stage, in execution order. Unpriced stages have nothing to gross up. */
	stages: CoveredStage[];
	/** The prices as set, summed. */
	baseTotalCents: number;
	/** The covering prices, summed. */
	coveredTotalCents: number;
	/** What covering adds across every stage. */
	extraCents: number;
	/** What a freelancer new to this client is released across every stage at the covering prices. */
	netTotalCents: number;
	/**
	 * What a freelancer new to this client is released across every stage at the prices as set: the
	 * figure the panel states while the freelancer pays the commission.
	 */
	baseNetTotalCents: number;
	/** What the client funds at the prices as set, service fees included. */
	baseBuyerCents: number;
	/** What the client funds at the covering prices: the service fee rises with the price. */
	coveredBuyerCents: number;
	/** Whether applying the plan would change any price at all. */
	changes: boolean;
	/** How many priced stages keep their price because it is locked. */
	lockedCount: number;
}
// #endregion

// #region Gross-up
/** What a freelancer is released at `priceCents`, given what this client has released to them before. */
export function netAt(priceCents: number, releasedCents: number, terms: FeeTerms): number {
	return priceCents - stageFeeFor(priceCents, releasedCents, terms);
}

/**
 * The lowest price at which a freelancer whose running total with this client is `releasedCents` is
 * released at least `netCents`.
 *
 * What is released never falls as the price rises: one more minor unit adds at most a fraction of a
 * unit of commission before the single truncation, and the minimum only ever caps the fee at the price
 * itself. So the lowest such price is found by doubling an upper bound and halving the gap.
 */
export function grossUpFor(netCents: number, releasedCents: number, terms: FeeTerms): number {
	if (netCents <= 0) return Math.max(netCents, 0);
	let low = netCents;
	if (netAt(low, releasedCents, terms) >= netCents) return low;
	let high = netCents * 2;
	while (netAt(high, releasedCents, terms) < netCents) high *= 2;
	// Invariant: netAt(low) < target ≤ netAt(high).
	while (high - low > 1) {
		const mid = low + Math.floor((high - low) / 2);
		if (netAt(mid, releasedCents, terms) >= netCents) high = mid;
		else low = mid;
	}
	return high;
}
// #endregion

// #region Plan
/**
 * The covering prices for the preview's stages, taken in the order the escrow preview releases them.
 * `lockedIds` are the stages whose price may not change (`lockedStagePriceIds`).
 */
export function commissionCoverPlan(
	stages: readonly Pick<PreviewStage, "id" | "position" | "name" | "priceCents">[],
	currency: string,
	lockedIds: ReadonlySet<string>,
): CommissionCoverPlan {
	const terms = publishedFeeTerms(currency);
	const covered: CoveredStage[] = [];
	let releasedCents = 0;
	for (const stage of stages) {
		if (stage.priceCents === null) continue;
		const locked = lockedIds.has(stage.id);
		const coveredCents = locked
			? stage.priceCents
			: grossUpFor(stage.priceCents, releasedCents, terms);
		covered.push({
			id: stage.id,
			position: stage.position,
			name: stage.name,
			baseCents: stage.priceCents,
			coveredCents,
			netCents: netAt(coveredCents, releasedCents, terms),
			locked,
		});
		releasedCents += coveredCents;
	}
	const baseTotalCents = covered.reduce((sum, s) => sum + s.baseCents, 0);
	const coveredTotalCents = covered.reduce((sum, s) => sum + s.coveredCents, 0);
	// The same run at the prices as set: the brackets climb with what is released, so each stage's net
	// depends on the base prices before it, not on the covering ones.
	let baseReleasedCents = 0;
	let baseNetTotalCents = 0;
	for (const stage of covered) {
		baseNetTotalCents += netAt(stage.baseCents, baseReleasedCents, terms);
		baseReleasedCents += stage.baseCents;
	}
	return {
		stages: covered,
		baseTotalCents,
		coveredTotalCents,
		extraCents: coveredTotalCents - baseTotalCents,
		netTotalCents: covered.reduce((sum, s) => sum + s.netCents, 0),
		baseNetTotalCents,
		baseBuyerCents: covered.reduce((sum, s) => sum + buyerTotalFor(s.baseCents, currency), 0),
		coveredBuyerCents: covered.reduce((sum, s) => sum + buyerTotalFor(s.coveredCents, currency), 0),
		changes: covered.some((s) => s.coveredCents !== s.baseCents),
		lockedCount: covered.filter((s) => s.locked).length,
	};
}

/**
 * The stage list with the plan's covering prices written in. Only an unlocked stage whose price still
 * equals the base the plan was drawn from is rewritten, so a price the owner changed in between is
 * never overwritten by a stale plan.
 */
export function applyCoverPlan<S extends { id: string; unitPriceCents: number | null }>(
	stages: readonly S[],
	plan: CommissionCoverPlan,
): S[] {
	const byId = new Map(plan.stages.map((s) => [s.id, s]));
	return stages.map((stage) => {
		const planned = byId.get(stage.id);
		if (!planned || planned.locked || stage.unitPriceCents !== planned.baseCents) return stage;
		return { ...stage, unitPriceCents: planned.coveredCents };
	});
}

/**
 * The stage list with the prices a plan replaced put back, for Undo. A stage is restored only while it
 * still carries the covering price the plan wrote, so an edit made after applying is kept.
 */
export function revertCoverPlan<S extends { id: string; unitPriceCents: number | null }>(
	stages: readonly S[],
	plan: CommissionCoverPlan,
): S[] {
	const byId = new Map(plan.stages.map((s) => [s.id, s]));
	return stages.map((stage) => {
		const planned = byId.get(stage.id);
		if (!planned || planned.locked || stage.unitPriceCents !== planned.coveredCents) return stage;
		return { ...stage, unitPriceCents: planned.baseCents };
	});
}
// #endregion
