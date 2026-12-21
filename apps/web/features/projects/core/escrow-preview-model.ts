import {
	CLIENT_FEE_BP,
	clientFeeFor,
	platformFeeFor,
	publishedFeeTerms,
	stageFeeBp,
	stageFeeFor,
} from "@projective/types/finance/fee";
import { formatPercentBp } from "@projective/types/finance/format";
import { feeWords, publishedFees } from "@features/marketing/core/fee-schedule.ts";
import { belowMinimumNote } from "@features/payments/core/service-fee.ts";
import {
	blankStage,
	executionBands,
	hasStages,
	pricedAtProjectLevel,
	PROJECT_TYPE_LABEL,
	projectTypeOf,
} from "../types/projects-types.ts";
import type { ProjectSetup, ProjectVisibility, StageSetup } from "../types/projects-types.ts";

/**
 * escrow-preview-model — the pure projection of the money on `/projects/[slug]/details`: what the
 * configuration in hand costs, who funds what and when, and what a payee nets. The live preview's stage
 * figures, the pricing section's total and fees and the agreement's breakdown all read it (Decision
 * #781), and it is derived from the draft on each keystroke, so none of them can disagree with the form.
 *
 * **The money is finance-model.md's, not a display approximation.**
 *
 * - The buyer funds the stage price and the client's service fee on it (Decision #764), so every figure
 *   on their side is that whole, with the fee broken out beside it. Stripe's processing costs are
 *   Projective's (Decision #531 (A)).
 * - Commission is taken from the payee at release, in the published brackets on what the same client has
 *   released to them before — {@link stageFeeFor}, the one function every surface computes with. Nobody is
 *   hired yet while this is drawn, so the preview is one freelancer new to the client taking the stages in
 *   order: each stage starts where the one before it left them. The service fee is never shown as theirs.
 * - A team is paid as one payee and divides its net by its own split rule (§5). The client's form never
 *   sets that rule, so this model has no member split to project.
 *
 * Funding follows "no hold, no work" (Decision #165): a stage's escrow is held before anyone works it.
 * The first execution band — stage 1 plus any stage set to run alongside it — is what must be held for
 * work to start; a later stage is held when it opens, at once from the paying wallet when its
 * Chain Reaction ("Fund on arrival", Decision #210) is on, otherwise when the client funds it.
 */

// #region Types
/** The docked panel's element id, which the header band's toggle names in `aria-controls`. */
export const LIVE_PANEL_ID = "psu-live-panel";

/** When a stage's escrow is held, in the panel's own terms. */
export type StageFunding =
	/** In the first execution band: held before work on the engagement starts. */
	| "before_start"
	/** Later, with Fund on arrival on: held from the paying wallet as soon as it opens. */
	| "on_arrival"
	/** Later, with Fund on arrival off: held when the client funds it. */
	| "client_funds"
	/**
	 * A personal stage (Decision #779): the client side works it, so nothing is ever held for it. It keeps
	 * its place on the timeline and enters no figure: no price, no service fee, no commission.
	 */
	| "personal";

/** One stage of the preview timeline. */
export interface PreviewStage {
	id: string;
	/** 1-based position in the list, as the form numbers it. */
	position: number;
	name: string;
	/** The agreed price, the base of both fees; `null` while unpriced (distinct from free). */
	priceCents: number | null;
	/** The client's service fee on that price; `null` while unpriced. */
	clientFeeCents: number | null;
	/** What the buyer funds for it: the price and the service fee; `null` while unpriced. */
	buyerCents: number | null;
	/** The freelancer's commission on that price; `null` while unpriced. */
	feeCents: number | null;
	/** The one rate that commission is charged at; `null` when it spans two brackets or is the minimum. */
	feeBp: number | null;
	/** What the payee is released: price less the commission; `null` while unpriced. */
	netCents: number | null;
	/** Why it can't be funded at this price, when the price is below the lowest one; else `null`. */
	belowMinimum: string | null;
	/** The stage's delivery date as stored (`YYYY-MM-DD…`), or `null`. */
	deliveryDate: string | null;
	funding: StageFunding;
	/** The position of the stage it runs alongside, when it shares a band with an earlier one. */
	alongside: number | null;
}

/** Where the engagement sits on Explore, as the panel words it. */
export interface PreviewVisibility {
	/** Whether the engagement is still a draft (always unlisted while it is). */
	draft: boolean;
	/** The visibility the draft will publish to, or the live one once published. */
	target: ProjectVisibility;
}

