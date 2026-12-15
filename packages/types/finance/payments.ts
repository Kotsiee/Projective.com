import { z } from "zod";
import {
	ConfirmedChargeSchema,
	currency,
	FinanceOwnerType,
	minorUnitsNonNeg,
	minorUnitsPositive,
	timestamp,
	uuid,
} from "./common.ts";
import { KycStatus } from "./verification.ts";
import { MoneyViewSchema } from "./wallet.ts";
import { LegalCommitStampSchema } from "../legal/acceptance.ts";

/**
 * finance payments — the Stripe fiat rails, Phase 1 (root CLAUDE.md §8 Decision #125).
 *
 * Four capabilities cross the network boundary here, and every shape they carry is declared once:
 *
 * 1. **Money in.** A card payment is a Stripe PaymentIntent on the PLATFORM account whose settled funds
 *    land in a Projective wallet (`finance.inbound_payments`, the twin of `finance.payouts`). A payment
 *    either tops a wallet up, or funds a stage's escrow — the latter credits the paying business's
 *    wallet and then holds the escrow from it, because an escrow is always funded from a wallet
 *    (`finance.fn_hold_ticket_escrow`). The charge is never a destination charge: money that is held
 *    until approval, may be refunded, and may be split across a team must not be transferred to a
 *    connected account at the moment it is paid.
 * 2. **The payout account.** A Stripe Connect account (Accounts v2, Express dashboard, recipient
 *    configuration) recorded in `finance.payout_accounts`.
 * 3. **Identity.** A Stripe Identity verification session recorded as a `finance.verification_cases`
 *    row — the freelancer Level-2 KYC gate.
 * 4. **The webhook.** The signed event stream that settles all three.
 *
 * ⚠️ **No PII and no card data.** Every provider reference here is an opaque id (`pi_…`, `acct_…`,
 * `vs_…`, `tr_…`, `du_…`). A `clientSecret` travels to the owning browser to confirm ONE object with
 * Stripe.js and is never stored.
 */

// #region Shared vocabulary
/** Which Stripe environment answered. Test objects can never move real money. */
export const StripeMode = z.enum(["test", "live"]);
export type StripeMode = z.infer<typeof StripeMode>;

/** A client-minted key held for the life of ONE attempt, so a retry replays instead of re-charging. */
const attemptKey = z.string().min(8).max(120);

/** An opaque Stripe object id with a known prefix (`pi_…`, `acct_…`, `vs_…`). */
const stripeId = (prefix: string) =>
	z.string().max(255).regex(
		new RegExp(`^${prefix}_[A-Za-z0-9_]+$`),
		`Expected a Stripe ${prefix}_ id.`,
	);
// #endregion

// #region Inbound payments (finance.inbound_payments)
/** `finance.inbound_payments.purpose` — what the money that entered is FOR. */
export const InboundPaymentPurpose = z.enum(["wallet_topup", "escrow_lock"]);
export type InboundPaymentPurpose = z.infer<typeof InboundPaymentPurpose>;

/**
 * `finance.inbound_payment_status` — the lifecycle of money entering from an external instrument.
 * `succeeded` is written by the signed webhook ONLY: a browser's "payment confirmed" is a claim, the
 * `payment_intent.succeeded` event is the fact. `settled_unapplied` is the same fact for a payment
 * whose escrow lock or checkout order was refused after the credit: the money is in the wallet's
 * ledger, the purpose was not applied (Decision #200).
 */
export const InboundPaymentStatus = z.enum([
	"requires_payment",
	"processing",
	"succeeded",
	"settled_unapplied",
	"failed",
	"canceled",
]);
export type InboundPaymentStatus = z.infer<typeof InboundPaymentStatus>;

/** The statuses of a payment whose money arrived and is credited to its wallet (one ledger row each). */
export const SETTLED_PAYMENT_STATUSES: readonly InboundPaymentStatus[] = [
	"succeeded",
	"settled_unapplied",
];

/** Whether a payment's money has landed in its wallet — `succeeded` or `settled_unapplied`. */
export function isSettledPaymentStatus(status: InboundPaymentStatus | null | undefined): boolean {
	return status === "succeeded" || status === "settled_unapplied";
}

/**
 * `finance.inbound_payments.lock_status` — for an `escrow_lock` payment, whether the settled money
 * could be held against the stage. `not_applicable` on every top-up. A `failed` lock never loses
 * money: the settled amount stays in the paying wallet, where the stage can be funded again.
 */
export const EscrowLockStatus = z.enum(["not_applicable", "pending", "locked", "failed"]);
export type EscrowLockStatus = z.infer<typeof EscrowLockStatus>;

/**
 * `finance.inbound_payments.checkout` — the order a card or express top-up pays for (Decision #153):
 * the basket, the lines, the currency, the unit prices and promo the buyer was shown, and the attempt
 * key the order is placed under. Written by `finance.attach_checkout_order`; read by the settle door,
 * which places the order AS THE PAYER when the webhook credits the wallet — so a buyer whose browser
 * never returns is not left with a funded wallet and no order. Ids and minor units only.
 */
export const CheckoutOrderLinkSchema = z.object({
	basketId: uuid,
	itemIds: z.array(uuid).min(1).max(200),
	currency,
	/** Each line's unit price in the listing's own currency, as the buyer was shown it. */
	units: z.record(z.string(), minorUnitsNonNeg),
	promoCode: z.string().max(60).nullable(),
	/** The checkout's attempt key — the order's idempotency key, shared with the browser's placement. */
	orderKey: attemptKey,
	/**
	 * The locked FX quote that converts this top-up into {@link currency} (Decision #435); absent when
	 * the top-up is already in the order's currency.
	 */
	fxQuoteId: uuid.optional(),
	/**
	 * The Stripe Tax calculation the order is placed on (Decision #490), recorded by the checkout; absent
	 * while `tax_collection_enabled` is off or nothing is taxed. The charge includes its tax.
	 */
	taxCalculationRef: z.string().regex(/^taxcalc_[A-Za-z0-9_]{1,250}$/).optional(),
	/**
	 * What the order takes of the payment, in the payment's currency. Less than the payment only when the
	 * order is below the smallest card payment; the difference stays in the wallet
	 * (`inbound_payments.topup_remainder_cents`).
	 */
	expectedMinor: minorUnitsPositive.optional(),
});
export type CheckoutOrderLink = z.infer<typeof CheckoutOrderLinkSchema>;

