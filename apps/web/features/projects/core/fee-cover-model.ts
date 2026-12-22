import { type FeeTerms, publishedFeeTerms, stageFeeFor } from "@projective/types/finance/fee";
import {
	lockedStagePriceIds,
	pricedAtProjectLevel,
	projectPriceLocked,
} from "../types/projects-types.ts";
import type { ProjectSetup, ProjectSetupPatch } from "../types/projects-types.ts";
import type { PreviewStage } from "./escrow-preview-model.ts";

/**
 * fee-cover-model — the fee breakdown's "Cover seller commission" switch (Decisions #777, #794).
 *
 * **What it is not.** It is not a fee setting. The freelancer's commission is always charged to the
 * payee at release, in the published brackets on what the same client has released to them before
 * (`finance-model.md` §1.1, Decision #764), and no project carries a "who pays" column. Nothing here
 * changes what the fee engine charges.
 *
 * **What it is.** A pricing aid: the prices at which a freelancer new to this client is still released
 * at least the amount the owner quoted, taking the stages in order exactly as the escrow preview does. An
 * owner who wants to "cover" the commission does it the only way the rules allow: by pricing it in.
 * Every figure comes from {@link stageFeeFor}, the one function the escrow panel, the checkout and the
 * SQL mirror share, so the aid cannot promise a payout the release would not pay.
 *
 * **On is read, never stored.** Turning the switch on writes the covering prices into the form as
 * ordinary stage prices, so what it replaced is remembered as {@link QuotedPrice}s. A quote counts only
 * while its stage still carries the exact price written for it. So a price typed since is a new quote, a
 * discarded edit turns the switch off, and turning it on again never raises a price already raised.
 *
 * A stage whose price is locked (somebody has taken a seat on it) keeps its price: it is listed, never
 * rewritten, and the stages after it start from where its own release leaves them.
 *
 * Card processing has no counterpart here: Projective absorbs it (Decision #531 (A)), so there is no
 * choice to model.
 */

// #region Types
/** A stage as the aid reads it: the escrow preview's own row. */
export type CoverableStage = Pick<PreviewStage, "id" | "position" | "priceCents">;

/** One priced stage under the aid. */
export interface CoveredStage {
	id: string;
	/** 1-based position in the form's list. */
	position: number;
	/** The amount the owner quoted: what the freelancer is released when the commission is covered. */
	baseCents: number;
	/** The price that releases at least {@link baseCents}; equal to it on a locked stage. */
	coveredCents: number;
	/** Whether the stage's price is locked by an onboarded seat, so the aid leaves it as it is. */
	locked: boolean;
}

/** The covering prices for one configuration. */
export interface CommissionCoverPlan {
	/** Every priced stage, in execution order. Unpriced stages have nothing to gross up. */
	stages: CoveredStage[];
	/** Whether the covering prices differ from the quoted ones at all. */
	changes: boolean;
}

/** What the switch replaced on one stage: the amount quoted, and the price written over it. */
export type QuotedPrice = Pick<CoveredStage, "id" | "position" | "baseCents" | "coveredCents">;

/** Where the switch stands for the prices now in the form. */
export interface CommissionCover {
	/** Whether every price in the form is the one that covers the commission on what was quoted. */
	on: boolean;
	plan: CommissionCoverPlan;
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
	stages: readonly CoverableStage[],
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
			baseCents: stage.priceCents,
			coveredCents,
			locked,
		});
		releasedCents += coveredCents;
	}
	return { stages: covered, changes: covered.some((s) => s.coveredCents !== s.baseCents) };
}
// #endregion

// #region Switch
/**
 * What the owner quoted for a stage: the remembered amount while the form still carries the price written
 * over it, else the price itself. A stage added since the last save changes its id when it is saved, so
 * its place in the list stands in for one that no longer matches.
 */
function quotedCents(stage: CoverableStage, quotes: readonly QuotedPrice[]): number | null {
	const quote = quotes.find((q) => q.id === stage.id) ??
		quotes.find((q) => q.position === stage.position);
	return quote && quote.coveredCents === stage.priceCents ? quote.baseCents : stage.priceCents;
}

/** Read the switch off the prices in the form and the quotes it remembers. */
export function commissionCoverOf(
	stages: readonly CoverableStage[],
	currency: string,
	lockedIds: ReadonlySet<string>,
	quotes: readonly QuotedPrice[],
): CommissionCover {
	const plan = commissionCoverPlan(
		stages.map((stage) => ({
			id: stage.id,
			position: stage.position,
			// A locked price is the one somebody agreed to, whatever it was before.
			priceCents: lockedIds.has(stage.id) ? stage.priceCents : quotedCents(stage, quotes),
		})),
		currency,
		lockedIds,
	);
	const now = new Map(stages.map((stage) => [stage.id, stage.priceCents]));
	return { on: plan.changes && plan.stages.every((s) => now.get(s.id) === s.coveredCents), plan };
}

/** The stages whose price nobody may move: every seated one, or a Task's only price once it is taken. */
export function lockedCoverIds(
	setup: ProjectSetup,
	stages: readonly CoverableStage[],
): ReadonlySet<string> {
	return projectPriceLocked(setup)
		? new Set(stages.map((stage) => stage.id))
		: lockedStagePriceIds(setup, setup.stages);
}

/**
 * The form edit that moves the switch: the covering prices on, the quoted ones off. A Task is priced by
 * its Budget, so its one price goes there; anything else keeps its price on the stage.
 */
export function coverPatch(
	setup: ProjectSetup,
	plan: CommissionCoverPlan,
	on: boolean,
): ProjectSetupPatch {
	const prices = new Map(
		plan.stages.filter((s) => !s.locked).map((s) => [s.id, on ? s.coveredCents : s.baseCents]),
	);
	if (pricedAtProjectLevel(setup.structure)) {
		const [amountCents] = prices.values();
		return amountCents === undefined ? {} : { budget: { amountCents } };
	}
	return {
		stages: setup.stages.map((stage) => {
			const unitPriceCents = prices.get(stage.id);
			return unitPriceCents === undefined ? stage : { ...stage, unitPriceCents };
		}),
	};
}
// #endregion
