import { projectTypeOf, STAGE_ITEM_LABEL } from "../types/projects-types.ts";
import type { ProjectSetup } from "../types/projects-types.ts";
import type { EscrowPreview, PreviewStage } from "./escrow-preview-model.ts";
import type { CommissionCover } from "./fee-cover-model.ts";

/**
 * invoice-model — how the live preview says what the client will be billed (Decisions #793, #794): the
 * short Invoices summary, and the figures of its fee breakdown. Both are read from
 * `escrow-preview-model.ts` and `fee-cover-model.ts`, so they cannot disagree with the preview, the
 * agreement or the checkout, and neither stores anything.
 */

// #region Summary
/** The Invoices section's rows. Every figure is `null` while nothing that feeds it is priced. */
export interface InvoiceSummary {
	/** What one bill covers ("Per ticket"), then where the project stands while it is a draft. */
	cadence: string[];
	/** The prices the client set, summed, before the service fee. */
	rateCents: number | null;
	/** What {@link rateCents} covers when it is more than one price: "over 2 stages". */
	rateSpan: string | null;
	/** When each bill is raised, which is when the money is held. */
	schedule: string;
	/** What is held before any work starts, service fee included. */
	firstCents: number | null;
	/** The service fees across every priced stage. */
	serviceFeeCents: number | null;
	/** What the client pays in all, service fees included; `null` when the first payment is all of it. */
	totalCents: number | null;
	/** How many stages still have no price, in words, or `null` when none is missing one. */
	unpriced: string | null;
}

/** Summarise what the client will be billed for a configuration. */
export function invoiceSummaryOf(setup: ProjectSetup, preview: EscrowPreview): InvoiceSummary {
	const type = projectTypeOf(setup.format, setup.structure);
	const item = STAGE_ITEM_LABEL[setup.format];
	const paid = preview.stages.filter((stage) => stage.funding !== "personal");
	const several = paid.length > 1;
	const later = paid.some((stage) => stage.funding !== "before_start");

	const cadence = preview.session
		? "Per session"
		: preview.perTicket
		? "Per ticket"
		: type === "one_off" && several
		? "Per milestone"
		: "One payment";
	const schedule = preview.session
		? "As each slot is confirmed"
		: later
		? `As each ${item} opens`
		: "Before work starts";
	const { unpricedCount } = preview;

	return {
		cadence: preview.visibility.draft ? [cadence, "Nothing due yet"] : [cadence],
		rateCents: preview.baseTotalCents,
		rateSpan: several ? `over ${paid.length} ${item}s` : null,
		schedule,
		firstCents: preview.startCents,
		serviceFeeCents: preview.clientFeeTotalCents,
		totalCents: preview.totalCents === preview.startCents ? null : preview.totalCents,
		unpriced: preview.baseTotalCents === null || unpricedCount === 0
			? null
			: `${unpricedCount} ${item}${unpricedCount === 1 ? "" : "s"} not priced yet`,
	};
}
// #endregion

// #region Breakdown
/** One priced stage of the breakdown. */
export interface BreakdownStage {
	id: string;
	name: string;
	/** The price now in the form. */
	cents: number;
	/** What the owner quoted, when the commission is covered and the price was raised from it. */
	quotedCents: number | null;
	/** Whether somebody has taken a seat on it, so its price stays as it is. */
	locked: boolean;
}

/** The estimated fee breakdown, both sides of the prices now in the form. */
export interface FeeBreakdown {
	stages: BreakdownStage[];
	/** Taken from the payee when the client releases the money. */
	commissionCents: number;
	/** What a freelancer new to this client is released. */
	netCents: number;
	baseCents: number;
	serviceFeeCents: number;
	/** What the client pays: the base and the service fee. */
	totalCents: number;
	/** What {@link totalCents} covers: "Across all stages, per ticket"; `null` for one fixed price. */
	totalScope: string | null;
	/** What is held before work starts, and the stage it is for; `null` while that is unpriced. */
	first: { cents: number; label: string } | null;
}

/** The figures behind the Invoices section, for the prices in the form and where the switch stands. */
export function feeBreakdownOf(
	setup: ProjectSetup,
	preview: EscrowPreview,
	cover: CommissionCover,
): FeeBreakdown {
	const item = STAGE_ITEM_LABEL[setup.format];
	const nameOf = (stage: PreviewStage) =>
		stage.name || (preview.staged ? `Untitled ${item} ${stage.position}` : preview.title) ||
		"Untitled project";
	const planned = new Map(cover.plan.stages.map((stage) => [stage.id, stage]));
	const priced = preview.stages.filter((stage) => stage.priceCents !== null);
	const opening = priced.filter((stage) => stage.funding === "before_start");
	const baseCents = preview.baseTotalCents ?? 0;
	const netCents = preview.netTotalCents ?? 0;

	const across = priced.length > 1
		? preview.unpricedCount > 0 ? `Across ${priced.length} priced ${item}s` : `Across all ${item}s`
		: null;
	const totalScope = preview.perTicket
		? across ? `${across}, per ticket` : "Per ticket"
		: across ?? (preview.session ? "Per session" : null);

	return {
		stages: priced.map((stage) => {
			const plan = planned.get(stage.id);
			const cents = stage.priceCents ?? 0;
			const raised = cover.on && plan !== undefined && plan.baseCents !== cents;
			return {
				id: stage.id,
				name: nameOf(stage),
				cents,
				quotedCents: raised ? plan.baseCents : null,
				locked: plan?.locked ?? false,
			};
		}),
		commissionCents: baseCents - netCents,
		netCents,
		baseCents,
		serviceFeeCents: preview.clientFeeTotalCents ?? 0,
		totalCents: preview.totalCents ?? 0,
		totalScope,
		first: preview.startCents === null ? null : {
			cents: preview.startCents,
			label: opening.length === 1 ? nameOf(opening[0]) : `${opening.length} ${item}s`,
		},
	};
}
// #endregion