/** The whole live projection. */
export interface EscrowPreview {
	title: string;
	currency: string;
	/** "Task" · "One-off" · "Pipeline", or `null` for a session (which has no type control). */
	typeLabel: string | null;
	/** A pipeline prices every stage per ticket; its totals are per ticket. */
	perTicket: boolean;
	/** Whether the engagement is broken into stages at all (a Task is one deliverable). */
	staged: boolean;
	session: boolean;
	visibility: PreviewVisibility;
	/** Every stage in position order, a personal one included as `funding: "personal"` with no money. */
	stages: PreviewStage[];
	/** What the buyer funds across every priced stage, service fees included; `null` while none is priced. */
	totalCents: number | null;
	/** The service fees inside {@link totalCents}; `null` while none is priced. */
	clientFeeTotalCents: number | null;
	/** Every priced stage's net, summed; `null` when nothing is priced yet. */
	netTotalCents: number | null;
	/** What the buyer must have held for work to start, service fees included; `null` if unpriced. */
	startCents: number | null;
	/** The service fees inside {@link startCents}; `null` if unpriced. */
	startClientFeeCents: number | null;
	/** The first band's nets, summed; `null` if unpriced. */
	startNetCents: number | null;
	/**
	 * What the buyer funds for every LATER stage, held as each one opens, service fees included; `null`
	 * while none of them is priced. With {@link startCents} it makes {@link totalCents}.
	 */
	laterCents: number | null;
	/** The service fees inside {@link laterCents}; `null` while none of those stages is priced. */
	laterClientFeeCents: number | null;
	/** The prices the owner set, summed, before any service fee: the base of both fees. */
	baseTotalCents: number | null;
	/** How many priced stages pay the capped service fee rather than the full rate. */
	cappedFeeCount: number;
	/** How many stages still have no price. */
	unpricedCount: number;
}
// #endregion

// #region Projection
/** The figures of one stage price, for both sides of it. */
export type StagePreviewMoney = Pick<
	PreviewStage,
	"clientFeeCents" | "buyerCents" | "feeCents" | "feeBp" | "netCents"
>;

const UNPRICED: StagePreviewMoney = {
	clientFeeCents: null,
	buyerCents: null,
	feeCents: null,
	feeBp: null,
	netCents: null,
};

/**
 * Both sides of one stage price, or all `null` while it is unpriced. `releasedCents` is what the same
 * client has released to the freelancer before it, which is where its commission starts.
 */
export function stageMoney(
	priceCents: number | null,
	currency: string,
	releasedCents = 0,
): StagePreviewMoney {
	if (priceCents === null) return UNPRICED;
	const terms = publishedFeeTerms(currency);
	const clientFeeCents = clientFeeFor(priceCents, currency);
	const feeCents = stageFeeFor(priceCents, releasedCents, terms);
	return {
		clientFeeCents,
		buyerCents: priceCents + clientFeeCents,
		feeCents,
		feeBp: stageFeeBp(priceCents, releasedCents, terms),
		netCents: priceCents - feeCents,
	};
}

/** Sum the non-null members, or `null` when every member is `null`. */
function sumPriced(values: readonly (number | null)[]): number | null {
	const priced = values.filter((v): v is number => v !== null);
	return priced.length === 0 ? null : priced.reduce((a, b) => a + b, 0);
}

/**
 * The stages the figures are read from. A flat engagement's one delivery unit is its root stage (the
 * form edits it as "Details"). A Task is priced by its Budget field ({@link pricedAtProjectLevel}), so
 * its root stage takes that amount: read off the stage, the figure would stay at the price the draft
 * was created with while the owner types a new one. A bought service's Task can carry its price on the
 * stage alone, so an empty Budget falls back to the stage there and nowhere else.
 */
function moneyStages(setup: ProjectSetup): readonly StageSetup[] {
	if (hasStages(setup.structure)) return setup.stages;
	const root = setup.stages.slice(0, 1);
	if (!pricedAtProjectLevel(setup.structure)) return root;
	const stage = root[0] ?? blankStage("root", "", 0);
	const bought = setup.kind === "service" ? stage.unitPriceCents : null;
	return [{ ...stage, unitPriceCents: setup.budget.amountCents ?? bought }];
}

