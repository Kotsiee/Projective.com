import { z } from "zod";
import { currency, minorUnitsNonNeg, timestamp, uuid } from "./common.ts";
import { KycStatus } from "./verification.ts";
import { FxSnapshotSchema } from "./ledger.ts";
import { formatMoney, MoneyViewSchema } from "./wallet.ts";
import { CardBrand } from "./card-art.ts";
import { CardPaymentHandoffSchema } from "./payments.ts";
import { SpendApprovalRefSchema } from "./vault.ts";
import { SpendGateReason } from "./spend-gate.ts";
import {
	AppliedPromoSchema,
	BasketGroupSchema,
	BasketItem,
	BasketItemSchema,
	itemKindMeta,
	PurchaseOwnerType,
	reference,
} from "./basket.ts";
import {
	BillingContextSchema,
	buyerDetailsComplete,
	BuyerDetailsSchema,
	MonthlyInvoicingSchema,
} from "./buyer.ts";

/**
 * finance checkout — the Zod SSOT for the payment surface: saved cards, the payment-provider offer,
 * the whole server projection the checkout page renders, and the **one arithmetic path** every total
 * on the platform is computed through.
 *
 * **Why the calculators live here and not in a service.** `basketSubtotal`/`applyDiscounts`/
 * `clientFeeFor`/`checkoutTotals` are pure, integer-only, and exported from the SSOT so the fat
 * service, the API route's re-validation, and any client-side preview all call the *same* function.
 * A second implementation is how two surfaces come to round a fee differently and only one of them is
 * what the buyer is charged. This mirrors `ticketCostLines`/`reconcileCard` in
 * `@projective/types/projects/board` (CLAUDE.md Decisions #64/#66).
 *
 * They return **integer minor units**, never a {@link MoneyViewSchema}: a `MoneyView` carries a
 * server-formatted display string, and minting one client-side would let a client-formatted figure
 * reach a surface that is supposed to render only what the server said. The service wraps these
 * integers into `MoneyView`s; a client preview formats them with {@link formatMoney}.
 *
 * Only enum/array/object/number/string/boolean primitives are used so the schemas stay stable across
 * Zod majors (matching `common.ts`).
 */

// #region Fees
// What Projective charges lives in the dependency-free leaf `./fee.ts`, so a client surface that needs
// only a fee does not pull these schemas; re-exported here.
export * from "./fee.ts";
// #endregion

// #region Saved cards
/**
 * A card on file.
 *
 * ⚠️ **There is no PAN field and no CVV field, not even optional.** Card data is Stripe-owned
 * (`finance/methods.ts`, `finance-model.md` §Payment Methods): we hold an opaque
 * `stripePaymentMethodId` plus the display fragments Stripe itself returns. `binNumber` is the leading
 * issuer-identification digits only — it identifies a card *programme*, never an account — and exists
 * solely so {@link resolveCardArt} can derive a face without a network request. A schema that cannot
 * express a card number cannot leak one.
 */
export const SavedCardSchema = z.object({
	id: reference,
	ownerType: PurchaseOwnerType,
	ownerId: reference,
	/** The `finance.payment_methods` row this card is registered as, once promoted; else `null`. */
	paymentMethodId: reference.nullable(),
	/** The opaque Stripe PaymentMethod reference. Placeholder `XXXX-XXXX` in docs and examples. */
	stripePaymentMethodId: z.string().min(1).max(200),
	/** `finance.card_brand` — the display fragment Stripe returns. `unknown` is the column default. */
	brand: CardBrand,
	/**
	 * The final four digits — the only part of the number we ever hold. Nullable to mirror the column:
	 * a wallet-wrapped or vault instrument may carry none.
	 */
	last4: z.string().max(4).nullable(),
	expMonth: z.number().int().min(1).max(12).nullable(),
	expYear: z.number().int().min(2000).max(2100).nullable(),
	cardholderName: z.string().max(120).nullable(),
	/**
	 * The 6–8 digit issuer identification number. **Usually `null`** — Stripe returns an IIN only under
	 * an explicitly granted entitlement — so every consumer must degrade to {@link brand} alone, which
	 * is exactly what {@link resolveCardArt} does.
	 */
	binNumber: z.string().regex(/^[0-9]{6,8}$/, "Expected 6–8 issuer-identification digits.")
		.nullable(),
	/** Whether this card spends an entity's money — the gate in {@link availableProviders}. */
	isBusinessCard: z.boolean(),
	isDefault: z.boolean(),
	/**
	 * The user who added the card (an entity card is added by a member and audited to them). Nullable:
	 * the column is `ON DELETE SET NULL`, so a departed member does not erase the entity's saved card.
	 */
	createdByUserId: reference.nullable(),
	createdAt: timestamp,
	/** Derived server-side against the server clock — a client clock must not decide a card is dead. */
	isExpired: z.boolean(),
});
export type SavedCard = z.infer<typeof SavedCardSchema>;

/**
 * Register a card. The payload carries a **tokenised reference only** — the number is collected by
 * Stripe Elements in an iframe we do not script, so it never enters this application's memory, let
 * alone this schema. `brand`/`last4`/expiry are read back from Stripe on the server, which is why they
 * are absent here: accepting them from the client would let a caller mislabel a card.
 */
export const SaveCardInputSchema = z.object({
	ownerType: PurchaseOwnerType,
	ownerId: reference,
	/** The opaque token Stripe Elements hands back. */
	stripePaymentMethodId: z.string().min(1).max(200),
	cardholderName: z.string().max(120).nullable(),
	/** Marks the card as spending an entity's money; refused server-side for a non-member. */
	isBusinessCard: z.boolean(),
	/** Make this the owner's default card after it is attached. */
	setDefault: z.boolean(),
	label: z.string().max(120).nullable(),
});
export type SaveCardInput = z.infer<typeof SaveCardInputSchema>;
// #endregion

// #region Payment providers
/**
 * The ways a checkout can be paid.
 *
 * `express` is ONE route, not three: Apple Pay, Google Pay and PayPal arrive through Stripe's Express
 * Checkout Element, which decides — from the device, the browser and the account's enabled methods —
 * which of them it can actually show (Decision #153). The server cannot know that, so it offers the
 * route and the Element offers the buttons. The three per-vendor routes this enum used to carry were
 * refused in every environment and drawn as hand-made buttons; they are gone with those buttons.
 */
export const PaymentProvider = z.enum([
	"card",
	"wallet",
	"express",
	"invoice",
]);
export type PaymentProvider = z.infer<typeof PaymentProvider>;

/**
 * One provider's offer.
 *
 * A refused provider is **rendered and disabled with its reason**, never omitted. A payment method
 * that is silently absent is unexplainable: the buyer cannot tell whether they are ineligible, whether
 * the platform is broken, or whether they simply cannot see it — which is the same gate/absence
 * distinction the `/wallet` surface draws (CLAUDE.md Decision #60).
 */
export const ProviderAvailabilitySchema = z.object({
	provider: PaymentProvider,
	available: z.boolean(),
	/** A display-ready sentence explaining the refusal; `null` when {@link available}. */
	reason: z.string().max(200).nullable(),
});
export type ProviderAvailability = z.infer<typeof ProviderAvailabilitySchema>;

