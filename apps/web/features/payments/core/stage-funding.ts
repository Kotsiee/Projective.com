import {
	clientFeeNoteFor,
	formatMoney,
	type FundingCharge,
	type MoneyView,
	type StageFundingQuote,
	unpricedTicketsSentence,
} from "@projective/types/finance";
import { cardMinimumLine } from "./service-fee.ts";

/**
 * stage-funding — the pure model behind "Fund stage" (Decision #197): which ways the payer may fund a
 * stage from its server quote, and what to say about each outcome. No DOM, no fetch, so it is tested
 * on its own and the wallet dialog and the board's FundStageDialog cannot word one fact two ways.
 */

// #region Plan
/** How a stage is paid for: held from the paying wallet, or charged to a card that tops it up first. */
export type StageFundMethod = "wallet" | "card";

/** What the dialog offers for one quote. */
export interface StageFundingPlan {
	/** Why nothing can be funded right now; `null` when the stage can be funded. */
	blocked: string | null;
	/** The methods on offer, best first; empty when blocked. */
	methods: StageFundMethod[];
	/**
	 * What the stage costs the payer, exactly, in the currency they pay in: the figure the dialog shows,
	 * through `MoneyView exact` (Decision #341 ruling E2).
	 */
	amount: MoneyView;
	/** {@link amount} as a string, for the commit button's label and the spoken form only. */
	amountLabel: string;
	/** The client's service fee inside {@link amount}, in the project's currency; `null` when there is none. */
	serviceFee: MoneyView | null;
	/** How that fee is worked out, in words. */
	serviceFeeNote: string | null;
	/** What a card is charged when the amount is below the smallest card payment; `null` otherwise. */
	cardLine: string | null;
	/** "Business wallet" or "Your wallet": the wallet the escrow is held from. */
	walletName: string;
	/** That wallet's Available in the charge's currency, never below zero. */
	walletAvailable: MoneyView;
	/** "Business wallet · $1,200.00 available" — {@link walletName} and {@link walletAvailable} as a string. */
	walletLabel: string;
	/** "3 tickets at their agreed prices". */
	ticketsLine: string;
}

/** A figure stated exactly in its own currency: no origin, so nothing re-projects or marks it. */
function exactFigure(minor: number, currency: string, display: string | null = null): MoneyView {
	return { minor, currency, display: display ?? formatMoney(minor, currency), origin: null };
}

/**
 * The plan for a quote. The wallet is offered only when it covers the whole stage — `fund_stage` is
 * all or nothing — and the card always, since a card payment tops the same wallet up and the webhook
 * then holds the stage from it. Whether the wallet covers it is the server's answer on the `funding`
 * charge (`walletCovers`, O·WP6), judged in the charge's own currency (Decision #436); with no charge
 * read the wallet is not offered, and the door asks the wallet again either way. `belowMinimum` is the
 * server's sentence for a stage holding a ticket priced below the lowest price work can be funded at.
 */
export function stageFundingPlan(
	quote: StageFundingQuote,
	funding: FundingCharge | null = null,
	belowMinimum: string | null = null,
): StageFundingPlan {
	const blocked = belowMinimum !== null
		? belowMinimum
		: !quote.fundable
		? "This stage has finished, so nothing more can be funded."
		: quote.unpricedCount > 0
		? unpricedTicketsSentence(quote.unpricedCount)
		: quote.amountMinor <= 0
		? "Nothing in this stage is waiting for funding."
		: null;
	const charge = funding?.charge ?? { minor: quote.amountMinor, currency: quote.currency };
	const available = funding ? funding.walletAvailableMinor : quote.walletBalanceMinor;
	const covers = funding?.walletCovers === true;
	const amount = exactFigure(
		funding ? funding.charge.minor : quote.amountMinor,
		funding ? funding.charge.currency : quote.currency,
		funding ? funding.charge.display : null,
	);
	const serviceFee = funding?.clientFee ?? exactFigure(quote.clientFeeMinor, quote.currency);
	const walletName = quote.payer.scope === "business" ? "Business wallet" : "Your wallet";
	const walletAvailable = exactFigure(Math.max(0, available), charge.currency);
	const methods: StageFundMethod[] = blocked
		? []
		: [...(covers ? ["wallet" as const] : []), "card"];
	return {
		blocked,
		methods,
		amount,
		amountLabel: amount.display,
		serviceFee: serviceFee.minor > 0 ? serviceFee : null,
		serviceFeeNote: clientFeeNoteFor(serviceFee.minor, serviceFee.currency),
		cardLine: funding ? cardMinimumLine(funding) : null,
		walletName,
		walletAvailable,
		walletLabel: `${walletName} · ${walletAvailable.display} available`,
		ticketsLine: `${quote.ticketCount} ${
			quote.ticketCount === 1 ? "ticket" : "tickets"
		} at their agreed prices`,
	};
}
// #endregion

// #region Outcomes
/**
 * Where a card payment for a stage ended up: `locked` (escrow held), `declined` (the card was not
 * charged), `lock_failed` (the money arrived but the stage refused it — it stays in the wallet) or
 * `timeout` (the bank accepted it; the webhook has not settled it yet).
 */
export type StageLockOutcome = "locked" | "declined" | "lock_failed" | "timeout";

/** The one sentence a surface shows for a stage-funding outcome. */
export function stageLockSentence(outcome: StageLockOutcome, reason: string | null = null): string {
	switch (outcome) {
		case "locked":
			return "The stage is funded. Its money is held in escrow and released when you approve the work.";
		case "declined":
			return reason
				? `The payment didn't go through: ${reason.replace(/\.$/, "")}. Nothing was charged.`
				: "The payment didn't go through. Nothing was charged.";
		case "lock_failed":
			return `The payment arrived but the stage couldn't be funded${
				reason ? `: ${reason.replace(/\.$/, "")}` : ""
			}. The money is in your wallet.`;
		default:
			return "Your bank accepted the payment. The stage is funded as soon as it clears.";
	}
}
// #endregion
