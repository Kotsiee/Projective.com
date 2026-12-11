import { z } from "zod";
import { currency, minorUnitsNonNeg, uuid } from "./common.ts";
import { EscrowLockStatus, InboundPaymentStatus } from "./payments.ts";

/**
 * finance funding — the per-ticket payment & work-start state (`PRODUCT_MANAGEMENT.md` §3.6,
 * Decisions #165–#167): is the money held, and may work start?
 *
 * Derived ONCE, by `deriveFundingState` (`@server/services/finance/funding-state.ts`), and shipped on
 * every read model that shows a ticket, a stage or a project — so the board card, the overview and
 * the payment poll cannot disagree about one ticket. Islands render it; they never derive it.
 */

// #region State
/** The §3.6 machine, one member per state. `failed` is retryable; `released` / `refunded` are terminal per escrow. */
export const FundingState = z.enum([
	"draft",
	"needs_funding",
	"processing",
	"funded",
	"in_progress",
	"in_review",
	"released",
	"failed",
	"refunded",
]);
export type FundingState = z.infer<typeof FundingState>;

/** What unlocks the next state — the one act a surface offers (or `none` when nobody can act). */
export const FundingNextAction = z.enum([
	"describe",
	"set_price",
	"fund",
	"await_payment",
	"retry_payment",
	"start_work",
	"submit",
	"review",
	"none",
]);
export type FundingNextAction = z.infer<typeof FundingNextAction>;

/** One ticket's funding status. Every figure is server-formatted so SSR and the island agree. */
export const FundingStatusSchema = z.object({
	state: FundingState,
	/** The amount the escrow holds (or would hold); `null` while nothing is priced. */
	amountMinor: minorUnitsNonNeg.nullable(),
	currency,
	/** `amountMinor` pre-formatted ("$450.00"); `null` with it. */
	amountLabel: z.string().max(24).nullable(),
	/** Whether the payee may start work now — true only in `funded`. */
	canStart: z.boolean(),
	nextAction: FundingNextAction,
	/** Why the state is what it is, in a sentence a reader can act on; `null` when the state says it all. */
	reason: z.string().max(200).nullable(),
	/** The held escrow was funded by the From-wallet auto-fund queue, not by a person. */
	autoFunded: z.boolean().optional(),
	/**
	 * The later stages already paid for (Decision #430): `reserved` escrows the Chain Reaction holds when
	 * the ticket reaches each one. Absent or empty when none is.
	 */
	prepaidStageIds: z.array(z.string().min(1).max(120)).max(50).optional(),
	/**
	 * When the business's monthly invoice will list this ticket's released escrow ("Nov 1"); `null` for
	 * an individual, a business settling per transaction, or an escrow not yet released or already invoiced.
	 */
	invoiceOn: z.string().max(24).nullable().optional(),
});
export type FundingStatus = z.infer<typeof FundingStatusSchema>;

/** A stage's or a project's roll-up: the most urgent ticket state, summed over the tickets in it. */
export const FundingRollupSchema = FundingStatusSchema.extend({
	/** How many tickets are in {@link FundingStatusSchema.state}. */
	tickets: z.number().int().min(0),
});
export type FundingRollup = z.infer<typeof FundingRollupSchema>;

/** Whether the client's next act is to pay: a refused hold, or a priced ticket nobody has bought. */
export function asksToFund(f: Pick<FundingStatus, "state" | "nextAction">): boolean {
	return f.state === "needs_funding" || f.nextAction === "fund";
}

/** One currency's share of a {@link FundingAskSchema}: never summed with another currency. */
export const FundingAskTotalSchema = z.object({
	currency,
	amountMinor: minorUnitsNonNeg,
});
export type FundingAskTotal = z.infer<typeof FundingAskTotalSchema>;

/**
 * What the client is asked to pay before work can start (O·WP6, audit L-08): the tickets that
 * {@link asksToFund}, counted, and their amounts summed per currency in first-seen order. Summed by
 * the server over the tickets the viewer may see (`fundingAskOf`) and shipped on the board page and
 * each stage, so the board's money sentence and the basket hand-off never add one currency to
 * another. An unpriced ticket counts and adds nothing.
 */
export const FundingAskSchema = z.object({
	count: z.number().int().min(0),
	/** The tickets it counts, for the basket hand-off. */
	ids: z.array(z.string().min(1).max(120)),
	totals: z.array(FundingAskTotalSchema),
});
export type FundingAsk = z.infer<typeof FundingAskSchema>;
// #endregion

// #region Card payment poll
/** `GET /api/finance/payments/[id]/status` — where one pending card payment stands, as a funding state. */
export const PaymentFundingPollSchema = z.object({
	paymentId: uuid,
	status: InboundPaymentStatus,
	lockStatus: EscrowLockStatus,
	funding: FundingStatusSchema,
});
export type PaymentFundingPoll = z.infer<typeof PaymentFundingPollSchema>;
// #endregion