/** What {@link availableProviders} needs to decide the offer. */
export interface ProviderContext {
	/** Whose money is being spent. */
	ownerType: PurchaseOwnerType;
	/** Whether the acting user is an authorised member of that owner (always true for their own money). */
	actingIsMember: boolean;
	/**
	 * The ONE wallet a wallet payment debits (`finance.place_wallet_order`): the account's wallet in
	 * the charge's own currency, its Available balance and the charge both in that currency's integer
	 * minor units, never converted or totalled across currencies. `null` when the lines are priced in
	 * more than one currency, so no single charge, and no single wallet, exists.
	 *
	 * Its `chargeMinor` and `currency` are the order's charge, which the invoice route is judged
	 * against as well: an on-account order credits this same wallet with the charge and is paid from
	 * it (`finance.place_on_account_order`).
	 */
	wallet: { availableMinor: number; chargeMinor: number; currency: string } | null;
	savedCards: readonly SavedCard[];
	/** KYB status of the spending entity; `null` for an individual. */
	kybStatus: KycStatus | null;
	/** The entity's verification tier — Level 3 is Business/KYB (`PRODUCT_SPEC` §Identity). */
	verificationTier: number | null;
	/**
	 * A business's standing for paying on account (PRODUCT_SPEC §Escrow, Wallets & Finance #4), read
	 * in the CHARGE currency (`finance.get_on_account_standing`): on monthly invoicing, with an overdue
	 * invoice or not, its on-account limit in that currency and how much more it may owe under it. A
	 * limit of `0` — none configured, or one set to nothing — means paying on account is not offered
	 * in that currency. Absent or `null` for anyone who cannot pay on account.
	 */
	onAccount?: {
		monthly: boolean;
		overdue: boolean;
		limitMinor: number;
		headroomMinor: number;
	} | null;
}

/** Owner types whose money belongs to an entity rather than to the acting individual. */
function isEntityOwner(ownerType: PurchaseOwnerType): boolean {
	return ownerType === "business" || ownerType === "team" || ownerType === "enterprise";
}

const KYB_TIER = 3;

/**
 * Resolve which payment providers this buyer may use, and why not for each one they may not.
 *
 * The three rules, in the order they bind:
 *
 *  1. **An individual may not purchase on an entity's behalf.** If the basket spends entity money and
 *     the acting user is not a member of that entity, every provider is refused — there is no path
 *     that lets a non-member charge a business, including their own card.
 *  2. **An entity may only spend from its Projective wallet or a verified business card.** The
 *     express wallets (Apple Pay, Google Pay, PayPal) are individual instruments; offering them in an
 *     entity context would invite a member to front an entity purchase personally, which breaks
 *     attribution and refunds. For an individual the route is always offered — whether a given
 *     device can show any of its buttons is the Express Checkout Element's decision, not this one.
 *  3. **Invoicing requires KYB Level 3.** Deferred settlement is credit, and credit is extended to a
 *     verified business, never to an individual. It is judged in the CHARGE currency, the one the
 *     on-account credit is made in (FINANCE_COMPLETENESS_AUDIT N23).
 *
 * Pure and total — the same inputs always yield the same offer, so the server's decision and the
 * client's rendering of it cannot diverge. Returns every provider in the enum's declared order, which
 * is also the display order.
 */
export function availableProviders(ctx: ProviderContext): ProviderAvailability[] {
	const entity = isEntityOwner(ctx.ownerType);

	if (entity && !ctx.actingIsMember) {
		const reason =
			"Only a member of this account can pay from it. Switch to your personal account to buy this yourself.";
		return PaymentProvider.options.map((provider) => ({ provider, available: false, reason }));
	}

	const businessCards = ctx.savedCards.filter((c) => c.isBusinessCard && !c.isExpired);
	const kybVerified = ctx.kybStatus === "verified" && (ctx.verificationTier ?? 0) >= KYB_TIER;

	const entityOnlyReason =
		"A business purchase must be paid from the business wallet or a business card.";

	const offer: ProviderAvailability[] = [];

	for (const provider of PaymentProvider.options) {
		switch (provider) {
			case "card": {
				if (entity) {
					offer.push(
						businessCards.length > 0 ? { provider, available: true, reason: null } : {
							provider,
							available: false,
							reason:
								"Add a business card to this account to pay by card. Personal cards cannot be used here.",
						},
					);
				} else {
					offer.push({ provider, available: true, reason: null });
				}
				break;
			}
			case "wallet": {
				offer.push(walletOffer(ctx.wallet));
				break;
			}
			case "express": {
				offer.push(
					entity
						? { provider, available: false, reason: entityOnlyReason }
						: { provider, available: true, reason: null },
				);
				break;
			}
			case "invoice": {
				offer.push(
					entity ? invoiceOffer(ctx, kybVerified) : {
						provider,
						available: false,
						reason: "Invoicing is available to verified business accounts.",
					},
				);
				break;
			}
		}
	}

	return offer;
}

/**
 * The invoice route for an entity, judged in the charge's own currency: the on-account credit is made
 * in it, so the limit, what is left under it and the sentence quoting it are all in that currency.
 * A currency the platform sets no limit for (or a limit of nothing) is one paying on account is not
 * offered in — said before anything the buyer could act on, since no setting of theirs opens it.
 */
function invoiceOffer(ctx: ProviderContext, kybVerified: boolean): ProviderAvailability {
	const refused = (reason: string): ProviderAvailability => ({
		provider: "invoice",
		available: false,
		reason,
	});
	const charge = ctx.wallet;
	const standing = ctx.onAccount;
	if (!kybVerified) return refused("Complete business verification (KYB) to pay by invoice.");
	if (!charge) {
		return refused(
			"This basket mixes currencies, so it can't go on one invoice. Pay for each currency separately.",
		);
	}
	if (standing && standing.limitMinor <= 0) {
		return refused(
			`Paying on account isn't offered in ${charge.currency}. Pay from the wallet instead.`,
		);
	}
	if (!standing?.monthly) {
		return refused("Switch this business to monthly invoicing in Billing to pay by invoice.");
	}
	if (standing.overdue) {
		return refused("Pay the overdue invoice in Billing before buying on account again.");
	}
	if (standing.headroomMinor < charge.chargeMinor) {
		return refused(
			`This would pass the business's on-account limit — ${
				formatMoney(Math.max(standing.headroomMinor, 0), charge.currency)
			} left. Pay from the wallet instead.`,
		);
	}
	return { provider: "invoice", available: true, reason: null };
}

/**
 * The wallet route: offered only when the ONE wallet that pays covers the charge, compared in that
 * wallet's own currency. A refusal names that wallet and what it holds; it never quotes a balance
 * converted or totalled across currencies.
 */
function walletOffer(wallet: ProviderContext["wallet"]): ProviderAvailability {
	if (!wallet) {
		return {
			provider: "wallet",
			available: false,
			reason:
				"This basket mixes currencies, so no one wallet can pay it. Pay for each currency separately.",
		};
	}
	const shortfall = wallet.chargeMinor - wallet.availableMinor;
	if (shortfall <= 0) return { provider: "wallet", available: true, reason: null };
	return {
		provider: "wallet",
		available: false,
		reason: `This order is paid from the ${wallet.currency} wallet, which holds ${
			formatMoney(wallet.availableMinor, wallet.currency)
		} — ${formatMoney(shortfall, wallet.currency)} short. Top up to pay from the wallet.`,
	};
}
// #endregion