/** A row of `finance.inbound_payments` — one attempt to move money INTO a wallet from outside. */
export const InboundPaymentSchema = z.object({
	id: uuid,
	purpose: InboundPaymentPurpose,
	walletId: uuid,
	projectStageId: uuid.nullable(),
	/** The ONE ticket an `escrow_lock` funds (Decision #166); `null` funds the whole stage. */
	ticketId: uuid.nullable().optional(),
	/** The paid revision round an `escrow_lock` pays for (Decision #199); `null` for every other lock. */
	revisionId: uuid.nullable().optional(),
	amountCents: minorUnitsPositive,
	currency,
	amountReceivedCents: minorUnitsNonNeg.nullable(),
	status: InboundPaymentStatus,
	lockStatus: EscrowLockStatus,
	lockError: z.string().max(400).nullable(),
	/**
	 * The part of a purchase's charge above what it pays for: a purchase below the smallest card payment is
	 * charged at that minimum, and this much stays in the paying wallet. `0` otherwise.
	 */
	topupRemainderCents: minorUnitsNonNeg,
	lockedEscrowIds: z.array(uuid),
	provider: z.string().max(60),
	/** The Stripe PaymentIntent id (placeholder `XXXX-XXXX` in docs). */
	providerRef: z.string().max(255).nullable(),
	idempotencyKey: attemptKey,
	transactionId: uuid.nullable(),
	failureReason: z.string().max(400).nullable(),
	livemode: z.boolean().nullable(),
	createdBy: uuid,
	/** The standing rule that charged this payment off-session, or null for a payment made in the moment. */
	depositRuleId: uuid.nullable().optional(),
	/** The checkout this top-up pays for; `null` for every other payment (Decision #153). */
	checkout: CheckoutOrderLinkSchema.nullable().optional(),
	/** The order that checkout placed — by the settling webhook or the browser, under one key. */
	orderId: uuid.nullable().optional(),
	/** Why the settling webhook could not place the order; the money stays in the wallet. */
	orderError: z.string().max(400).nullable().optional(),
	/** Why a `settled_unapplied` payment's lock or order was not applied; `null` on every other status. */
	unappliedReason: z.string().max(400).nullable().optional(),
	/**
	 * The locked FX quote this payment was started on (Decision #435): charged in the quote's currency
	 * and converted at settlement, before the lock or the order. `null` when no conversion is needed.
	 */
	fxQuoteId: uuid.nullable().optional(),
	/**
	 * How much of the charge `charge.refunded` has accounted for (Stripe's cumulative
	 * `amount_refunded`, capped at what was credited); each newly refunded part is a `refund` debit.
	 */
	refundedCents: minorUnitsNonNeg,
	/** The part of {@link refundedCents} the wallet could not cover when refunded: the platform's loss. */
	refundUnrecoveredCents: minorUnitsNonNeg,
	/**
	 * How much of a payment the ledger NEVER credited (a settlement held for reconciliation, #200) the
	 * processor has refunded, with nothing debited and no loss (FBP MR3).
	 */
	refundedUnledgeredCents: minorUnitsNonNeg.optional(),
	createdAt: timestamp,
	updatedAt: timestamp,
	succeededAt: timestamp.nullable(),
});
export type InboundPayment = z.infer<typeof InboundPaymentSchema>;

// #region Card refunds (FBP MR3; Decision #464)
/** Who started a card refund: an operator in /admin, or someone at Stripe (learnt from its event). */
export const CardRefundOrigin = z.enum(["operator", "stripe"]);
export type CardRefundOrigin = z.infer<typeof CardRefundOrigin>;

/**
 * The two cases an operator may refund to card (Decision #464 (A)): (i) a payment awaiting
 * reconciliation on `finance.v_ops_unledgered_payments`, (ii) a top-up its wallet still holds.
 */
export const CardRefundCase = z.enum(["unledgered", "topup_return"]);
export type CardRefundCase = z.infer<typeof CardRefundCase>;

/**
 * A card refund's lifecycle (`PRODUCT_MANAGEMENT.md` §3.5): `requested` → `succeeded` | `failed` |
 * `canceled`; a `succeeded` refund can still fail (the bank returned it); `failed` and `canceled`
 * are final.
 */
export const CardRefundStatus = z.enum(["requested", "succeeded", "failed", "canceled"]);
export type CardRefundStatus = z.infer<typeof CardRefundStatus>;

/** A row of `finance.card_refunds`: one refund of a Projective card payment, whoever made it. */
export const CardRefundSchema = z.object({
	id: uuid,
	paymentId: uuid,
	origin: CardRefundOrigin,
	refundCase: CardRefundCase.nullable(),
	amountMinor: minorUnitsPositive,
	/** The currency the processor received the payment in, which it refunds in. */
	currency,
	reason: z.string().min(1).max(500).nullable(),
	requestedBy: uuid.nullable(),
	idempotencyKey: z.string().max(200).nullable(),
	/** The processor's refund (`re_…`), bound once. */
	providerRef: z.string().regex(/^re_[A-Za-z0-9_]{1,250}$/).nullable(),
	status: CardRefundStatus,
	failureReason: z.string().max(400).nullable(),
	/** This refund's part of the payment's refunded total, and of that the wallet's and the platform's. */
	appliedMinor: minorUnitsNonNeg,
	debitedMinor: minorUnitsNonNeg,
	unrecoveredMinor: minorUnitsNonNeg,
	/** When a failed or canceled refund's applied part was given back. */
	reversedAt: timestamp.nullable(),
	requestedAt: timestamp,
	boundAt: timestamp.nullable(),
	settledAt: timestamp.nullable(),
	createdAt: timestamp,
	updatedAt: timestamp,
});
export type CardRefund = z.infer<typeof CardRefundSchema>;

/** One refund as the operator reads it beside its payment. */
export const CardRefundViewSchema = CardRefundSchema.pick({
	id: true,
	paymentId: true,
	origin: true,
	refundCase: true,
	amountMinor: true,
	currency: true,
	reason: true,
	requestedBy: true,
	providerRef: true,
	status: true,
	failureReason: true,
	appliedMinor: true,
	debitedMinor: true,
	unrecoveredMinor: true,
	reversedAt: true,
	requestedAt: true,
	settledAt: true,
}).extend({
	requestedByUsername: z.string().nullable(),
	/** `true` when the operator's same attempt key returned the row it had already made. */
	replayed: z.boolean().optional(),
});
export type CardRefundView = z.infer<typeof CardRefundViewSchema>;

/** The wallet a card refund takes back from. */
export const CardRefundWalletSchema = z.object({
	id: uuid,
	ownerType: z.string().max(40),
	/** The owner's handle or name, for the operator to recognise; `null` when it has none. */
	label: z.string().nullable(),
	currency,
	balanceMinor: z.number().int(),
});
export type CardRefundWallet = z.infer<typeof CardRefundWalletSchema>;

/**
 * Where one payment's card refund stands (`finance.quote_card_refund`): what the processor received,
 * what is refunded and asked already, what is still refundable, and which ruled case it is. The door
 * enforces exactly these figures.
 */