/** Project a configuration into its figures. */
export function escrowPreviewOf(setup: ProjectSetup): EscrowPreview {
	const currency = setup.budget.currency;
	const staged = hasStages(setup.structure);
	// A booking of several seats is one hold, so a session's lowest price is the booking's.
	const unit = setup.format === "session"
		? "booking"
		: setup.format === "pipeline"
		? "ticket"
		: "stage";
	const source = moneyStages(setup);
	// A personal stage (Decision #779) holds nothing, so it has no line in the money preview; the rest
	// keep their own positions in the run.
	const bands = executionBands(
		source.map((stage, i) => ({ stage, i, parallel: stage.dependency === "parallel" }))
			.filter(({ stage }) => stage.personal !== true),
	);

	const stages: PreviewStage[] = [];
	let releasedCents = 0;
	bands.forEach((band, b) => {
		const lead = band[0].i + 1;
		for (const { stage, i } of band) {
			const money = stageMoney(stage.unitPriceCents, currency, releasedCents);
			releasedCents += stage.unitPriceCents ?? 0;
			stages.push({
				id: stage.id,
				position: i + 1,
				name: stage.name.trim(),
				priceCents: stage.unitPriceCents,
				...money,
				belowMinimum: belowMinimumNote(stage.unitPriceCents, currency, unit),
				deliveryDate: stage.deliveryDate,
				funding: b === 0 ? "before_start" : stage.chainReaction ? "on_arrival" : "client_funds",
				alongside: i + 1 === lead ? null : lead,
			});
		}
	});

	// The personal stages go back on the timeline at their own positions, holding nothing (Decisions
	// #777, #779), so the rail shows the whole run while every figure below reads paid stages only.
	source.forEach((stage, i) => {
		if (stage.personal !== true) return;
		stages.push({
			id: stage.id,
			position: i + 1,
			name: stage.name.trim(),
			priceCents: null,
			...UNPRICED,
			belowMinimum: null,
			deliveryDate: stage.deliveryDate,
			funding: "personal",
			alongside: null,
		});
	});
	stages.sort((a, b) => a.position - b.position);
	const paid = stages.filter((s) => s.funding !== "personal");

	const first = paid.filter((s) => s.funding === "before_start");
	const later = paid.filter((s) => s.funding !== "before_start");
	const type = projectTypeOf(setup.format, setup.structure);
	const draft = setup.status === "draft";

	return {
		title: setup.title.trim(),
		currency,
		typeLabel: type === null ? null : PROJECT_TYPE_LABEL[type],
		perTicket: setup.format === "pipeline",
		staged,
		session: setup.format === "session",
		visibility: { draft, target: draft ? setup.rules.visibility : setup.liveVisibility },
		stages,
		totalCents: sumPriced(paid.map((s) => s.buyerCents)),
		clientFeeTotalCents: sumPriced(paid.map((s) => s.clientFeeCents)),
		netTotalCents: sumPriced(paid.map((s) => s.netCents)),
		startCents: sumPriced(first.map((s) => s.buyerCents)),
		startClientFeeCents: sumPriced(first.map((s) => s.clientFeeCents)),
		startNetCents: sumPriced(first.map((s) => s.netCents)),
		laterCents: sumPriced(later.map((s) => s.buyerCents)),
		laterClientFeeCents: sumPriced(later.map((s) => s.clientFeeCents)),
		baseTotalCents: sumPriced(paid.map((s) => s.priceCents)),
		cappedFeeCount: paid.filter((s) => feeIsCapped(s.priceCents, s.clientFeeCents)).length,
		unpricedCount: paid.filter((s) => s.priceCents === null).length,
	};
}

/** Whether a stage's service fee is the per-stage cap rather than the full rate on its price. */
function feeIsCapped(priceCents: number | null, clientFeeCents: number | null): boolean {
	if (priceCents === null || clientFeeCents === null) return false;
	return clientFeeCents < platformFeeFor(priceCents, CLIENT_FEE_BP);
}
// #endregion

// #region Copy
/** What was taken off a stage, as its breakdown names it: "12% commission", or no rate when none is single. */
export function commissionLabel(feeBp: number | null): string {
	return feeBp === null ? "commission" : `${formatPercentBp(feeBp)} commission`;
}

/**
 * The commission's brackets as one clause, every figure the fee engine's: "12% on the first £1,000 you
 * release to them, 10% from there to £4,000 and 8% above that". `payer` completes the first bound in the
 * reader's own voice.
 */
export function commissionWords(currency: string, payer = "you release to them"): string {
	return feeWords(publishedFees(currency), payer).commission;
}

/** When a stage's money is held, as the line under its name. */
export function fundingLine(stage: PreviewStage): string {
	if (stage.funding === "personal") return "Personal · no payment";
	if (stage.funding === "before_start") return "Held in escrow before work starts";
	if (stage.funding === "on_arrival") {
		return "Held from your wallet when it opens. Nothing is locked up front";
	}
	return "You fund it when it opens. Nothing is locked up front";
}
// #endregion