// #region The arithmetic path
/**
 * Whether a line counts toward a checkout: selected, not parked, and still purchasable. Exported so
 * the totals, the row's enabled state and the "N items" caption all ask the same question.
 */
export function isCheckoutEligible(item: BasketItem): boolean {
	return item.isSelectedForCheckout && !item.savedForLater && item.available;
}

/**
 * The **gross** subtotal of the eligible lines: `Σ unitPrice × quantity`, in integer minor units.
 *
 * Deliberately *not* `Σ lineTotal` — a line total is already net of its creator discount, so summing
 * it would present a discounted figure as the pre-discount subtotal and make the discount line
 * disappear from the buyer's arithmetic. The relationship holds either way:
 * `Σ lineTotal === basketSubtotal − creatorDiscountMinor`.
 */
export function basketSubtotal(items: readonly BasketItem[]): number {
	let total = 0;
	for (const item of items) {
		if (!isCheckoutEligible(item)) continue;
		total += item.unitPrice.minor * item.quantity;
	}
	return total;
}

/** Σ of the client's service fee over the eligible lines, each line's as its price was resolved with. */
export function basketClientFee(items: readonly BasketItem[]): number {
	let total = 0;
	for (const item of items) {
		if (isCheckoutEligible(item)) total += Math.max(item.clientFee.minor, 0);
	}
	return total;
}

/**
 * What the buyer pays for the eligible lines before a promo code and tax: their prices less creator
 * discounts, with the service fee. The one price a basket, a group or a list is shown at.
 */
export function basketTotal(items: readonly BasketItem[]): number {
	return applyDiscounts(items).netMinor + basketClientFee(items);
}

/** The discount split — creator discounts and a basket-wide promo, kept as separate lines. */
export interface DiscountBreakdown {
	/** Σ of the per-line creator discounts across the eligible lines. */
	creatorDiscountMinor: number;
	/** The basket-wide promo, clamped so it can never exceed what is left after creator discounts. */
	promoDiscountMinor: number;
	/** `subtotal − creatorDiscounts − promo`, floored at zero. */
	netMinor: number;
}

/**
 * Apply both discount layers to the gross subtotal.
 *
 * The promo is clamped to the remaining balance rather than allowed to go negative: a code worth more
 * than the basket reduces the basket to zero, it does not mint a credit. Both figures are reported so
 * the buyer sees two named savings instead of one unexplained delta.
 */
export function applyDiscounts(
	items: readonly BasketItem[],
	promoDiscountMinor = 0,
): DiscountBreakdown {
	const subtotal = basketSubtotal(items);
	let creator = 0;
	for (const item of items) {
		if (!isCheckoutEligible(item)) continue;
		creator += Math.max(item.discountAmount.minor, 0);
	}
	creator = Math.min(creator, subtotal);
	const promo = Math.min(Math.max(promoDiscountMinor, 0), subtotal - creator);
	return {
		creatorDiscountMinor: creator,
		promoDiscountMinor: promo,
		netMinor: subtotal - creator - promo,
	};
}

/** What {@link checkoutTotals} needs. Every amount is integer minor units. */
export interface CheckoutTotalsInput {
	items: readonly BasketItem[];
	/** The resolved promo saving, from {@link AppliedPromoSchema}; `0` when none applies. */
	promoDiscountMinor?: number;
	/**
	 * Tax determined by the tax engine for this buyer's jurisdiction. Passed in, never derived — this
	 * module has no jurisdiction, no nexus rules and no rate table, and inventing one would produce a
	 * number that looks authoritative and is wrong.
	 */
	taxMinor?: number;
	/**
	 * The buyer's **voluntary** contribution toward third-party gateway costs, in minor units; `0`
	 * when they have not opted in.
	 *
	 * Passed in, never derived — for the same reason {@link CheckoutTotalsInput.taxMinor} is. The
	 * gateway's actual cost on a given charge depends on the instrument, the issuing country and the
	 * scheme, none of which this module knows; a percentage invented here would be presented to the
	 * buyer as *the* processing cost and would be wrong. The server resolves it and the surface
	 * renders the resolved figure.
	 *
	 * It always **adds** to the buyer's total on a line of its own: the buyer chose to pay something
	 * they did not owe, so it can never be quietly absorbed into a line they were already paying.
	 */
	processingContributionMinor?: number;
}

/** The resolved totals in integer minor units — the service wraps these into `MoneyView`s. */
export interface CheckoutTotalsMinor {
	subtotalMinor: number;
	creatorDiscountMinor: number;
	promoDiscountMinor: number;
	/** `subtotal − creatorDiscounts − promo` — the goods price the buyer is actually paying for. */
	netMinor: number;
	/**
	 * Σ of the eligible lines' {@link BasketItem.clientFee}: the client's service fee, worked out stage by
	 * stage by whoever priced the line (each stage is capped on its own) and never on the sum.
	 */
	clientFeeMinor: number;
	taxMinor: number;
	/** The buyer's voluntary gateway contribution; `0` when they did not opt in. */
	processingContributionMinor: number;
	/** `net + clientFee + tax + contribution`: what the buyer pays. */
	totalMinor: number;
}

/**
 * The one place a checkout total is computed. Integer minor units end to end; no float ever enters the
 * chain, and nothing is rounded here: each line's service fee arrives already truncated.
 *
 * Order of operations: gross subtotal → creator discounts → promo → the client's service fee → tax →
 * voluntary contribution → total. The service fee is on the price of the work, so no discount lowers it
 * (a discount is a product's, and a product carries none). What the seller pays Projective is not here:
 * their commission depends on what this client released to them before, which is theirs to know.
 */
export function checkoutTotals(input: CheckoutTotalsInput): CheckoutTotalsMinor {
	const taxMinor = Math.max(input.taxMinor ?? 0, 0);
	const processingContributionMinor = Math.max(input.processingContributionMinor ?? 0, 0);

	const subtotalMinor = basketSubtotal(input.items);
	const discounts = applyDiscounts(input.items, input.promoDiscountMinor ?? 0);
	const clientFeeMinor = basketClientFee(input.items);

	return {
		subtotalMinor,
		creatorDiscountMinor: discounts.creatorDiscountMinor,
		promoDiscountMinor: discounts.promoDiscountMinor,
		netMinor: discounts.netMinor,
		clientFeeMinor,
		taxMinor,
		processingContributionMinor,
		totalMinor: discounts.netMinor + clientFeeMinor + taxMinor + processingContributionMinor,
	};
}
// #endregion

// #region Totals projection
/**
 * The totals block as the checkout renders it — every figure a server-computed {@link MoneyViewSchema}.
 * `total` already holds the client's service fee, which `clientFee` breaks out beside it (DMCC Act 2024
 * s.230: a fee the buyer must pay is inside every price they are shown).
 */