export const CardRefundQuoteSchema = z.object({
	paymentId: uuid,
	providerRef: z.string().max(255).nullable(),
	purpose: InboundPaymentPurpose,
	status: InboundPaymentStatus,
	livemode: z.boolean().nullable(),
	succeededAt: timestamp.nullable(),
	/** `null`: neither ruled case, so the payment is not refunded to card here. */
	refundCase: CardRefundCase.nullable(),
	/** The payment's `finance.v_ops_unledgered_payments` problem, when it has one. */
	problem: z.string().max(60).nullable(),
	/** Whether the ledger credited the payment: only then does a refund take money back. */
	ledgered: z.boolean(),
	receivedMinor: minorUnitsNonNeg,
	currency,
	refundedMinor: minorUnitsNonNeg,
	requestedMinor: minorUnitsNonNeg,
	refundableMinor: minorUnitsNonNeg,
	chargebackOpen: z.boolean(),
	/** Whether this session's sign-in is recent enough to commit a refund (10 minutes, #450). */
	signInFresh: z.boolean(),
	wallet: CardRefundWalletSchema,
	refunds: z.array(CardRefundViewSchema),
});
export type CardRefundQuote = z.infer<typeof CardRefundQuoteSchema>;

/** One row of `/admin/ledger`'s Unledgered payments section. */
export const UnledgeredPaymentSchema = CardRefundQuoteSchema.omit({ signInFresh: true, refunds: true }).extend({
	/** What the payment was started as, in its own currency. */
	amountMinor: minorUnitsPositive,
	paymentCurrency: currency,
	/** The settling event a reconciliation case was acknowledged on. */
	stripeEventId: z.string().max(255).nullable(),
});
export type UnledgeredPayment = z.infer<typeof UnledgeredPaymentSchema>;

/** `finance.read_unledgered_payments()`'s answer. */
export const UnledgeredPaymentsReadSchema = z.object({
	asOf: timestamp,
	payments: z.array(UnledgeredPaymentSchema),
});
export type UnledgeredPaymentsRead = z.infer<typeof UnledgeredPaymentsReadSchema>;

/**
 * An operator's card refund request (`POST /api/finance/payments/:id/refund`). The amount is in the
 * minor units of the currency the processor received; the reason is recorded with who asked.
 */
export const CardRefundInputSchema = z.object({
	amountMinor: minorUnitsPositive,
	reason: z.string().trim().min(1, "Say why this payment is going back to the card.").max(500),
	idempotencyKey: z.string().regex(/^[A-Za-z0-9_:.-]{8,120}$/, "Send the attempt's key."),
});
export type CardRefundInput = z.infer<typeof CardRefundInputSchema>;

/** What a refund of `amountMinor` does to the wallet now: what it takes back, and what the platform carries. */
export interface CardRefundEffect {
	takesMinor: number;
	lossMinor: number;
}

/**
 * The wallet effect of refunding `amountMinor` (the dialog's "Takes £X back from <wallet>; £Y would be a
 * platform loss"), as `finance.record_charge_refunded` will apply it at today's balance: a credited
 * payment takes back what its wallet holds and the rest is the platform's loss; a payment the ledger
 * never credited takes nothing and loses nothing.
 */
export function cardRefundEffect(
	quote: Pick<CardRefundQuote, "ledgered" | "wallet">,
	amountMinor: number,
): CardRefundEffect {
	const amount = Math.max(0, Math.trunc(amountMinor));
	if (!quote.ledgered) return { takesMinor: 0, lossMinor: 0 };
	const takes = Math.min(Math.max(0, quote.wallet.balanceMinor), amount);
	return { takesMinor: takes, lossMinor: amount - takes };
}
// #endregion

/**
 * Fund a stage's escrow by card — the One-Off "upfront" lock and the Pipeline "Buy Now" lock
 * (PRODUCT_SPEC §Escrow Lifetimes). The AMOUNT is computed by the database from the same columns the
 * escrow hold reads; `expectedAmountMinor` is only what the payer was SHOWN, compared with it so a
 * price that moved between showing and paying refuses instead of charging an amount nobody saw.
 * With `ticketId` (Decision #166) only that ticket is funded, at its own price; the stage stays as is.
 * `stageIds` (Decision #428) is the stage selection the payer confirmed for that ticket: only the stage it
 * is funded in (`stageId`) can be paid now, so naming any other is refused before anything is charged.
 */
export const CreateEscrowLockIntentSchema = z.object({
	projectId: uuid,
	stageId: uuid,
	ticketId: uuid.nullable().optional(),
	stageIds: z.array(uuid).min(1).max(20).optional(),
	/** What the escrow holds, in the project's currency: the amount the payer was shown. */
	expectedAmountMinor: minorUnitsPositive,
	currency,
	/**
	 * Paying in one's own currency (Decision #435): the converted charge the payer confirmed (the funding
	 * read's `charge`). The commit locks an `escrow_lock` quote at it (Decision #730), the card is
	 * charged that figure and settlement converts it; a quote that no longer costs exactly this refuses
	 * 409 `price_changed` with the new figure. Absent or `null`: the card is charged
	 * {@link expectedAmountMinor} in {@link currency}.
	 */
	expectedCharge: ConfirmedChargeSchema.nullable().optional(),
	idempotencyKey: attemptKey,
	/** The Escrow Terms version the acceptance dialog showed (LG3). */
	legalAcceptance: LegalCommitStampSchema.optional(),
});
export type CreateEscrowLockIntent = z.infer<typeof CreateEscrowLockIntentSchema>;

/**
 * What funding one stage takes, for the payer about to fund it (`projects.get_stage_funding_quote`,
 * Decision #197): the stage's unfunded tickets — claimed or not — each at its price with the client's
 * service fee, and the wallet it is paid from with that wallet's balance, so the surface offers the wallet when it covers the stage and a
 * card when it does not. Amounts are in the project's currency, never re-converted; `fund_stage` and
 * `begin_card_payment` re-check everything.
 */
export const StageFundingQuoteSchema = z.object({
	/** The project's row id — what the card intent names; never routed (Decision #88). */
	projectId: uuid,
	stageId: uuid,
	stageName: z.string().max(120),
	/** `project_stages.status` as stored. */
	stageStatus: z.string().max(20),
	/** Open, assigned or in progress — the statuses a stage can be funded in. */
	fundable: z.boolean(),
	ticketCount: z.number().int().min(0),
	/** Tickets with no price; while any remain the stage cannot be funded. */
	unpricedCount: z.number().int().min(0),
	/** The whole hold over those tickets: prices, deadline bonuses and service fees. */
	amountMinor: minorUnitsNonNeg,
	/** The service fees inside {@link amountMinor}. */
	clientFeeMinor: minorUnitsNonNeg,
	currency,
	/** The wallet the escrow is held from: the client business's, else the owner's own. */
	payer: z.object({ scope: z.enum(["business", "personal"]), id: uuid }),
	walletBalanceMinor: z.number().int(),
});
export type StageFundingQuote = z.infer<typeof StageFundingQuoteSchema>;

