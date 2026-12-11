import { PLATFORM_FEE_BP, platformFeeFor } from "@projective/types/finance/fee";
import { formatPercentBp } from "@projective/types/finance/format";
import {
	executionBands,
	hasStages,
	PROJECT_TYPE_LABEL,
	projectTypeOf,
} from "../types/projects-types.ts";
import type { ProjectSetup, ProjectVisibility, StageSetup } from "../types/projects-types.ts";

/**
 * escrow-preview-model — the pure projection behind the owner's live escrow panel on
 * `/projects/[slug]/details`: what the configuration in hand costs, who funds what and when, and what
 * a payee nets. Every figure is derived from the draft on each keystroke, so the panel cannot disagree
 * with the form beside it.
 *
 * **The money is finance-model.md's, not a display approximation.**
 *
 * - The buyer funds the stage price and nothing on top: no service fee is added at funding, and Stripe's
 *   processing costs are Projective's (Decision #531 (A)). `finance.orders.platform_fee_mode` declares a
 *   `buyer_added` mode, but no door uses it.
 * - The 5% stage-completion fee is taken from the payee at release, at the payer's effective rate
 *   (Decision #187), and **truncated** to the minor unit — {@link platformFeeFor}, the one fee function
 *   every surface computes with, so a previewed fee is the charged fee. It never tapers with Standing
 *   (§16.4); the 8% → 6.5% taper is the marketplace commission on product sales, which a stage never pays.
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

/** Which side of the money the panel is showing. */
export type PreviewSide = "buyer" | "earner";

/** When a stage's escrow is held, in the panel's own terms. */
export type StageFunding =
	/** In the first execution band: held before work on the engagement starts. */
	| "before_start"
	/** Later, with Fund on arrival on: held from the paying wallet as soon as it opens. */
	| "on_arrival"
	/** Later, with Fund on arrival off: held when the client funds it. */
	| "client_funds";

/** One stage of the preview timeline. */
export interface PreviewStage {
	id: string;
	/** 1-based position in the list, as the form numbers it. */
	position: number;
	name: string;
	/** What the buyer funds for it; `null` while unpriced (distinct from free). */
	priceCents: number | null;
	/** The 5% stage-completion fee on that price, truncated; `null` while unpriced. */
	feeCents: number | null;
	/** What the payee is released: price less the fee; `null` while unpriced. */
	netCents: number | null;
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
	stages: PreviewStage[];
	/** The rate the fee was computed at, in basis points. */
	feeBp: number;
	/** Every priced stage's price, summed; `null` when nothing is priced yet. */
	totalCents: number | null;
	/** Every priced stage's net, summed; `null` when nothing is priced yet. */
	netTotalCents: number | null;
	/** The first band's prices, summed: what must be held for work to start; `null` if unpriced. */
	startCents: number | null;
	/** The first band's nets, summed; `null` if unpriced. */
	startNetCents: number | null;
	/** How many stages still have no price. */
	unpricedCount: number;
}
// #endregion

// #region Projection
/** The fee and net on one stage price, or both `null` while it is unpriced. */
export function stageMoney(
	priceCents: number | null,
	feeBp: number = PLATFORM_FEE_BP,
): { feeCents: number | null; netCents: number | null } {
	if (priceCents === null) return { feeCents: null, netCents: null };
	const feeCents = platformFeeFor(priceCents, feeBp);
	return { feeCents, netCents: priceCents - feeCents };
}

/** Sum the non-null members, or `null` when every member is `null`. */
function sumPriced(values: readonly (number | null)[]): number | null {
	const priced = values.filter((v): v is number => v !== null);
	return priced.length === 0 ? null : priced.reduce((a, b) => a + b, 0);
}

/**
 * Project a configuration into the panel's figures.
 *
 * `feeBp` defaults to the canonical 5% display fallback; a caller with the payer's effective rate in
 * hand (a negotiated contract, §16.4) passes it, exactly as `platformFeeFor` asks.
 */
export function escrowPreviewOf(
	setup: ProjectSetup,
	feeBp: number = PLATFORM_FEE_BP,
): EscrowPreview {
	const staged = hasStages(setup.structure);
	// A flat engagement's one delivery unit is its root stage (the form edits it as "Details").
	const source: readonly StageSetup[] = staged ? setup.stages : setup.stages.slice(0, 1);
	const bands = executionBands(
		source.map((stage, i) => ({ stage, i, parallel: stage.dependency === "parallel" })),
	);

	const stages: PreviewStage[] = [];
	bands.forEach((band, b) => {
		const lead = band[0].i + 1;
		for (const { stage, i } of band) {
			const { feeCents, netCents } = stageMoney(stage.unitPriceCents, feeBp);
			stages.push({
				id: stage.id,
				position: i + 1,
				name: stage.name.trim(),
				priceCents: stage.unitPriceCents,
				feeCents,
				netCents,
				deliveryDate: stage.deliveryDate,
				funding: b === 0 ? "before_start" : stage.chainReaction ? "on_arrival" : "client_funds",
				alongside: i + 1 === lead ? null : lead,
			});
		}
	});

	const first = stages.filter((s) => s.funding === "before_start");
	const type = projectTypeOf(setup.format, setup.structure);
	const draft = setup.status === "draft";

	return {
		title: setup.title.trim(),
		currency: setup.budget.currency,
		typeLabel: type === null ? null : PROJECT_TYPE_LABEL[type],
		perTicket: setup.format === "pipeline",
		staged,
		session: setup.format === "session",
		visibility: { draft, target: draft ? setup.rules.visibility : setup.liveVisibility },
		stages,
		feeBp,
		totalCents: sumPriced(stages.map((s) => s.priceCents)),
		netTotalCents: sumPriced(stages.map((s) => s.netCents)),
		startCents: sumPriced(first.map((s) => s.priceCents)),
		startNetCents: sumPriced(first.map((s) => s.netCents)),
		unpricedCount: stages.filter((s) => s.priceCents === null).length,
	};
}
// #endregion

// #region Copy
/** How the fee rate reads in a sentence: 500 → "5%", 450 → "4.5%" ({@link formatPercentBp}). */
export function feeRateLabel(feeBp: number): string {
	return formatPercentBp(feeBp);
}

/** Where the engagement sits, as one meta-line fragment. */
export function visibilityLabel(v: PreviewVisibility): string {
	const target = v.target === "public"
		? "Public on Explore"
		: v.target === "invite_only"
		? "Invite only"
		: "Unlisted";
	return v.draft ? `Unlisted draft · ${target} once published` : target;
}

/** When a stage's money is held, as the line under its name. */
export function fundingLine(stage: PreviewStage): string {
	if (stage.funding === "before_start") return "Held in escrow before work starts";
	if (stage.funding === "on_arrival") {
		return "Held from your wallet when it opens. Nothing is locked up front";
	}
	return "You fund it when it opens. Nothing is locked up front";
}
// #endregion