export const CheckoutTotalsSchema = z.object({
	subtotal: MoneyViewSchema,
	creatorDiscounts: MoneyViewSchema,
	promoDiscount: MoneyViewSchema,
	/** `subtotal − creatorDiscounts − promoDiscount`. */
	net: MoneyViewSchema,
	/** The client's service fee on the work in the order; zero when the order is products only. */
	clientFee: MoneyViewSchema,
	/** How the service fee is worked out ("3.5% of each stage's price, up to £50 a stage"); `null` at zero. */
	clientFeeNote: z.string().max(160).nullable(),
	taxes: MoneyViewSchema,
	/** How the tax was determined ("VAT 20% · United Kingdom"); `null` when no tax applies. */
	taxNote: z.string().max(160).nullable(),
	/**
	 * The buyer's voluntary gateway contribution, as charged. Zero-valued rather than `null` when
	 * they declined, so the totals block has one shape and the line simply does not render.
	 */
	processingContribution: MoneyViewSchema,
	total: MoneyViewSchema,
});
export type CheckoutTotals = z.infer<typeof CheckoutTotalsSchema>;
// #endregion

// #region Processing contribution
/**
 * The voluntary "help cover gateway costs" offer.
 *
 * Three things this shape refuses to do, each for the same reason — the buyer is being asked for
 * money they do not owe, so every fact around the ask has to be true:
 *
 *  - It carries a server-computed {@link amount}, never a rate the client multiplies. The real cost
 *    depends on the instrument and the issuing country, so a client-side percentage would be a
 *    plausible number that is not the cost.
 *  - It carries {@link optedIn} explicitly rather than inferring it from a non-zero amount, so the
 *    surface can render an unchecked box beside a real figure ("adds £0.42") before the buyer agrees.
 *  - It carries its own {@link note}, so the tooltip's wording lives with the offer rather than
 *    being retyped on each surface that shows it.
 */
export const ProcessingContributionOfferSchema = z.object({
	/** Whether to render the offer at all. Some providers (a wallet payment) incur no gateway cost. */
	offered: z.boolean(),
	optedIn: z.boolean(),
	/** What opting in adds, server-computed. Zero-valued when not offered. */
	amount: MoneyViewSchema,
	/** The explanation shown in the control's tooltip. */
	note: z.string().max(240),
});
export type ProcessingContributionOffer = z.infer<typeof ProcessingContributionOfferSchema>;
// #endregion

// #region Spending limit
/**
 * The acting member's latest unspent approval request for THIS basket (`finance.spend_approvals`,
 * filed by them, bound to `('baskets', basketId)`, not yet consumed) — what the checkout shows in place
 * of "Request approval" once one exists (Decision #243).
 *
 * A spent request is history and is never projected here: the next order on the same basket needs a
 * fresh approval (Decision #239). The database's `rejected` reads `declined` (PRODUCT_MANAGEMENT
 * §Spend approval), and a pending request past its `expires_at` reads `expired` before the database's
 * next filing closes it.
 */
export const CheckoutSpendRequestSchema = z.object({
	id: reference,
	state: z.enum(["pending", "approved", "declined", "expired"]),
	/** The amount filed, in the wallet's own currency — the figure the approver approved. */
	amount: MoneyViewSchema,
	/** Whether the request's amount covers this basket's charge now (an approval may be outgrown). */
	covers: z.boolean(),
	/** "Expires 24 Oct", composed server-side; `null` when the request has no expiry. */
	expiresLabel: z.string().max(60).nullable(),
	/** Who approved or declined it; `null` while pending, or when the decider cannot be named. */
	decidedBy: z.string().max(120).nullable(),
});
export type CheckoutSpendRequest = z.infer<typeof CheckoutSpendRequestSchema>;

/**
 * How the acting member's spending limit bears on THIS basket.
 *
 * A projection over `finance.spending_limits` (`cap_cents`, `period_interval`, `spent_cents`,
 * `resets_at`) — no new storage, and deliberately **no arithmetic**.
 *
 * **The verdict is carried, never computed here.** The rule lives in `evaluateSpend`
 * (`@projective/types/workspace`), and this schema cannot call it: `workspace` already imports
 * `finance/wallet.ts`, so importing it back would close a cycle in the type graph. The FAT SERVICE
 * calls the one rule (it may import both domains freely) and puts its answer in this field — which
 * keeps a single implementation of the ceiling logic without making `finance` stop being a leaf.
 * There are already three views of this rule in the codebase; a fourth would be drift.
 *
 * `needs_approval` is a first-class outcome, which is why this is a verdict rather than a boolean:
 * a purchase over the ceiling is not refused, it is routed — and a boolean could not say so.
 */
export const SpendLimitBlockSchema = z.object({
	/** Whether a limit applies at all. `false` for a personal wallet — no cap, so no control. */
	applies: z.boolean(),
	/** `evaluateSpend`'s verdict for this basket's total, computed server-side. */
	verdict: z.enum(["allowed", "needs_approval", "blocked"]),
	/** The verdict's own sentence, so the surface never invents a reason. `null` when allowed. */
	reason: z.string().max(200).nullable(),
	/**
	 * `cap_cents` as money, or `null` when the envelope has NO ceiling — a NULL `cap_cents` is "no cap"
	 * (finance.fn_check_spending_limit), never a cap of zero (#125(e)).
	 */
	cap: MoneyViewSchema.nullable(),
	/** `spent_cents` in the current window. */
	spent: MoneyViewSchema,
	/** What remains before the cap. Zero-valued, never negative; `null` when there is no cap. */
	remaining: MoneyViewSchema.nullable(),
	/** `period_interval` as a phrase ("this month"); `null` when the cap is a lifetime total. */
	periodLabel: z.string().max(60).nullable(),
	/**
	 * The business spend gate's sub-code for this basket (Decision #240) — `kyb_required`, `over_limit`
	 * or `needs_approval` — so the surface words the refusal from the one business refusal map and
	 * offers its way forward. `null` when the verdict is `allowed`, and always for a team or an
	 * enterprise, whose refusals are not the business gate's.
	 */
	gate: SpendGateReason.nullable().default(null),
	/**
	 * The member's latest unspent request for this basket, when one exists. It bears on the verdict
	 * only while the order still needs approval: a `pending` one is then what Pay waits on, and an
	 * `approved` one that covers the charge is why the verdict reads `allowed` with {@link approved}.
	 * An order that no longer needs approval is not held by a request left pending for it.
	 */
	request: CheckoutSpendRequestSchema.nullable().default(null),
	/**
	 * What a `needs_approval` request must be filed against — this basket — so the approval it earns
	 * is the one this checkout's charge can spend (`finance.fn_redeem_spend_approval`). `null`
	 * otherwise, or when there is no basket to bind to.
	 */
	requestRef: SpendApprovalRefSchema.nullable().default(null),
	/**
	 * Whether an approved, unspent request already covers this basket's total, which is why a
	 * `needs_approval` verdict reads `allowed` here: the charge will spend it.
	 */
	approved: z.boolean().default(false),
});
export type SpendLimitBlock = z.infer<typeof SpendLimitBlockSchema>;
// #endregion