/** Why a stage with unpriced tickets cannot be funded yet — one sentence for every surface that says so. */
export function unpricedTicketsSentence(count: number): string {
	return count === 1
		? "A ticket in this stage has no price yet — price it before funding the stage."
		: `${count} tickets in this stage have no price yet — price them before funding the stage.`;
}

/** `GET /api/finance/escrow/quote` — the project's `prj-…` slug and the stage's `stg-…` slug (or row id). */
export const StageFundingQuoteQuerySchema = z.object({
	project: z.string().min(1).max(64),
	stage: z.string().min(1).max(80),
	/** The payer paying in the project's currency rather than their own (Decision #436). */
	payIn: currency.optional(),
});
export type StageFundingQuoteQuery = z.infer<typeof StageFundingQuoteQuerySchema>;

/** Top a wallet up by card. The wallet's own currency is the only currency it can be paid in. */
export const CreateTopUpIntentSchema = z.object({
	walletId: uuid,
	amountMinor: minorUnitsPositive,
	currency,
	idempotencyKey: attemptKey,
});
export type CreateTopUpIntent = z.infer<typeof CreateTopUpIntentSchema>;

/**
 * What the browser needs to confirm a card payment with Stripe.js (the Payment Element), and nothing
 * more. `amount` is in the payment's own currency — a charge is stated in the currency the card is
 * actually charged in, never re-converted for display.
 */
export const CardPaymentHandoffSchema = z.object({
	paymentId: uuid,
	purpose: InboundPaymentPurpose,
	status: InboundPaymentStatus,
	lockStatus: EscrowLockStatus,
	amount: MoneyViewSchema,
	providerRef: stripeId("pi"),
	/** Confirms THIS PaymentIntent from the owner's browser. Never stored, never logged. */
	clientSecret: z.string().min(1).max(500),
	publishableKey: z.string().max(255).nullable(),
	mode: StripeMode,
	/** True when this answer replays an earlier attempt with the same key. */
	replayed: z.boolean(),
	/**
	 * What the browser does next. `collect` — mount the Payment Element and take a card.
	 * `authenticate` — a SAVED card was charged and the bank asks its holder to confirm (3-D Secure):
	 * answer it with Stripe.js `handleNextAction`. `none` — a saved card was charged and there is
	 * nothing left to do but wait for the signed webhook to credit the wallet.
	 */
	confirmation: z.enum(["collect", "authenticate", "none"]).default("collect"),
});
export type CardPaymentHandoff = z.infer<typeof CardPaymentHandoffSchema>;

/** How a client pays for a paid revision round directly (Decision #199). */
export const PaidRevisionFundingMethod = z.enum(["wallet", "card"]);
export type PaidRevisionFundingMethod = z.infer<typeof PaidRevisionFundingMethod>;

/**
 * Pay for ONE paid revision round (Decision #167) straight from the review, not through a basket
 * (Decision #199): `wallet` holds the round's escrow from the payer's Available balance through
 * `projects.fund_paid_revision`; `card` starts a PaymentIntent (`finance.begin_card_payment` revision
 * mode) that the signed webhook settles into the same function. The project and stage are the route's
 * address; the amount is the round's snapshot, and `expectedAmountMinor` is what the payer was SHOWN.
 */
export const FundPaidRevisionSchema = z.object({
	projectId: z.string().min(1).max(120),
	stageId: z.string().min(1).max(120),
	submissionId: uuid,
	revisionId: uuid,
	method: PaidRevisionFundingMethod,
	expectedAmountMinor: minorUnitsPositive,
	currency,
	/**
	 * Paying in one's own currency (Decision #436): the converted charge the payer confirmed (the round's
	 * `FundingCharge.charge`). The commit locks the round's `funding` quote for `wallet`, its
	 * `escrow_lock` quote for `card`, at it (Decision #730), and refuses 409 `price_changed` with the new
	 * figure when the quote no longer costs exactly this. `expectedAmountMinor` and `currency` stay the
	 * round's own price.
	 */
	expectedCharge: ConfirmedChargeSchema.nullable().optional(),
	idempotencyKey: attemptKey,
	/** The Escrow Terms version the acceptance dialog showed (LG3). */
	legalAcceptance: LegalCommitStampSchema.optional(),
});
export type FundPaidRevision = z.infer<typeof FundPaidRevisionSchema>;

/** The answer: the round opened from the wallet, or the card handoff the Payment Element confirms. */
export const PaidRevisionFundingSchema = z.discriminatedUnion("method", [
	z.object({ method: z.literal("wallet"), revisionId: uuid, escrowId: uuid.nullable() }),
	z.object({ method: z.literal("card"), revisionId: uuid, handoff: CardPaymentHandoffSchema }),
]);
export type PaidRevisionFunding = z.infer<typeof PaidRevisionFundingSchema>;
// #endregion

// #region Payout accounts — Stripe Connect (finance.payout_accounts)
/**
 * `finance.payout_accounts.status` — the Connect account's readiness to RECEIVE transfers, mapped from
 * the v2 recipient capability `stripe_balance.stripe_transfers` by {@link payoutAccountStatusFor}.
 */
export const PayoutAccountStatus = z.enum([
	"pending_verification",
	"verified",
	"restricted",
	"disabled",
]);
export type PayoutAccountStatus = z.infer<typeof PayoutAccountStatus>;

/** `finance.payout_accounts.owner_type` — the shared five-value finance owner axis. */
export const PayoutAccountOwnerType = FinanceOwnerType;
export type PayoutAccountOwnerType = FinanceOwnerType;

/** A row of `finance.payout_accounts` — a provider payout destination (a Stripe Connect account). */
export const PayoutAccountSchema = z.object({
	id: uuid,
	ownerType: PayoutAccountOwnerType,
	ownerId: uuid,
	provider: z.string().max(60),
	/** The Stripe connected-account id (placeholder `XXXX-XXXX` in docs). */
	accountId: z.string().max(255),
	status: PayoutAccountStatus,
	createdAt: timestamp,
	updatedAt: timestamp,
});
export type PayoutAccount = z.infer<typeof PayoutAccountSchema>;

/**
 * `finance.payout_status` — the in-flight lifecycle of a withdrawal, member for member with the
 * Postgres enum (spelled `cancelled`, unlike the processor-facing `canceled` of
 * {@link InboundPaymentStatus}, because the column predates this module). `reversed`: sent, then
 * wholly reversed by the platform and returned to the wallet (Decision #202).
 */