// #region Checkout session projection
/** The account a checkout spends from, and whether the acting user may spend from it. */
export const CheckoutOwnerSchema = z.object({
	ownerType: PurchaseOwnerType,
	ownerId: reference,
	name: z.string().max(120),
	/** The entity `@handle` (canonical `/@handle` link); `null` for a personal account. */
	handle: z.string().max(40).nullable(),
	avatar: z.string().max(600).nullable(),
	/** Whether the acting user is an authorised member. Chrome only — RLS is the real gate. */
	actingIsMember: z.boolean(),
});
export type CheckoutOwner = z.infer<typeof CheckoutOwnerSchema>;

/**
 * The narrowing a deep-link requests (`?project_id=` / `?service_id=`), so a "pay for this project's
 * tickets" link checks out only those lines and leaves the rest of the basket intact.
 */
export const CheckoutPreselectSchema = z.object({
	projectId: reference.nullable(),
	serviceId: reference.nullable(),
	/** `?ticket_id=` (Decision #430): one ticket's stage lines, what Buy now on a ticket pays for. */
	ticketId: reference.nullable().optional(),
});
export type CheckoutPreselect = z.infer<typeof CheckoutPreselectSchema>;

/**
 * The paying wallet's standing against this checkout's charge — balance, whether it covers, and by
 * how much it falls short. The paying wallet is the account's wallet in the charge currency, the one
 * `finance.place_wallet_order` debits, and these figures are in THAT currency, like the session's
 * `buyerCharge`: never converted, never totalled across wallets. When the lines mix currencies no wallet
 * pays: the display currency's wallet is shown, with no shortfall and never covering.
 */
export const CheckoutWalletSchema = z.object({
	available: MoneyViewSchema,
	/** The uncovered remainder; a zero-valued `MoneyView` when the balance covers the charge. */
	shortfall: MoneyViewSchema,
	covers: z.boolean(),
});
export type CheckoutWallet = z.infer<typeof CheckoutWalletSchema>;

/** Why a checkout cannot proceed. Enumerated so every surface names the same obstacles. */
export const CheckoutBlockerCode = z.enum([
	"empty",
	"not_authorised",
	"unavailable_item",
	"missing_email",
	"missing_schedule",
	"missing_stage",
	"no_provider",
	"insufficient_funds",
	"verification_required",
	"price_changed",
	/**
	 * The conversion quote the charge was priced on expired or was used (Decision #435): the page
	 * re-reads the checkout for a fresh quote and the buyer confirms the new figure.
	 */
	"quote_expired",
	/**
	 * Delivery or billing details are incomplete.
	 *
	 * The mirror of {@link canSkipDetails}: a session that may not SKIP the Details step must also
	 * refuse Pay, or a deep link straight to `/checkout/payment` becomes a way around the form.
	 */
	"missing_details",
	/**
	 * The acting member's spending limit refuses or defers this purchase. Carries the verdict from
	 * {@link SpendLimitBlockSchema}, so `needs_approval` reaches the surface as a route forward
	 * rather than as a wall.
	 */
	"spend_limit",
	/**
	 * A promo code sits on a basket with a ticket, revision, seat or session line. Those lines are
	 * escrow — the provider's whole price — so no code discounts them (`finance.place_wallet_order`
	 * refuses one), and Pay is refused before any card is charged rather than after (audits/finance.md CO8).
	 */
	"promo_not_applicable",
	/** The promo code reached its redemption cap while the buyer was paying (PC409 `promo_exhausted`). */
	"promo_exhausted",
	/**
	 * This account has already used the promo code as many times as it allows, one by default (PC409
	 * `promo_already_used`, `promo_codes.max_redemptions_per_account`; FBP DB19). A refunded order still
	 * counts: a refund does not give a redemption back.
	 */
	"promo_already_used",
	/**
	 * Another live card payment already pays for these lines (PC409 `payment_in_progress`). The attempt
	 * keeps its key: a fresh one would start a second charge for lines one is already paying for.
	 */
	"payment_in_progress",
	/**
	 * The seller can't be paid yet: a session, consultation or seat booked from a seller who is not
	 * payout-ready, any shareholder of a team seller included (PK403 `payout_not_ready:` with HINT
	 * `seller`, `finance.fn_assert_seller_payout_ready`; Decision #337, ruling M4). The seller has to
	 * act, never the buyer, so it is not `verification_required`. The order rolls back and the line
	 * stays in the basket.
	 */
	"seller_unavailable",
]);
export type CheckoutBlockerCode = z.infer<typeof CheckoutBlockerCode>;

/**
 * The business refusal behind a checkout blocker — the code the business screens word from their one
 * refusal map (Decision #243), so a business buyer reads one sentence per refusal whether the
 * pre-flight or the database caught it:
 *
 *  - `purchase` — the member holds vault `spend` but not the business's purchasing right (#237).
 *  - `kyb_required` — the business is not KYB-verified; its pooled wallet pays for nothing (#240).
 *  - `over_limit` — over the member's own envelope; an approval for this basket carries it (#240).
 *  - `needs_approval` — at or above the vault's threshold; it needs an approval (#239, #240).
 *  - `business_not_active` — a draft or archived business buys nothing (#236).
 */
export const CheckoutBusinessGate = z.enum([
	"purchase",
	"kyb_required",
	"over_limit",
	"needs_approval",
	"business_not_active",
]);
export type CheckoutBusinessGate = z.infer<typeof CheckoutBusinessGate>;

/** One reason Pay is refused, pointing at the line responsible when there is one. */
export const CheckoutBlockerSchema = z.object({
	code: CheckoutBlockerCode,
	/** A display-ready sentence naming what is missing and what fixes it. */
	message: z.string().max(200),
	/** The offending basket line; `null` when the blocker is basket-wide. */
	itemId: reference.nullable(),
	/**
	 * A `spend_limit` blocker that a second sign-off would clear: the ref a request must be filed
	 * against (`POST /api/checkout/approval`) so the approval is spendable by this charge.
	 */
	approvalRef: SpendApprovalRefSchema.optional(),
	/** The business refusal behind this blocker, when it is one; absent for every other refusal. */
	gate: CheckoutBusinessGate.optional(),
});
export type CheckoutBlocker = z.infer<typeof CheckoutBlockerSchema>;

/**
 * What a business checkout needs to offer the way past its refusals, read as the acting member
 * (`finance.vault_permissions`, Decision #238's projection of the business capabilities). `null` on
 * the session for anyone not buying as a member of a business.
 */
export const CheckoutBusinessAccountSchema = z.object({
	/**
	 * Who can decide this member's spend request — the vault's other `approve_spend` /
	 * `manage_members` holders, owner first. Empty when nobody else can (Decision #239 flag (e)): the
	 * surface then asks the owner to add an approver instead of offering a request nobody can decide.
	 */
	approvers: z.array(z.string().max(120)).max(12),
	/** Whether the member may add money to the business wallet (vault `add_funds`, `contribute_funds`). */
	canAddFunds: z.boolean(),
	/** Whether the member may start the business's KYB (the billing right, `startKyb`). */
	canStartKyb: z.boolean(),
	/**
	 * Whether the member manages the vault's members (`manage_members`, the owner's): with no other
	 * approver they are the one who can add one, so they are told where rather than to ask the owner.
	 */
	canManageMembers: z.boolean().default(false),
	/** The business's KYB state. */
	kybStatus: KycStatus.nullable(),
});
export type CheckoutBusinessAccount = z.infer<typeof CheckoutBusinessAccountSchema>;

/**
 * The conversion quote a buyer charge is priced on (Decision #435): what the order's total in the
 * listings' currency costs in the buyer's, at the mid-market rate plus the disclosed margin. A read
 * prices it without locking anything (Decision #730): the figure is {@link indicative} until the
 * buyer's commit locks a quote at it, held for one payment until {@link expiresAt}. Every label is the
 * server's, so the client formats nothing.
 */
export const CheckoutFxQuoteSchema = z.object({
	/** The locked quote; `null` while the figure is a read's preview, which no quote row backs yet. */
	quoteId: reference.nullable(),
	/** The figure is a preview: the commit locks it, or refuses `price_changed` if the rate moved. */
	indicative: z.boolean(),
	/** The currency the buyer pays in. */
	fromCurrency: currency,
	/** The order's currency: what the sellers priced in, and what escrow is held and paid in. */
	toCurrency: currency,
	/** The mid-market cost of the order's total, in the buyer's currency, truncated. */
	principal: MoneyViewSchema,
	/** The disclosed conversion margin on {@link principal}, truncated (Decision #187). */
	margin: MoneyViewSchema,
	marginBp: z.number().int().min(0).max(2000),
	/** One {@link fromCurrency} in {@link toCurrency} at mid-market. */
	midRate: z.number().positive(),
	/** Pre-formatted rate statement (`1 GBP = 1.17 EUR`). */
	rateLabel: z.string().max(80),
	/** Pre-formatted margin statement (`2.5% conversion fee`). */
	marginLabel: z.string().max(80),
	/** When the rate was observed, and the stamp it prints as. */
	asOf: timestamp,
	asOfLabel: z.string().max(80),
	/** When the quote stops being usable for a new payment. */
	expiresAt: timestamp,
});
export type CheckoutFxQuote = z.infer<typeof CheckoutFxQuoteSchema>;

/**
 * What the buyer is charged (Decision #435), exactly, in the currency they pay in: with a
 * {@link CheckoutFxQuoteSchema quote} when that is their billing currency and the order is priced in
 * another, without one when they pay in the order's own currency.
 */
export const BuyerChargeSchema = MoneyViewSchema.extend({
	quote: CheckoutFxQuoteSchema.nullable(),
});
export type BuyerCharge = z.infer<typeof BuyerChargeSchema>;

/** The order in the listings' own currency: the sellers' figure, a reference beside the charge. */
export const OriginTotalsSchema = z.object({
	currency,
	total: MoneyViewSchema,
	/** The client's service fee inside {@link total} (Decision #764), so a charge made in this currency names it exactly. */
	clientFee: MoneyViewSchema,
});
export type OriginTotals = z.infer<typeof OriginTotalsSchema>;

/**
 * The currencies a checkout may be paid in (Decision #435 (B)): the buyer's billing currency through a
 * locked conversion, or the order's own, with no conversion (their bank converts the card charge).
 * `conversion` is `false` when the two are the same currency, or with {@link reason} when paying in the
 * billing currency is not possible now.
 */
export const CheckoutPayInSchema = z.object({
	/** The currency {@link CheckoutSessionContextSchema buyerCharge} is in. */
	selected: currency,
	/** The billing country's currency (`billingCurrencyOf`). */
	billing: currency,
	/** The listings' currency: the order's. */
	order: currency,
	conversion: z.boolean(),
	reason: z.string().max(200).nullable(),
});
export type CheckoutPayIn = z.infer<typeof CheckoutPayInSchema>;

/**
 * What this checkout will settle in, and — when the goods were priced elsewhere — the FX observation
 * it was priced against.
 *
 * **Every string here is composed server-side, and that is the whole point.** The rate is read off
 * the money that was actually converted (each price carries its own `MoneyOrigin.fxRate`), never
 * resolved a second time: a printed rate that differs from the one applied is the single FX failure
 * a reader has no way to detect. The client renders `rateLabel` and `asOfLabel` verbatim and composes
 * no arithmetic, exactly as the invoice's `InvoiceFx` does.
 *
 * **It is a QUOTE, not a record.** `InvoiceFx` documents the conversion a completed charge actually
 * used; this documents the observation the buyer is being quoted against before they commit. The two
 * describe different moments, so they are two shapes over one primitive ({@link FxSnapshotSchema})
 * rather than one shape doing double duty — reusing the invoice's would assert a settlement that has
 * not happened.
 *
 * **`fx` is `null` on a same-currency checkout**, and the surface then prints no rate and no
 * timestamp at all. A stamp with no conversion behind it is clutter that reads as a commitment.
 */
export const CheckoutSettlementSchema = FxSnapshotSchema.extend({
	/** The ISO code every figure in this projection is expressed in. */
	currency,
	/** The currency's own symbol ("£", "JP¥"), for the code-and-symbol disclosure. */
	symbol: z.string().max(8),
	/** Pre-formatted `GBP (£)`, so the client never concatenates a currency label. */
	label: z.string().max(40),
	/**
	 * Pre-formatted rate statement (`1 USD = 0.7874 GBP`); `null` when nothing was converted.
	 *
	 * Read off an actual converted price rather than re-resolved — see the block note above.
	 */
	rateLabel: z.string().max(80).nullable(),
	/** Pre-formatted snapshot stamp (`13 Aug 2026, 23:38 UTC`); `null` when nothing was converted. */
	asOfLabel: z.string().max(80).nullable(),
	/** The currency the goods were priced in; `null` when it is already {@link currency}. */
	originCurrency: currency.nullable(),
	/**
	 * EVERY origin currency's rate, in the order the prices first name it (FA C9): `label` at four
	 * significant figures in the viewer's locale (`1 NGN = 0.0005051 GBP`). {@link rateLabel} is the
	 * first of them. Empty when nothing was converted.
	 */
	rates: z.array(z.object({
		currency,
		rate: z.number().positive(),
		label: z.string().max(80),
	})).max(12),
	/**
	 * Whether any of those rates is older than the freshness window (24 market hours, Decision #577):
	 * the staleness mark (Decision #337, ruling M5 (f)). `fxAsOf` is the oldest of them.
	 */
	stale: z.boolean(),
	/** Who published the oldest of those rates; `null` when nothing was converted. */
	provider: z.string().max(60).nullable(),
});
export type CheckoutSettlement = z.infer<typeof CheckoutSettlementSchema>;

/**
 * The checkout page's entire server projection.
 *
 * Everything the surface renders is here and already resolved: which account is paying, which lines
 * are being paid for, what each provider costs the buyer in eligibility, what the wallet covers, and
 * the totals. The client selects and submits; it does not compute, group, or convert.
 */