export const PayoutStatus = z.enum(["pending", "paid", "failed", "cancelled", "reversed"]);
export type PayoutStatus = z.infer<typeof PayoutStatus>;

/**
 * The connected account's own payout to the bank (`finance.payouts.bank_status`, from Connect
 * `payout.paid` / `payout.failed` / `payout.canceled`). `null` until Stripe reports it. `canceled` is
 * spelled as Stripe spells it: the money is back in the connected account's balance and is paid out
 * again, and nothing returns to the wallet (Decision #337, ruling M9).
 */
export const BankPayoutStatus = z.enum(["paid", "failed", "canceled"]);
export type BankPayoutStatus = z.infer<typeof BankPayoutStatus>;

/**
 * A row of `finance.payouts` — one attempt to move money OUT of a wallet, the twin of
 * {@link InboundPaymentSchema}. `providerRef` is the Stripe Transfer id the `transfer.created` webhook
 * binds; `transactionId` is the ledger debit. After the transfer (Decision #202): `reversedCents` is
 * what `transfer.reversed` has returned to the wallet, and `bankStatus` is the connected account's
 * onward payout to the bank.
 */
export const PayoutSchema = z.object({
	id: uuid,
	walletId: uuid,
	destinationMethodId: uuid.nullable(),
	scheduleId: uuid.nullable(),
	amountCents: minorUnitsPositive,
	currency,
	status: PayoutStatus,
	instant: z.boolean(),
	provider: z.string().max(60),
	providerRef: z.string().max(255).nullable(),
	transactionId: uuid.nullable(),
	failureReason: z.string().max(400).nullable(),
	initiatedAt: timestamp,
	settledAt: timestamp.nullable(),
	createdAt: timestamp,
	/** The connected account (`acct_…`) the transfer goes to; `null` on rows from before it was recorded. */
	destinationAccount: z.string().max(255).nullable(),
	reversedCents: minorUnitsNonNeg,
	bankStatus: BankPayoutStatus.nullable(),
	/** The connected account's Stripe Payout id (`po_…`). */
	bankPayoutRef: z.string().max(255).nullable(),
	/** Stripe's failure CODE for a failed bank payout (`account_closed`, …) — never its prose. */
	bankFailureCode: z.string().max(80).nullable(),
	bankStatusAt: timestamp.nullable(),
	/** The stale-payout sweep's lease and attempt count (`finance.fn_claim_stale_payouts`). */
	sweptAt: timestamp.nullable(),
	sweepAttempts: z.number().int().min(0),
});
export type Payout = z.infer<typeof PayoutSchema>;

/** The v2 capability status Stripe reports for `stripe_balance.stripe_transfers`. */
export const TransfersCapabilityStatus = z.enum(["active", "pending", "restricted", "unsupported"]);
export type TransfersCapabilityStatus = z.infer<typeof TransfersCapabilityStatus>;

/**
 * Map the v2 recipient capability onto the stored account status. `null` — Stripe has not reported
 * the capability yet (a just-created account) — is `pending_verification`, never `verified`: an
 * account is payable only once Stripe says transfers are active.
 */
export function payoutAccountStatusFor(
	capability: TransfersCapabilityStatus | null,
): PayoutAccountStatus {
	switch (capability) {
		case "active":
			return "verified";
		case "restricted":
			return "restricted";
		case "unsupported":
			return "disabled";
		default:
			return "pending_verification";
	}
}

/**
 * Whose payout account a request is about: the caller's own, a team's, or a client business's (both
 * need `manage_billing`). A business's Connect onboarding is its Level-3 KYB check — a verified account
 * is mirrored onto `org.business_profiles.kyb_status` by `finance.sync_payout_account`.
 */
export const PayoutAccountScopeKind = z.enum(["personal", "team", "business"]);
export type PayoutAccountScopeKind = z.infer<typeof PayoutAccountScopeKind>;

/** The entity a shared scope names, or `null` for a personal one. */
export function payoutEntityId(
	owner: { scope: PayoutAccountScopeKind; teamId?: string | null; businessId?: string | null },
): string | null {
	if (owner.scope === "team") return owner.teamId ?? null;
	if (owner.scope === "business") return owner.businessId ?? null;
	return null;
}

const scopeRefinement = <T extends { scope: PayoutAccountScopeKind; teamId?: string | null; businessId?: string | null }>(
	schema: z.ZodType<T>,
) =>
	schema
		.refine((input) => input.scope !== "team" || typeof input.teamId === "string", {
			message: "Choose the team whose payout account this is.",
			path: ["teamId"],
		})
		.refine((input) => input.scope !== "business" || typeof input.businessId === "string", {
			message: "Choose the business to verify.",
			path: ["businessId"],
		});

/** The surface a Stripe-hosted onboarding flow returns to. */
export const OnboardingReturn = z.enum(["wallet", "settings"]);
export type OnboardingReturn = z.infer<typeof OnboardingReturn>;

/** The page a return lands on — the business KYB check always belongs to the settings page. */
export function onboardingReturnPath(
	owner: { scope: PayoutAccountScopeKind },
	back: OnboardingReturn | null | undefined,
): string {
	return owner.scope === "business" || back === "settings" ? "/settings/verification" : "/wallet";
}

export const PayoutAccountScopeSchema = scopeRefinement(z.object({
	scope: PayoutAccountScopeKind,
	teamId: uuid.nullable().optional(),
	businessId: uuid.nullable().optional(),
}));
export type PayoutAccountScope = z.infer<typeof PayoutAccountScopeSchema>;

/**
 * Start (or resume) Stripe-hosted payout onboarding. `country` is the ISO 3166-1 alpha-2 country the
 * payouts are FOR — asked explicitly rather than inferred, because the processor fixes an account's
 * country at creation and it can never be changed afterwards (and profiles store a free-text country
 * name, not a code). Ignored when the owner already holds an account.
 */
export const ConnectOnboardingInputSchema = scopeRefinement(z.object({
	scope: PayoutAccountScopeKind,
	teamId: uuid.nullable().optional(),
	businessId: uuid.nullable().optional(),
	country: z.string({ error: "Choose the country your payouts are for." })
		.regex(/^[A-Za-z]{2}$/, "Choose the country your payouts are for."),
	/** Where Stripe's hosted flow lands the person afterwards: the wallet (default) or the settings page. */
	returnTo: OnboardingReturn.optional(),
}));
export type ConnectOnboardingInput = z.infer<typeof ConnectOnboardingInputSchema>;

/**
 * Start the Level-3 KYB check for a client business (`POST /api/finance/verify/kyb`): Stripe Connect
 * onboarding for the business's own account, which collects and verifies the company's details.
 */