export const CheckoutSessionContextSchema = z.object({
	basketId: reference,
	owner: CheckoutOwnerSchema,
	/** The display currency every figure in this projection is expressed in. */
	currency,
	/** What this checkout settles in, and the FX observation it was priced against. */
	settlement: CheckoutSettlementSchema,
	/** The lines being paid for — the basket narrowed by {@link preselect} and by selection. */
	items: z.array(BasketItemSchema).max(200),
	/** Server-computed grouping over {@link items}, so the summary renders categories without grouping. */
	groups: z.array(BasketGroupSchema).max(40),
	preselect: CheckoutPreselectSchema,
	/** The provider the buyer has chosen; `null` until they pick one. */
	provider: PaymentProvider.nullable(),
	/** Every provider with its eligibility and reason — refused ones are shown, never omitted. */
	providers: z.array(ProviderAvailabilitySchema).max(12),
	wallet: CheckoutWalletSchema,
	savedCards: z.array(SavedCardSchema).max(24),
	/** The card pre-selected for a card payment; `null` when none is on file. */
	defaultCardId: reference.nullable(),
	/**
	 * Whether cards can be saved and charged in this environment (the Stripe rails are connected). Drives
	 * the Add-card form: live when true, rendered-and-locked with the reason when not.
	 */
	cardsConnected: z.boolean().default(false),
	promo: AppliedPromoSchema.nullable(),
	totals: CheckoutTotalsSchema,
	/**
	 * What every route charges, exactly (Decision #435): in the buyer's billing currency through a
	 * locked conversion quote when they pay in it, else {@link originTotals}' total in the listings' own
	 * currency. The wallet route pays it from the wallet in its currency, a card or express payment is
	 * made for it, and `create` re-verifies it. `null` when the lines are priced in more than one
	 * currency and no single charge exists.
	 */
	buyerCharge: BuyerChargeSchema.nullable().default(null),
	/**
	 * What a card or an express wallet is charged for this order: {@link buyerCharge}, raised to the
	 * smallest card payment the platform takes (`min_card_payment_minor`, Decision #764). `null` with no
	 * single charge.
	 */
	cardCharge: MoneyViewSchema.nullable().default(null),
	/** The part of {@link cardCharge} above the order's total, which stays in the paying wallet; `null` when none. */
	cardRemainder: MoneyViewSchema.nullable().default(null),
	/**
	 * Whether this order is offered Pay by Bank before a card (`bank_first_minor`, Decision #764): a
	 * person's order of £250 or more in a currency the method settles in. A card payment that names no
	 * saved card then collects a bank payment, or a new card, on the processor's own form.
	 */
	bankFirst: z.boolean().default(false),
	/**
	 * The order total in the listings' OWN currency — the sellers' figure, computed by the same
	 * arithmetic as {@link totals} over the same lines read in that currency — shown beside the charge
	 * as "Listed at". `null` with no single currency.
	 */
	originTotals: OriginTotalsSchema.nullable().default(null),
	/** Which currencies this checkout may be paid in; `null` with no single order currency. */
	payIn: CheckoutPayInSchema.nullable().default(null),
	/** Whether any line needs a delivery address — drives the adaptive row layout. */
	requiresEmail: z.boolean(),
	/** Whether any line needs a booked slot. */
	requiresSchedule: z.boolean(),
	/** Whether any line needs a routed stage. */
	requiresStage: z.boolean(),
	/** Everything currently preventing payment; empty means Pay is live. */
	blockers: z.array(CheckoutBlockerSchema).max(20),

	/**
	 * The buyer's saved delivery + billing details for the ACTIVE billing identity.
	 *
	 * Carried on the session rather than fetched separately by the Details page so that every step
	 * asks the same question of the same record: the auto-skip, the "Change details" summary on the
	 * payment step, and the invoice's billed-to block all read this one value. Two reads would be two
	 * answers, and the one that decided the skip would not be the one that printed the invoice.
	 */
	buyer: BuyerDetailsSchema,
	/** Every identity the buyer may bill through — the Details page's context switcher. */
	billingContexts: z.array(BillingContextSchema).max(20),
	/** The monthly-invoicing offer for the active identity, with its refusal reason when closed. */
	invoicing: MonthlyInvoicingSchema,
	/** The voluntary gateway-contribution offer. */
	processingOffer: ProcessingContributionOfferSchema,
	/** How the acting member's spending limit bears on this basket. */
	spendLimit: SpendLimitBlockSchema,
	/**
	 * A business checkout's way past its refusals — who approves, whether the member may add money or
	 * start KYB. `null` unless the acting member is buying as a business they may spend for.
	 */
	businessAccount: CheckoutBusinessAccountSchema.nullable().default(null),
});
export type CheckoutSessionContext = z.infer<typeof CheckoutSessionContextSchema>;

/**
 * Whether this session may skip `/checkout/details`.
 *
 * Delegates to {@link buyerDetailsComplete} rather than re-testing the fields, so the redirect and
 * the form are one rule. Exported here because the ROUTE asks the question of a *session*, and
 * making it reach into the buyer record to ask it is how a second, subtly different test appears.
 */
export function canSkipDetails(session: CheckoutSessionContext): boolean {
	return buyerDetailsComplete(session.buyer);
}

/**
 * Which collection steps a set of lines demands, derived from {@link itemKindMeta}. Pure, so the
 * server projection and a client preview agree on whether the address field or the slot picker should
 * be on screen at all.
 */
export function checkoutRequirements(
	items: readonly BasketItem[],
): { requiresEmail: boolean; requiresSchedule: boolean; requiresStage: boolean } {
	let requiresEmail = false;
	let requiresSchedule = false;
	let requiresStage = false;
	for (const item of items) {
		if (!isCheckoutEligible(item)) continue;
		const meta = itemKindMeta(item.itemType);
		requiresEmail ||= meta.needsEmail;
		requiresSchedule ||= meta.needsSchedule;
		requiresStage ||= meta.needsStage;
	}
	return { requiresEmail, requiresSchedule, requiresStage };
}
// #endregion

// #region Checkout write payloads
/**
 * Start a checkout.
 *
 * `idempotencyKey` is mandatory and client-minted, held for the life of one payment attempt: a retried
 * submit, a double-click, or a reconnect after a dropped response must not charge twice. It is the
 * client's half of the `finance` idempotency ledger.
 */
export const CreateCheckoutSchema = z.object({
	basketId: reference,
	ownerType: PurchaseOwnerType,
	ownerId: reference,
	/** The lines being paid for — explicit, so a basket changed in another tab cannot widen the charge. */
	itemIds: z.array(reference).min(1).max(200),
	provider: PaymentProvider,
	/** The saved card to charge; required for `card`, `null` for every other provider. */
	cardId: reference.nullable(),
	promoCode: z.string().max(40).nullable(),
	/** The display currency the buyer read the checkout in — the session's `currency`. */
	currency,
	/**
	 * The charge the buyer was shown — the session's `buyerCharge` — as a witness statement, not a
	 * computation. The server recomputes the order's total and, when this is in another currency than the
	 * order's, locks the conversion quote now, at this figure (Decision #730); it refuses any difference
	 * in amount or currency (`price_changed`), so a price or a rate that moved between render and submit
	 * is caught rather than silently charged. The display total is never part
	 * of this check: a rate that moved changes what the buyer reads, not what they are charged
	 * (audits/finance.md C8).
	 *
	 * Optional only so that a page loaded before this field existed is answered with a refusal the
	 * buyer can act on ("reload the page"); the server never charges a payload without it. `null`
	 * when the session had no single charge (lines in more than one currency), which is refused too.
	 */
	expectedCharge: z.object({ minor: minorUnitsNonNeg, currency }).nullable().optional(),
	/**
	 * The buyer's voluntary gateway contribution, echoed from the offer they accepted. No route
	 * accepts one yet: the server refuses any amount above zero rather than charge a figure that is
	 * not part of the {@link expectedCharge} it verifies.
	 */
	processingContributionMinor: minorUnitsNonNeg.default(0),
	/** Which billing identity to invoice — `personal`, or the entity key (`business:{id}`). */
	billingContextId: reference.optional(),
	idempotencyKey: z.string().min(8).max(120),
	/**
	 * The buyer ticked, before Pay, that a file counts as downloaded once it has been delivered in full
	 * (ruling A8, Decision #488). The page requires it whenever a line delivers files; the server records
	 * it on those lines and refuses nothing without it.
	 */
	deliveryTermsAccepted: z.boolean().optional(),
});
export type CreateCheckout = z.infer<typeof CreateCheckoutSchema>;