export const KybOnboardingInputSchema = z.object({
	businessId: uuid,
	country: z.string({ error: "Choose the country the business is registered in." })
		.regex(/^[A-Za-z]{2}$/, "Choose the country the business is registered in."),
});
export type KybOnboardingInput = z.infer<typeof KybOnboardingInputSchema>;

/**
 * DEVELOPMENT ONLY — which verification step `POST /api/finance/verify/force` completes without
 * Stripe (Decision #691): the identity check, the payout account, or both (the Dev Context Switcher's
 * earning gate, and the default when the body names none).
 */
export const DevVerificationStep = z.enum(["identity", "payouts", "both"]);
export type DevVerificationStep = z.infer<typeof DevVerificationStep>;

/** The body of `POST /api/finance/verify/force`. */
export const DevVerificationInputSchema = z.object({
	step: DevVerificationStep.default("both"),
});
export type DevVerificationInput = z.infer<typeof DevVerificationInputSchema>;

/**
 * Whether a Connect account id is a development STAND-IN rather than a Stripe account (Decision #691):
 * the sandbox's `acct_DEV…` and the seed personas' `acct_seed_…`. Neither exists at Stripe, so
 * nothing re-reads one from Stripe or opens Stripe-hosted onboarding for it.
 */
export function isStandInConnectAccount(accountId: string | null | undefined): boolean {
	return typeof accountId === "string" && /^acct_(DEV|seed_)/.test(accountId);
}

/** Where a payout account stands, as the owner may see it. */
export const ConnectAccountStatusSchema = z.object({
	ownerType: PayoutAccountOwnerType,
	ownerId: uuid,
	/** `null` until onboarding has created the connected account. */
	accountId: z.string().max(255).nullable(),
	status: z.union([PayoutAccountStatus, z.literal("not_started")]),
	/** The raw capability Stripe last reported, when this answer came from Stripe. */
	transfersCapability: TransfersCapabilityStatus.nullable(),
	/**
	 * Whether money can be paid out to this owner — for a freelancer, the `payout_ready` half of the
	 * earning gate (`finance.fn_freelancer_payout_ready` also requires KYC).
	 */
	payoutReady: z.boolean(),
});
export type ConnectAccountStatus = z.infer<typeof ConnectAccountStatusSchema>;

/** A single-use Stripe-hosted onboarding link plus the account it onboards. */
export const ConnectOnboardingLinkSchema = z.object({
	url: z.string().url().max(2000),
	expiresAt: timestamp,
	account: ConnectAccountStatusSchema,
});
export type ConnectOnboardingLink = z.infer<typeof ConnectOnboardingLinkSchema>;
// #endregion

// #region Identity (finance.verification_cases, provider stripe_identity)
/**
 * What the browser needs to run a Stripe Identity check: the hosted `url` (redirect flow) and the
 * `clientSecret` (Stripe.js modal flow) — either works. Neither is stored.
 */
export const IdentitySessionHandoffSchema = z.object({
	caseId: uuid,
	status: KycStatus,
	/** The verification session id (placeholder `XXXX-XXXX` in docs). */
	providerRef: stripeId("vs"),
	url: z.string().url().max(2000).nullable(),
	clientSecret: z.string().max(500).nullable(),
	publishableKey: z.string().max(255).nullable(),
	mode: StripeMode,
});
export type IdentitySessionHandoff = z.infer<typeof IdentitySessionHandoffSchema>;

/** One client business in the verification picture, and whether the caller may start its KYB. */
export const BusinessVerificationEntrySchema = z.object({
	id: uuid,
	name: z.string().max(200),
	kybStatus: KycStatus,
	kybVerifiedAt: timestamp.nullable(),
	/** `manage_billing` on the business — only such a member may start or resume its check. */
	canManage: z.boolean(),
});
export type BusinessVerificationEntry = z.infer<typeof BusinessVerificationEntrySchema>;

/**
 * The caller's whole verification picture (`GET /api/finance/verify/status`, read by
 * `/settings/verification`): their own Level-2 KYC, their personal payout account, and the Level-3 KYB
 * of every client business they belong to. Statuses only — no document, no provider reference.
 */
export const VerificationStatusSchema = z.object({
	isFreelancer: z.boolean(),
	kycStatus: KycStatus,
	kycTier: z.number().int().min(1).max(3).nullable(),
	payoutReady: z.boolean(),
	/** The latest identity case, when there is one. */
	latestCase: z.object({
		status: KycStatus,
		createdAt: timestamp,
		decidedAt: timestamp.nullable(),
	}).nullable(),
	/** The personal Connect payout account — `null` when payments are not connected here. */
	payoutAccount: ConnectAccountStatusSchema.nullable(),
	businesses: z.array(BusinessVerificationEntrySchema),
	/** False when the processor is not connected in this environment: every start control is locked. */
	processorConnected: z.boolean(),
});
export type VerificationStatus = z.infer<typeof VerificationStatusSchema>;
// #endregion

// #region Saved cards (SetupIntent → finance.payment_methods + finance.saved_cards)
/** Whose card is being saved: the caller's own, or a team/business they manage billing for. */
export const CardOwnerScope = z.enum(["personal", "team", "business"]);
export type CardOwnerScope = z.infer<typeof CardOwnerScope>;

/** Start saving a card (`POST /api/finance/cards/setup`). */
export const CreateCardSetupSchema = z.object({
	scope: CardOwnerScope,
	/** The team/business id; ignored for `personal`. */
	contextId: z.string().max(64).nullable().optional(),
});
export type CreateCardSetup = z.infer<typeof CreateCardSetupSchema>;

/**
 * The payment-method types a card is saved with: card only. ONE list read by both halves of the
 * deferred card setup — the browser's Elements group (`allowedPaymentMethodTypes`) and the server's
 * SetupIntent (`allowed_payment_method_types`) — because Stripe requires the Elements options and the
 * intent created at Save to match; a form that offered a method the intent then refused would fail
 * only after the person had typed their card.
 */
export const CARD_SETUP_PAYMENT_METHOD_TYPES = ["card"] as const;
export type CardSetupPaymentMethodType = (typeof CARD_SETUP_PAYMENT_METHOD_TYPES)[number];

/**
 * What the browser needs to mount the card form BEFORE any SetupIntent exists
 * (`GET /api/finance/cards/setup`) — Stripe's "collect payment details before creating an Intent"
 * flow. Only the publishable key and the mode: the SetupIntent is opened when the person presses
 * Save (`POST` on the same path), so an Add card dialog that is opened and abandoned creates nothing
 * at Stripe.
 */
export const CardSetupConfigSchema = z.object({
	publishableKey: z.string().max(255).nullable(),
	mode: StripeMode,
});
export type CardSetupConfig = z.infer<typeof CardSetupConfigSchema>;

/**
 * What the browser needs to confirm the card it collected, as a SetupIntent created at Save. The
 * card number goes from the Element straight to Stripe; Projective only ever sees the `pm_…` id.
 */
export const CardSetupHandoffSchema = z.object({
	setupIntentId: stripeId("seti"),
	clientSecret: z.string().min(1).max(500),
	publishableKey: z.string().max(255).nullable(),
	mode: StripeMode,
	scope: CardOwnerScope,
	contextId: z.string().max(64).nullable(),
});
export type CardSetupHandoff = z.infer<typeof CardSetupHandoffSchema>;

/** Record the card a confirmed SetupIntent saved (`POST /api/finance/cards/confirm`). */
export const ConfirmCardSetupSchema = z.object({
	setupIntentId: stripeId("seti"),
	scope: CardOwnerScope,
	contextId: z.string().max(64).nullable().optional(),
	makeDefault: z.boolean().optional(),
});
export type ConfirmCardSetup = z.infer<typeof ConfirmCardSetupSchema>;

/** The saved card, as its display projection — never anything that could charge it. */
export const SavedCardResultSchema = z.object({
	methodId: uuid,
	cardId: uuid,
	brand: z.string().max(40),
	last4: z.string().regex(/^[0-9]{4}$/).nullable(),
	expMonth: z.number().int().min(1).max(12).nullable(),
	expYear: z.number().int().nullable(),
	isDefault: z.boolean(),
});
export type SavedCardResult = z.infer<typeof SavedCardResultSchema>;
// #endregion

// #region Withdrawals (finance.payouts → Stripe Transfer)
/**
 * A withdrawal's outcome: the payout row, the connected account it went to, and whether this call
 * replayed an earlier attempt. `payout.status` is `paid` once the Transfer exists (the money has left
 * Projective for the owner's Stripe account, which pays their bank on its own schedule), `failed` when
 * Stripe refused (the money is back in the wallet), `pending` only while the answer is unknown.
 */
export const PayoutResultSchema = z.object({
	payout: PayoutSchema,
	destination: z.string().max(255).nullable(),
	replayed: z.boolean(),
});
export type PayoutResult = z.infer<typeof PayoutResultSchema>;

/**
 * What the stale-payout sweep did with one payout stuck in `pending` (`POST /api/finance/cron/payouts`,
 * Decision #202): `completed` (its transfer was found, or re-sent under the same idempotency key),
 * `failed` (Stripe refused, or no transfer exists past the key's 24-hour life — the money is back in
 * the wallet), `retry` (Stripe could not be reached; the next sweep tries again).
 */
export const StalePayoutOutcome = z.enum(["completed", "failed", "retry"]);
export type StalePayoutOutcome = z.infer<typeof StalePayoutOutcome>;

/** One sweep's answer: how many payouts it claimed, and what happened to each. */
export const StalePayoutSweepSchema = z.object({
	claimed: z.number().int().min(0),
	completed: z.number().int().min(0),
	failed: z.number().int().min(0),
	retry: z.number().int().min(0),
	results: z.array(z.object({
		payoutId: uuid,
		outcome: StalePayoutOutcome,
		transfer: z.string().max(255).nullable(),
		detail: z.string().max(200).nullable(),
	})).max(200),
});
export type StalePayoutSweep = z.infer<typeof StalePayoutSweepSchema>;

/**
 * What `finance.fn_claim_due_payout_schedules` did with one due schedule (Decision #337, ruling M6):
 * `begun` (the whole of Available was debited as the schedule's author through `begin_payout`; the
 * Transfer is still to send), `skipped` (Available was below the currency's minimum withdrawal), or
 * `refused` (a gate refused the author; nothing moved and the refusal counts against the schedule).
 */
export const PayoutScheduleRunOutcome = z.enum(["begun", "skipped", "refused"]);
export type PayoutScheduleRunOutcome = z.infer<typeof PayoutScheduleRunOutcome>;

/** One run the payout-schedule claim returned. `payout` and `destination` are set only when `begun`. */
export const PayoutScheduleRunSchema = z.object({
	scheduleId: uuid,
	runAt: timestamp,
	outcome: PayoutScheduleRunOutcome,
	amountCents: minorUnitsNonNeg,
	currency,
	payout: PayoutSchema.nullable(),
	destination: z.string().max(255).nullable(),
	replayed: z.boolean(),
	/** `below_minimum` for a skip, the refusal's sentence for a refusal, else `null`. */
	detail: z.string().max(400).nullable(),
	/** A refusal's SQLSTATE. */
	code: z.string().max(5).nullable(),
	/** Whether this refusal was the third in a row, which paused the schedule. */
	paused: z.boolean(),
});
export type PayoutScheduleRun = z.infer<typeof PayoutScheduleRunSchema>;

/**
 * What the payout-schedule sweep did with one run (`POST /api/finance/cron/payout-schedules`):
 * `sent` (the Transfer exists and the payout is paid), `pending` (Stripe's answer was lost; the payout
 * stays pending with the money held and the stale-payout sweep closes it), `failed` (Stripe refused;
 * the money is back in the wallet and the refusal counts against the schedule), or the claim's own
 * `skipped` / `refused`.
 */
export const PayoutScheduleSweepOutcome = z.enum([
	"sent",
	"pending",
	"failed",
	"skipped",
	"refused",
]);
export type PayoutScheduleSweepOutcome = z.infer<typeof PayoutScheduleSweepOutcome>;

/** One payout-schedule sweep's answer. */
export const PayoutScheduleSweepSchema = z.object({
	claimed: z.number().int().min(0),
	sent: z.number().int().min(0),
	pending: z.number().int().min(0),
	failed: z.number().int().min(0),
	skipped: z.number().int().min(0),
	refused: z.number().int().min(0),
	results: z.array(z.object({
		scheduleId: uuid,
		outcome: PayoutScheduleSweepOutcome,
		payoutId: uuid.nullable(),
		detail: z.string().max(400).nullable(),
	})).max(200),
});
export type PayoutScheduleSweep = z.infer<typeof PayoutScheduleSweepSchema>;

/**
 * What the card-payment recovery sweep did with one payment still unsettled after its grace period
 * (`POST /api/finance/cron/card-payments`, FINANCE_COMPLETENESS_AUDIT N1): `settled` (Stripe holds a
 * succeeded intent for it and `finance.settle_card_payment` credited it, or held it for
 * reconciliation), `unpaid` (no succeeded intent yet — asked again a grace period later), `canceled`
 * (its intent still waited on the payer 24 hours after it was created, so the sweep cancelled it at
 * Stripe; the `payment_intent.canceled` webhook then marks the payment, audits/finance.md CO15), `retry`
 * (Stripe or the ledger could not be reached; the next sweep tries again).
 */