/**
 * Ask for approval of a business checkout (`POST /api/checkout/approval`, Decision #243): the request
 * is bound to this basket (`ref_table 'baskets'`) and its amount is computed server-side from the
 * named lines — a client-supplied amount could ask for more than the order. The reason is what the
 * approver reads (1–400 characters, `finance.request_spend_approval`'s own bound).
 */
export const CheckoutApprovalRequestSchema = z.object({
	basketId: reference,
	/** The lines the order would pay for — the same lines `create` will be sent. */
	itemIds: z.array(reference).min(1).max(200),
	reason: z.string().trim().min(1).max(400),
	/**
	 * The deep link the checkout is narrowed to (`?project_id=` / `?service_id=`), so the session the
	 * request answers with is read in the page's own scope rather than over the whole basket.
	 */
	preselect: CheckoutPreselectSchema.optional(),
});
export type CheckoutApprovalRequest = z.infer<typeof CheckoutApprovalRequestSchema>;

/** The outcome of a checkout attempt. */
export const CheckoutResultStatus = z.enum([
	"succeeded",
	"requires_action",
	"pending",
	"failed",
]);
export type CheckoutResultStatus = z.infer<typeof CheckoutResultStatus>;

/**
 * What a completed (or stalled) checkout returns. `requires_action` carries `nextActionUrl` for the
 * provider's own step (3-D Secure, a PayPal approval) rather than attempting it in-app.
 */
export const CheckoutResultSchema = z.object({
	status: CheckoutResultStatus,
	/** The order this checkout produced; `null` when it did not complete. */
	orderId: reference.nullable(),
	/** Amount actually charged. */
	charged: MoneyViewSchema,
	/** Where to send the buyer to finish a provider-side step; `null` otherwise. */
	nextActionUrl: z.string().max(600).nullable(),
	/** A display-ready outcome sentence. */
	message: z.string().max(200),
	/** What went wrong, when it did. */
	blockers: z.array(CheckoutBlockerSchema).max(20),
	/** The net movement against the wallet, when the wallet was the source; else `null`. */
	walletDelta: MoneyViewSchema.nullable(),
	at: timestamp,
	/**
	 * The card PaymentIntent to confirm with the Payment Element, on a `requires_action` card checkout.
	 * The charge tops up the paying wallet; the order is placed from it once the webhook has credited it.
	 */
	payment: CardPaymentHandoffSchema.optional(),
});
export type CheckoutResult = z.infer<typeof CheckoutResultSchema>;
// #endregion

// #region Dev simulation
/**
 * The Dev Context Switcher's `checkoutPayment` axis (audits/finance.md CO29): what a checkout's payment
 * answers when the buyer presses Pay, substituted by `CheckoutBackendService.create` after every real
 * check has passed and before any money moves — so each outcome the surface must render is reachable
 * without Stripe or the database refusing on cue. Development only: the route reads it from
 * {@link CHECKOUT_PAYMENT_SIM_COOKIE} under `DENO_ENV=development`, never otherwise.
 *
 *  - `ok` — no substitution: the processor and the database answer as they really do.
 *  - `declined` · `authenticate` · `timeout` · `unapplied` — the processor's answers, for a card or
 *    express payment: the card refused; the bank asking for 3-D Secure (on a payment that does not
 *    exist, so the page reaches the bank step and Stripe.js refuses it, charging nothing); the
 *    processor unreachable; the card charged but the order not placed (`settled_unapplied`, the money
 *    left in the wallet).
 *  - `price_changed` · `promo_exhausted` · `promo_already_used` — the database's PC409 refusals, on
 *    any route.
 */
export const CheckoutPaymentSim = z.enum([
	"ok",
	"declined",
	"authenticate",
	"timeout",
	"unapplied",
	"price_changed",
	"promo_exhausted",
	"promo_already_used",
]);
export type CheckoutPaymentSim = z.infer<typeof CheckoutPaymentSim>;

/** The cookie that carries {@link CheckoutPaymentSim}; absent means `ok`. */
export const CHECKOUT_PAYMENT_SIM_COOKIE = "pj.dev.checkout-payment";

/** Read the simulation from a cookie value; anything unrecognised, and `ok`, mean "no simulation". */
export function parseCheckoutPaymentSim(
	raw: string | null | undefined,
): Exclude<CheckoutPaymentSim, "ok"> | null {
	const parsed = CheckoutPaymentSim.safeParse(raw?.trim());
	return parsed.success && parsed.data !== "ok" ? parsed.data : null;
}
// #endregion

// #region Read query
/** A resolved checkout/basket read: which basket, in which currency, narrowed to which deep-link. */
export interface CheckoutQuery {
	/** The basket to read; `null` resolves the owner's default. */
	basketId?: string | null;
	/** `personal` or `{entity}:{id}` — whose money the basket spends; `null` resolves the active context. */
	owner?: string | null;
	/** The viewer's display currency; defaults to the basket's own. */
	display?: string | null;
	/** `?project_id=` narrowing. */
	projectId?: string | null;
	/** `?service_id=` narrowing. */
	serviceId?: string | null;
	/** `?ticket_id=` narrowing (Decision #430) — one ticket's lines, by its row id or `tkt-…` slug. */
	ticketId?: string | null;
	/**
	 * `?pay_in=` — the currency to pay in (Decision #435): the billing currency, or the order's own to
	 * decline the conversion; absent means the billing currency whenever a conversion is available.
	 */
	payIn?: string | null;
}

/**
 * `GET /api/checkout/order?order=` — the order the confirmation hub shows, when one is named; absent
 * resolves the account's most recent. Validated at the edge, so a malformed id is a 422 rather than a
 * database round trip (FINANCE_COMPLETENESS_AUDIT N34).
 */
export const CheckoutOrderQuerySchema = z.object({ order: uuid.optional() });
export type CheckoutOrderQuery = z.infer<typeof CheckoutOrderQuerySchema>;

/** `GET /api/checkout/calendar?order=&line=` — one booked line of one order, both row ids (N34). */
export const CheckoutCalendarQuerySchema = z.object({ order: uuid, line: uuid });
export type CheckoutCalendarQuery = z.infer<typeof CheckoutCalendarQuerySchema>;
// #endregion