export const CardPaymentSweepOutcome = z.enum(["settled", "unpaid", "canceled", "retry"]);
export type CardPaymentSweepOutcome = z.infer<typeof CardPaymentSweepOutcome>;

/** One card-payment sweep's answer: how many payments it leased, and what happened to each. */
export const CardPaymentSweepSchema = z.object({
	claimed: z.number().int().min(0),
	settled: z.number().int().min(0),
	unpaid: z.number().int().min(0),
	canceled: z.number().int().min(0),
	retry: z.number().int().min(0),
	results: z.array(z.object({
		paymentId: uuid,
		outcome: CardPaymentSweepOutcome,
		paymentIntent: z.string().max(255).nullable(),
		detail: z.string().max(200).nullable(),
	})).max(200),
});
export type CardPaymentSweep = z.infer<typeof CardPaymentSweepSchema>;
// #endregion

// #region Card-backed wallet actions
/**
 * The extra an action that needs the card in the browser answers with, beside the refreshed overview:
 * a PaymentIntent to confirm (Top up) or a SetupIntent to confirm (Add card). Declared here, not in
 * wallet.ts, because this module already depends on wallet.ts and the reverse would be a cycle.
 */
export const WalletCardHandoffSchema = z.object({
	payment: CardPaymentHandoffSchema.optional(),
	setup: CardSetupHandoffSchema.optional(),
	payout: PayoutResultSchema.optional(),
});
export type WalletCardHandoff = z.infer<typeof WalletCardHandoffSchema>;

/**
 * The Income Smoother fee on a smoothed amount: `income_smoother_fee_bp` of it, floored — the rule the
 * enrolment dialog previews. Pure, and the only implementation; the smoothing disbursement that will
 * charge it is not built yet (Decision #126), so nothing deducts it today.
 */
export function incomeSmootherFeeMinor(amountMinor: number, feeBp: number): number {
	if (!Number.isFinite(amountMinor) || amountMinor <= 0 || !Number.isFinite(feeBp) || feeBp <= 0) return 0;
	return Math.floor((Math.trunc(amountMinor) * Math.trunc(feeBp)) / 10000);
}
// #endregion

// #region Webhooks
/**
 * Every Stripe event type the snapshot webhook ACTS on — the one list; SYSTEM_ARCHITECTURE links here
 * rather than restating it. The four the architecture names (succeeded, verified, transfer created,
 * dispute created) plus the failure halves of the same two lifecycles — without them a declined card
 * or a failed ID check would sit at "pending" forever — and every later money event below. Every
 * other type is acknowledged and ignored.
 */
export const HANDLED_STRIPE_EVENTS = [
	"payment_intent.succeeded",
	"payment_intent.payment_failed",
	"payment_intent.canceled",
	"identity.verification_session.verified",
	"identity.verification_session.requires_input",
	"identity.verification_session.canceled",
	"transfer.created",
	"charge.dispute.created",
	// Decision #126: the dispute's outcome, a Connect account's status change (v1 snapshot event; the
	// v2 thin `v2.core.account[configuration.recipient].capability_status_updated` arrives on its own
	// endpoint — see HANDLED_STRIPE_THIN_EVENTS), and a card a SetupIntent saved.
	"charge.dispute.closed",
	"account.updated",
	"setup_intent.succeeded",
	// Decision #202: the withdrawal after its transfer — a platform reversal, and the connected
	// account's own payout to its bank (Connect events, delivered with `event.account`).
	"transfer.reversed",
	"payout.paid",
	"payout.failed",
	// audits/finance.md H3: a refund made at Stripe, a dispute's review and its funds, and a cancelled bank
	// payout (a Connect event, like payout.paid / payout.failed).
	"charge.refunded",
	"charge.dispute.updated",
	"charge.dispute.funds_withdrawn",
	"charge.dispute.funds_reinstated",
	"payout.canceled",
	// FBP MR3: a refund's own lifecycle (docs.stripe.com/refunds#refund-events). `charge.refunded`
	// carries the running total and moves the ledger; these say which refund it was, link it to the
	// row an operator started (`metadata.projective_card_refund_id`), and record a refund that fails
	// or is canceled, which gives back what it took. `charge.refund.updated` is deprecated in favour
	// of `refund.updated` and is not subscribed.
	"refund.created",
	"refund.updated",
	"refund.failed",
	// SBP S4 (Decision #252 (f), #618): a plan bought through Stripe Billing Checkout, its subscription's
	// life, and each invoice it pays or fails to pay. The platform's own revenue: no wallet moves.
	"checkout.session.completed",
	"customer.subscription.created",
	"customer.subscription.updated",
	"customer.subscription.deleted",
	"invoice.paid",
	"invoice.payment_failed",
] as const;
export type HandledStripeEvent = (typeof HANDLED_STRIPE_EVENTS)[number];

/** Whether the webhook acts on an event type. */
export function isHandledStripeEvent(type: string): type is HandledStripeEvent {
	return (HANDLED_STRIPE_EVENTS as readonly string[]).includes(type);
}

/**
 * The Accounts v2 THIN events the second endpoint (`/api/finance/webhooks/stripe-v2`) acts on. A thin
 * event carries only the related object's id, never its state, so the handler re-reads the account
 * from Stripe before applying anything — the same rule the snapshot `account.updated` follows.
 */
export const HANDLED_STRIPE_THIN_EVENTS = [
	"v2.core.account[configuration.recipient].capability_status_updated",
	"v2.core.account.updated",
] as const;
export type HandledStripeThinEvent = (typeof HANDLED_STRIPE_THIN_EVENTS)[number];

/** Whether the v2 endpoint acts on a thin event type. */
export function isHandledStripeThinEvent(type: string): type is HandledStripeThinEvent {
	return (HANDLED_STRIPE_THIN_EVENTS as readonly string[]).includes(type);
}

/**
 * What one delivery did: `applied` (the ledger/caches changed), `replayed` (this event id was already
 * processed — nothing changed twice), `unmatched` (a genuine event about an object Projective did not
 * create — recorded for reconciliation, nothing moved), `ignored` (a type this endpoint does not act
 * on, or an event from the other Stripe mode).
 */
export const StripeWebhookOutcome = z.enum(["applied", "replayed", "unmatched", "ignored"]);
export type StripeWebhookOutcome = z.infer<typeof StripeWebhookOutcome>;

/** The webhook's answer body. Stripe reads only the status; this is for the logs and the tests. */
export const StripeWebhookReceiptSchema = z.object({
	received: z.literal(true),
	eventId: z.string().max(255),
	type: z.string().max(120),
	outcome: StripeWebhookOutcome,
	detail: z.string().max(200).nullable(),
});
export type StripeWebhookReceipt = z.infer<typeof StripeWebhookReceiptSchema>;
// #endregion
