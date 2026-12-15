import { isPaymentsLive } from "../../core/stripe.ts";
import { PaymentBackendService, PROCESSOR_ANSWERS } from "./PaymentBackendService.ts";
import type {
	BasketItem,
	BillingContext,
	BuyerCharge,
	BuyerDetails,
	CardPaymentHandoff,
	CheckoutApprovalRequest,
	CheckoutBlocker,
	CheckoutPayIn,
	CheckoutPaymentSim,
	CheckoutResult,
	CheckoutSessionContext,
	CheckoutTotals,
	CheckoutWallet,
	CreateCheckout,
	MoneyView,
	MonthlyInvoicing,
	OriginTotals,
	ProviderAvailability,
	ProviderContext,
	PurchaseOwnerType,
	SaveBuyerDetails,
	SavedCard,
	SpendLimitBlock,
} from "@projective/types/finance";
import {
	availableProviders,
	buyerDetailsComplete,
	cardChargeFor,
	checkoutRequirements,
	checkoutTotals,
	clientFeeNoteFor,
	DEFAULT_LOCALE,
	formatMoney,
	isBankFirst,
	isCheckoutEligible,
	itemKindMeta,
	missingBuyerFields,
} from "@projective/types/finance";
import { BUSINESS_NOT_ACTIVE_REASON } from "@projective/types/workspace";
import { businessAuthorityRefusal } from "../../core/business-authority.ts";
import { getUserClient } from "../../core/supabase.ts";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { moneyWritesLive, moneyWritesOff, MoneyWritesOffError } from "./money-gate.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";
import type { BasketQuery } from "./basket-query.ts";
import {
	authorityBlocker,
	businessNotActiveBlocker,
	pc409Blocker,
	refusalBlocker,
} from "./checkout-refusal.ts";
import type { MoneyProjector } from "./commerce-money.ts";
import { listOwners, type ResolvedOwner, walletBalances } from "./commerce-owner.ts";
import {
	type BasketView,
	PROMO_NOT_APPLICABLE,
	promoExcludedLine,
	promoMinorFor,
	readBasket,
	type ResolvedPromo,
} from "./live-basket.ts";
import {
	type CheckoutTax,
	checkoutTaxFor,
	type CheckoutTaxInput,
	liveTaxDeps,
	NO_TAX,
	syncTaxRecords,
} from "./checkout-tax.ts";
import { defaultCardOf, listCards } from "./live-cards.ts";
import {
	billingContextsFor,
	buyerDetailsFor,
	departmentsOf,
	processingOfferFor,
	saveBuyerDetails,
	spendLimitFor,
	spendPositionFor,
} from "./live-buyer.ts";
import { fileSpendRequest } from "./wallet-actions.ts";
import { checkoutFxQuoteOf, lockQuote, previewQuote } from "./fx-quotes.ts";
import { acceptDeliveryTerms } from "../catalogue/delivery-terms.ts";

/**
 * CheckoutBackendService — the FAT half of the payment surface: the whole server projection the
 * checkout page renders ({@link session}), the Details step's record ({@link details},
 * {@link saveDetails}), and the charge itself ({@link create}), each returning a transport-agnostic
 * {@link ServiceResult}.
 *
 * Everything reads LIVE as the signed-in caller: the basket (`live-basket`), the paying account and
 * its wallet (`commerce-owner`), its saved cards (`live-cards`), the buyer's saved details and the
 * member's spending limit (`live-buyer`).
 *
 * **Every total on this platform is computed by the SSOT's one arithmetic path.** `checkoutTotals`
 * (which itself runs `basketSubtotal` → `applyDiscounts` → `basketClientFee`) returns integer minor
 * units; this service's only job with them is to wrap them into `MoneyView`s. There is deliberately no
 * second subtotal, no second fee calculation and no second eligibility rule anywhere in this module. The
 * client's service fee is inside every total from the basket on; the seller's commission is never shown
 * to a buyer.
 *
 * **The provider offer is a pure function of the context, and a refused provider is never hidden.**
 * `availableProviders` returns all six in enum order, each with `available` and a human-readable
 * `reason`, applied here against the resolved owner.
 */

// #region Payment processor
/**
 * Whether the card processor (the Stripe fiat rails, Decision #125/#126) is connected to this
 * deployment: `FINANCE_BACKEND_LIVE` AND a well-formed Stripe key. When it is, `card` and `express`
 * settle here — each as a top-up of the paying wallet followed by a wallet order
 * (`createCheckoutCardPayment`). `express` is Stripe's Express Checkout Element (Apple Pay, Google Pay,
 * PayPal — whichever the device and the account can show, Decision #153); when the processor is not
 * connected both routes are refused with the reason, never offered as controls that cannot take the
 * money (root CLAUDE.md §3 gate 11).
 */
function processorConnected(): boolean {
	return isPaymentsLive();
}

/** The project kinds a line may buy ONE board ticket as (Decision #166). */
const TICKET_KINDS: ReadonlySet<BasketItem["itemType"]> = new Set([
	"project_ticket",
	"one_off_project",
	"one_off_task",
]);

/** The 1-1 kinds a booked time settles into a seat with per-sitting escrow (Decision #211). */
const SESSION_KINDS: ReadonlySet<BasketItem["itemType"]> = new Set([
	"service_session",
	"set_session",
]);

/** The scoped kinds a payment turns into a funded engagement (Decision #457). */
const SCOPED_KINDS: ReadonlySet<BasketItem["itemType"]> = new Set([
	"one_off_service",
	"single_service_task",
]);

/**
 * Whose basket may buy a One-Off or Task: a person's own (Decision #457) or a business's, which
 * becomes the engagement's paying client (Decision #751) — the twin of
 * `finance.place_wallet_order`'s PU422. A team or an enterprise does not buy one.
 */
export function scopedBuyerAllowed(ownerType: PurchaseOwnerType): boolean {
	return ownerType === "user" || ownerType === "freelancer" || ownerType === "business";
}

/** What a team or enterprise basket's One-Off or Task line says before Pay. */
export function scopedBuyerRefusal(title: string): string {
	return `${title} can only be bought from a personal or business account. Switch accounts to buy it, or save it for later.`;
}

/** Whether a One-Off or Task line carries the brief its engagement is created from. */
function hasBrief(item: BasketItem): boolean {
	return typeof item.metadata.requirements === "string" && item.metadata.requirements.trim() !== "";
}

/**
 * Whether the wallet — and so a card or express top-up of it — can settle this line in one transaction
 * (`finance.place_wallet_order`): a digital product, or ONE board ticket, which settles by holding that
 * ticket's escrow from the wallet rather than by a sale (Decision #166), or a paid revision round, held
 * the same way on its ticket (Decision #167), or a cohort seat carrying its reservation (`holdId`,
 * Decision #171), held as the seat's escrow, or a 1-1 session or set-session block carrying its picked
 * time, held as one escrow per sitting (Decision #211), or a One-Off or Task carrying its brief, which
 * settles by creating the funded engagement (Decision #457), or a paid consultation carrying its slot,
 * held as one escrow on the host's Consultations engagement before its request is written (SCH-WP6). A
 * whole project still escrows against something a basket line does not carry.
 */
function walletSettles(item: BasketItem): boolean {
	return item.itemType === "digital_product" || item.itemType === "paid_revision" ||
		(!!item.ticketId && TICKET_KINDS.has(item.itemType)) ||
		(item.itemType === "course_group_session" && typeof item.metadata.holdId === "string") ||
		(SESSION_KINDS.has(item.itemType) && !!item.scheduledAt) ||
		(item.itemType === "discovery_call" && !!item.scheduledAt) ||
		(SCOPED_KINDS.has(item.itemType) && hasBrief(item));
}
// #endregion

// #region Session
/** Where a checkout's facts come from, resolved once and shared by every entry point. */
interface Resolved {
	view: BasketView;
	owner: ResolvedOwner;
	money: MoneyProjector;
	items: BasketItem[];
	cards: SavedCard[];
	/** Per currency, the Available of the one wallet that pays a charge in it (`walletBalances`). */
	wallets: Map<string, number>;
	basketId: string;
}

/**
 * Narrow a basket's lines to what a checkout is paying for: active lines, then the deep link. A ticket
 * narrowing (Decision #430) keeps that ticket's stage lines, named by the line's `ticketId`.
 */
function narrow(
	items: readonly BasketItem[],
	projectId: string | null,
	serviceId: string | null,
	ticketId: string | null = null,
): BasketItem[] {
	return items.filter((item) => {
		if (item.savedForLater) return false;
		if (projectId && item.metadata.projectId !== projectId) return false;
		if (serviceId && item.metadata.serviceId !== serviceId) return false;
		if (ticketId && item.ticketId !== ticketId) return false;
		return true;
	});
}

/** The tax a summary shows: its amount in that summary's currency, and the note (Decision #490). */
interface TaxView {
	minor: number;
	note: string | null;
}

const UNTAXED: TaxView = { minor: 0, note: null };

/** Wrap the SSOT's integer totals into the display-currency {@link CheckoutTotals} projection. */
function toTotals(
	items: readonly BasketItem[],
	promoMinor: number,
	money: MoneyProjector,
	processingContributionMinor = 0,
	tax: TaxView = UNTAXED,
): CheckoutTotals {
	const t = checkoutTotals({
		items,
		promoDiscountMinor: promoMinor,
		processingContributionMinor,
		taxMinor: tax.minor,
	});
	return {
		subtotal: money.derived(t.subtotalMinor),
		creatorDiscounts: money.derived(t.creatorDiscountMinor),
		promoDiscount: money.derived(t.promoDiscountMinor),
		net: money.derived(t.netMinor),
		clientFee: money.derived(t.clientFeeMinor),
		// The rule is stated in the currency the stages are priced in, where its cap applies.
		clientFeeNote: clientFeeNoteFor(
			t.clientFeeMinor,
			chargeCurrencyOf(items.filter(isCheckoutEligible)) ?? money.display,
		),
		// What Stripe Tax calculated for this buyer (Decision #490); nothing while the switch is off.
		taxes: money.derived(t.taxMinor),
		taxNote: tax.note,
		processingContribution: money.derived(t.processingContributionMinor),
		total: money.derived(t.totalMinor),
	};
}

/** The facts resolved AFTER the total exists that bear on whether Pay may proceed. */
interface CheckoutGate {
	/** The buyer's saved delivery + billing record for the paying account. */
	buyer?: BuyerDetails;
	/** How the acting member's spending limit bears on this basket's total. */
	spendLimit?: SpendLimitBlock;
	/** The promo code attached to the basket, as typed — before it is resolved against the lines. */
	promoCode?: string | null;
}

/** Why no one payment can cover lines priced in more than one currency. */
const MIXED_CURRENCIES =
	"This basket mixes currencies, so no one payment can cover it. Pay for each currency separately.";

/**
 * Everything currently preventing payment, in the order a buyer can act on it. Line-level obstacles
 * name the line responsible; account-level ones carry `itemId: null`.
 */
function blockersFor(
	resolved: Pick<Resolved, "owner" | "items">,
	providers: readonly ProviderAvailability[],
	gate: CheckoutGate = {},
): CheckoutBlocker[] {
	const { owner, items } = resolved;
	const blockers: CheckoutBlocker[] = [];

	if (owner.isEntity && !owner.actingIsMember) {
		blockers.push({
			code: "not_authorised",
			message:
				"Only a member who can spend from this account can pay from it. Switch to your personal account to buy this yourself.",
			itemId: null,
		});
	}

	const eligible = items.filter(isCheckoutEligible);
	if (eligible.length === 0) {
		blockers.push({
			code: "empty",
			message: "Nothing is selected for checkout yet. Pick at least one item to continue.",
			itemId: null,
		});
	}

	for (const item of items) {
		if (!item.isSelectedForCheckout || item.savedForLater) continue;
		if (!item.available) {
			blockers.push({
				code: "unavailable_item",
				message: item.unavailableReason ??
					`${item.title} isn't available any more. Remove it or save it for later.`,
				itemId: item.id,
			});
		}
	}

	for (const item of eligible) {
		const meta = itemKindMeta(item.itemType);
		// Said before Pay rather than refused at it: the wallet (topped up by card when it must be) pays
		// for digital products and single board tickets — every other kind escrows against something a
		// basket line does not carry. A 1-1 session missing its time is told so by `missing_schedule` below.
		if (!walletSettles(item) && !SESSION_KINDS.has(item.itemType)) {
			blockers.push({
				code: "no_provider",
				message: item.itemType === "course_group_session"
					? `Reserve a seat for ${item.title} from its listing before paying.`
					: SCOPED_KINDS.has(item.itemType)
					? `Reopen ${item.title} from its listing and describe what you need before paying.`
					: `${item.title} can't be paid for here yet — only digital products, project tickets, reserved seats, booked sessions and consultations, One-Offs and Tasks can. Save it for later to pay for the rest.`,
				itemId: item.id,
			});
		}
		// Bought by a person for themselves (Decision #457) or by a business, which becomes the
		// engagement's client (Decision #751); a team or an enterprise does not buy one.
		if (SCOPED_KINDS.has(item.itemType) && !scopedBuyerAllowed(owner.ownerType)) {
			blockers.push({
				code: "no_provider",
				message: scopedBuyerRefusal(item.title),
				itemId: item.id,
			});
		}
		if (meta.needsEmail && !item.destinationEmail) {
			blockers.push({
				code: "missing_email",
				message: `Add the address ${item.title} should be delivered to.`,
				itemId: item.id,
			});
		}
		if (meta.needsSchedule && !item.scheduledAt) {
			blockers.push({
				code: "missing_schedule",
				message: `Pick a time for ${item.title} before paying.`,
				itemId: item.id,
			});
		}
		if (meta.needsStage && !item.stageId) {
			blockers.push({
				code: "missing_stage",
				message: `Choose which stage ${item.title} runs through.`,
				itemId: item.id,
			});
		}
	}

	// Every route charges one currency, so lines in two are refused here — before a route is tried or
	// any processor is called — rather than when the buyer presses Pay.
	const mixed = eligible.length > 0 && chargeCurrencyOf(eligible) === null;
	if (mixed) blockers.push({ code: "no_provider", message: MIXED_CURRENCIES, itemId: null });

	// A code beside a ticket, revision, seat or session line discounts nothing (`promoExcludedLine`), and
	// the database refuses the order it is sent with — after a card top-up has already been charged.
	// Refused here instead, until the code is removed (audits/finance.md CO8).
	if (gate.promoCode?.trim() && promoExcludedLine(eligible)) {
		blockers.push({ code: "promo_not_applicable", message: PROMO_NOT_APPLICABLE, itemId: null });
	}

	// The mirror of `canSkipDetails`: a session that may not SKIP the Details step must also refuse
	// Pay, or a deep link straight to `/checkout/payment` becomes a way around the form.
	if (eligible.length > 0 && gate.buyer && !buyerDetailsComplete(gate.buyer)) {
		const missing = missingBuyerFields(gate.buyer);
		blockers.push({
			code: "missing_details",
			message: missing.length > 0
				? `Add your delivery and billing details to continue — ${missing[0].label} is still missing.`
				: "Confirm your delivery and billing details to continue.",
			itemId: null,
		});
	}

	// A business's KYB refusal is ONE refusal: the verification blocker below says it, so the spend gate's
	// `kyb_required` verdict adds no second wording of it (Decision #243).
	const limit = gate.spendLimit;
	const kybSaysIt = limit?.gate === "kyb_required" && owner.kybStatus !== null;
	if (limit?.applies && limit.verdict !== "allowed" && !kybSaysIt) {
		blockers.push({
			code: "spend_limit",
			message: limit.reason ??
				(limit.verdict === "needs_approval"
					? "This purchase needs approval before it can be paid for."
					: "This purchase is over your spending limit for this account."),
			itemId: null,
			...(limit.requestRef ? { approvalRef: limit.requestRef } : {}),
			...(limit.gate ? { gate: limit.gate } : {}),
		});
	}

	// KYB gates OPERATING a pooled business wallet (finance-model.md §KYC/KYB Gating). A team is not
	// subject to it, and its `kybStatus` is `null` for exactly that reason.
	if (owner.isEntity && owner.kybStatus !== null && owner.kybStatus !== "verified") {
		blockers.push({
			code: "verification_required",
			message: owner.kybStatus === "pending"
				? "Business verification (KYB) is still in review — you can pay once it clears."
				: "Complete business verification (KYB) to pay from this account.",
			itemId: null,
			...(owner.ownerType === "business" ? { gate: "kyb_required" as const } : {}),
		});
	}

	if (
		eligible.length > 0 && !mixed && owner.actingIsMember && !providers.some((p) => p.available)
	) {
		blockers.push({
			code: "no_provider",
			message: "No payment method is available for this account right now.",
			itemId: null,
		});
	}

	return blockers.slice(0, 20);
}

/**
 * What this environment can actually settle, applied over the SSOT's account-level offer.
 *
 * A processor-backed route (a card, the express wallets) is refused with the processor reason when the
 * processor is not connected, whatever the account rules said — including when they would have said
 * "add a card", which would send the buyer to a control that refuses them next. Invoicing needs no
 * processor — it is an on-account credit and a wallet order (`finance.place_on_account_order`), billed
 * on the business's monthly invoice — so its account-level answer stands as given.
 *
 * **The display currency no longer gates a card** (Decision #153, resolving #126(g)). A processor
 * charge is made in the session's `buyerCharge` currency — the buyer's billing currency through a
 * quote, or the listings' own (Decision #435) — and the buyer is SHOWN that exact figure, so there is
 * nothing left to switch.
 */
function settleableHere(offer: ProviderAvailability[]): ProviderAvailability[] {
	const connected = io.processorConnected();
	return offer.map((entry) => {
		if (PROCESSOR_ROUTES.has(entry.provider) && !connected) {
			return { ...entry, available: false, reason: PROCESSOR_REASON };
		}
		return entry;
	});
}

const PROCESSOR_ROUTES: ReadonlySet<ProviderAvailability["provider"]> = new Set(["card", "express"]);
const PROCESSOR_REASON =
	"Needs a payment processor, which isn't connected in this environment — pay from your Projective wallet.";

/** The one currency a card would be charged in — every line's own — or null when the lines mix currencies. */
function chargeCurrencyOf(items: readonly BasketItem[]): string | null {
	let currency: string | null = null;
	for (const item of items) {
		const own = (item.unitPrice.origin?.currency ?? item.unitPrice.currency).toUpperCase();
		if (currency !== null && currency !== own) return null;
		currency = own;
	}
	return currency;
}

/**
 * The provider offer for a charge: the wallet route against the wallet that pays it, the invoice route
 * against the on-account standing read in the charge's own currency.
 */
function offerFor(
	resolved: Resolved,
	wallet: ProviderContext["wallet"],
	onAccount: ProviderContext["onAccount"],
): ProviderAvailability[] {
	return settleableHere(availableProviders({
		ownerType: resolved.owner.ownerType,
		actingIsMember: resolved.owner.actingIsMember,
		wallet,
		savedCards: resolved.cards,
		kybStatus: resolved.owner.kybStatus,
		verificationTier: resolved.owner.verificationTier,
		onAccount,
	}));
}

/**
 * The wallet a wallet payment debits, against the charge: the account's wallet in the charge's own
 * currency (`finance.place_wallet_order` pays from no other), its Available and the charge both in
 * that currency's minor units. `null` when the lines mix currencies and no single charge exists.
 */
export function payingWalletOf(
	wallets: ReadonlyMap<string, number>,
	charge: MoneyView | null,
): ProviderContext["wallet"] {
	if (!charge) return null;
	return {
		availableMinor: wallets.get(charge.currency) ?? 0,
		chargeMinor: charge.minor,
		currency: charge.currency,
	};
}

/**
 * The session's wallet standing, in the paying wallet's own currency: its balance, the shortfall
 * against the charge and whether it covers. With no single charge nothing covers, and the balance
 * shown is the display currency's wallet.
 */
export function walletStandingOf(
	paying: ProviderContext["wallet"],
	wallets: ReadonlyMap<string, number>,
	money: MoneyProjector,
): CheckoutWallet {
	if (!paying) {
		return {
			available: money.derived(wallets.get(money.display) ?? 0),
			shortfall: money.derived(0),
			covers: false,
		};
	}
	const shortfall = Math.max(paying.chargeMinor - paying.availableMinor, 0);
	return {
		available: moneyIn(paying.availableMinor, paying.currency),
		shortfall: moneyIn(shortfall, paying.currency),
		covers: shortfall === 0,
	};
}

/**
 * What a card is charged for this order and what of it stays in the paying wallet (Decision #764): the
 * charge itself, or the smallest card payment the platform takes when the order is for less.
 */
export function cardFiguresOf(
	charge: MoneyView | null,
): Pick<CheckoutSessionContext, "cardCharge" | "cardRemainder"> {
	if (!charge) return { cardCharge: null, cardRemainder: null };
	const card = cardChargeFor(charge.minor, charge.currency);
	return {
		cardCharge: moneyIn(card, charge.currency),
		cardRemainder: card > charge.minor ? moneyIn(card - charge.minor, charge.currency) : null,
	};
}

/** A figure stated in its own currency, never converted into the display one. */
function moneyIn(minor: number, currency: string): MoneyView {
	return { minor, currency, display: formatMoney(minor, currency, DEFAULT_LOCALE), origin: null };
}

/**
 * These lines read in the listings' OWN currency: what the order is written in, what
 * `finance.place_wallet_order` debits in that currency, what a conversion quote must deliver, and what
 * Stripe Tax is asked about (Decision #490).
 *
 * The figures are not a conversion of the display ones — that would be a third number nobody priced.
 * They are the SAME basket read in the currency the sellers priced in, narrowed to the same lines, with
 * the promo resolved there: exactly what a buyer reading the basket in that currency would see. When
 * the display currency already IS that currency, the display read is returned as-is and no second
 * read is made. `null` when the lines span more than one currency — no single order exists.
 */
async function originOf(
	query: BasketQuery,
	actor: ReadActor,
	resolved: Pick<Resolved, "basketId" | "money">,
	items: readonly BasketItem[],
	displayPromo: ResolvedPromo | null,
): Promise<OriginBasket | null> {
	const currency = chargeCurrencyOf(items.filter(isCheckoutEligible));
	if (currency === null) return null;
	if (currency === resolved.money.display) {
		return { lines: items, promo: displayPromo, money: resolved.money };
	}

	const read = await io.readBasket(
		{ ...query, basketId: resolved.basketId, display: currency },
		actor,
	);
	if (!read.ok) return null;
	const native = read.value;
	if (native.money.display !== currency) return null;
	const wanted = new Set(items.map((item) => item.id));
	const lines = native.basket.items.filter((item) => wanted.has(item.id));
	if (lines.length !== wanted.size) return null;
	return { lines, promo: await native.resolvePromo(native.promoCode, lines), money: native.money };
}

/** A checkout's lines in the order's own currency ({@link originOf}). */
interface OriginBasket {
	lines: readonly BasketItem[];
	promo: ResolvedPromo | null;
	money: MoneyProjector;
}

/**
 * The order in its own currency, its total and the service fee inside it: the same `toTotals` (the same
 * promo resolution, discounts and rounding) plus the tax Stripe Tax calculated in that currency. The
 * voluntary contribution is never part of it: `create` refuses a contribution on every route, so a
 * charge that included one would be a figure no payment can be made for.
 */
function originTotalsOf(origin: OriginBasket, tax: CheckoutTax): OriginTotals {
	const { total, clientFee } = toTotals(
		origin.lines,
		promoMinorFor(origin.promo),
		origin.money,
		0,
		{ minor: tax.quote?.taxMinor ?? 0, note: null },
	);
	return { currency: total.currency, total, clientFee };
}

/** {@link originTotalsOf}'s total: what the order is written in and charged from. */
function originTotalOf(origin: OriginBasket, tax: CheckoutTax): MoneyView {
	return originTotalsOf(origin, tax).total;
}

/** The checkout's tax (Decision #490) on its lines in the order's own currency; none without one. */
function taxFor(
	resolved: Pick<Resolved, "basketId" | "owner">,
	origin: OriginBasket | null,
	buyer: BuyerDetails,
	actor: ReadActor,
): Promise<CheckoutTax> {
	if (!origin) return Promise.resolve(NO_TAX);
	const promo = origin.promo?.valid
		? { minor: promoMinorFor(origin.promo), covers: origin.promo.covers ?? [] }
		: null;
	return io.checkoutTax({
		basketId: resolved.basketId,
		owner: { ownerType: resolved.owner.ownerType, ownerId: resolved.owner.ownerId },
		currency: origin.money.display,
		lines: origin.lines.filter(isCheckoutEligible),
		promo,
		buyer,
	}, actor);
}

/** The tax as the display summary shows it: converted once, like every other display figure. */
function taxViewOf(tax: CheckoutTax, money: MoneyProjector): TaxView {
	return {
		minor: tax.quote ? money.convertMinor(tax.quote.taxMinor, tax.quote.currency) : 0,
		note: tax.note,
	};
}

/** What a checkout charges and in which currency it may be paid. */
interface PricedCharge {
	buyerCharge: BuyerCharge;
	payIn: CheckoutPayIn;
}

/**
 * What the buyer is charged for an order whose total in its own currency is `origin` (Decision #435):
 * in their billing currency through a conversion quote when that differs from the order's and they have
 * not declined it with `?pay_in=`, else `origin` itself. A read locks nothing (Decision #730): the
 * figure is the quote a card payment already paid on while `wallets` still holds that money, else one
 * this checkout's commit locked that still has time left, else the preview door's, `indicative` until
 * {@link CheckoutBackendService.create} locks it. Paying in the billing currency is offered only when
 * the door prices it — switched off, unsettled currencies or a stale rate leave the order's own currency
 * with the reason.
 */
async function buyerChargeFor(
	owner: ResolvedOwner,
	basketId: string,
	origin: MoneyView,
	billing: string,
	wants: string | null | undefined,
	actor: ReadActor,
	wallets: ReadonlyMap<string, number>,
): Promise<PricedCharge> {
	const order = origin.currency;
	const inOrderCurrency = (conversion: boolean, reason: string | null): PricedCharge => ({
		buyerCharge: { ...origin, quote: null },
		payIn: { selected: order, billing, order, conversion, reason },
	});
	if (billing === order || origin.minor <= 0) return inOrderCurrency(false, null);
	const lock = await io.previewQuote(actor, {
		ownerType: owner.ownerType,
		ownerId: owner.ownerId,
		fromCurrency: billing,
		toCurrency: order,
		toMinor: origin.minor,
		purpose: "checkout",
		refTable: "baskets",
		refId: basketId,
	}, { availableMinor: wallets.get(billing) ?? 0 });
	if (!lock.ok) return inOrderCurrency(false, lock.reason);
	if ((wants ?? billing).trim().toUpperCase() === order) return inOrderCurrency(true, null);
	return {
		buyerCharge: {
			...moneyIn(lock.quote.fromMinor, billing),
			quote: checkoutFxQuoteOf(lock.quote),
		},
		payIn: { selected: billing, billing, order, conversion: true, reason: null },
	};
}

/** Why a converted charge can no longer be paid as shown: the page re-reads and the buyer confirms. */
const QUOTE_EXPIRED =
	"The exchange rate for this payment has been refreshed. Review the new total, then pay.";

/** Resolve the shared inputs every entry point needs. `null` for a caller who cannot be identified. */
async function resolve(query: BasketQuery, actor: ReadActor): Promise<Resolved | null> {
	const read = await io.readBasket(query, actor);
	if (!read.ok) return null;
	const view = read.value;
	const [cards, wallets] = await Promise.all([
		io.listCards(view.owner, actor),
		io.walletBalances(view.owner, actor),
	]);
	return {
		view,
		owner: view.owner,
		money: view.money,
		basketId: view.basket.id,
		items: narrow(
			view.basket.items,
			query.projectId ?? null,
			query.serviceId ?? null,
			query.ticketId ?? null,
		),
		cards,
		wallets,
	};
}

/**
 * A business's standing for paying on account (`finance.get_on_account_standing`), read as the caller
 * in the CHARGE's currency: an on-account order is credited and limited in the listings' own currency,
 * so a standing read in the display one would judge a figure the database never compares
 * (FINANCE_COMPLETENESS_AUDIT N23). Its `limit_minor` is `0` where no limit is configured — the same,
 * to a buyer, as a limit of nothing. `null` for a person, a team or an enterprise, and on any failure —
 * the Invoice route then reads as unavailable, and `finance.place_on_account_order` re-checks every
 * gate at payment anyway.
 */
async function onAccountStanding(
	owner: ResolvedOwner,
	currency: string,
	actor: ReadActor,
): Promise<ProviderContext["onAccount"]> {
	if (owner.ownerType !== "business" || !actor.accessToken) return null;
	const { data, error } = await getUserClient(actor.accessToken).schema("finance")
		.rpc("get_on_account_standing", { p_business_id: owner.ownerId, p_currency: currency });
	if (error || !data) return null;
	const s = data as {
		monthly?: unknown;
		overdue?: unknown;
		limit_minor?: unknown;
		headroom_minor?: unknown;
	};
	return {
		monthly: s.monthly === true,
		overdue: s.overdue === true,
		limitMinor: Number(s.limit_minor) || 0,
		headroomMinor: Number(s.headroom_minor) || 0,
	};
}

/** The on-account standing behind a charge, in the charge's currency; `null` with no single charge. */
function standingFor(
	owner: ResolvedOwner,
	charge: MoneyView | null,
	actor: ReadActor,
): Promise<ProviderContext["onAccount"]> {
	return charge ? io.onAccountStanding(owner, charge.currency, actor) : Promise.resolve(null);
}

/**
 * The Details step's payload — one record, every identity it could be billed through, and the
 * monthly-invoicing offer for the paying account.
 */
export interface DetailsPayload {
	buyer: BuyerDetails;
	billingContexts: BillingContext[];
	invoicing: MonthlyInvoicing;
}

async function detailsFor(
	owner: ResolvedOwner,
	query: BasketQuery,
	actor: ReadActor,
): Promise<DetailsPayload> {
	const owners = await listOwners(query, actor);
	const self = owners.find((o) => !o.isEntity) ?? null;
	const buyer = await buyerDetailsFor(owner, actor, owner.display, self);
	return {
		buyer,
		billingContexts: await billingContextsFor(owners, actor, owner.display),
		invoicing: buyer.invoicing,
	};
}

const SIGNED_OUT = fail(401, { message: "Sign in to check out." });
const UNREACHABLE = fail(503, {
	message: "We couldn't reach your checkout just now. Try again in a moment.",
});

/** Run a checkout read; any unexpected failure is a 503, never a throw into the route. */
async function guarded<T>(label: string, run: () => Promise<ServiceResult<T>>): Promise<ServiceResult<T>> {
	try {
		return await run();
	} catch (error) {
		console.error(`[checkout:${label}]`, error instanceof Error ? error.message : error);
		return UNREACHABLE as ServiceResult<T>;
	}
}
// #endregion

// #region I/O
/** A refusal as an order door raises it — the parts the checkout maps to a blocker. */
interface DoorError {
	code?: string;
	message: string;
	details?: string | null;
	hint?: string | null;
}

/**
 * Call one of the two order doors as the caller. Fails closed while the money switch is off, though
 * `create` has refused by then.
 */
async function placeOrder(
	door: "place_wallet_order" | "place_on_account_order",
	args: Record<string, unknown>,
	accessToken: string,
): Promise<{ data: unknown; error: DoorError | null }> {
	if (!moneyWritesLive()) throw new MoneyWritesOffError();
	const { data, error } = await getUserClient(accessToken).schema("finance").rpc(door, args);
	return { data, error };
}

/**
 * Every read and write {@link CheckoutBackendService.session} and {@link CheckoutBackendService.create}
 * make: the basket, the paying account's cards, wallets and on-account standing, the buyer's details
 * and spend position, an attempt key's placed order, the processor charge and the two order doors.
 * Live by default; a test swaps fakes in ({@link setCheckoutIoForTesting}), which is how a refusal is
 * proven to come before the money call without a database or Stripe.
 */
export interface CheckoutIo {
	readBasket: typeof readBasket;
	listCards: typeof listCards;
	walletBalances: typeof walletBalances;
	onAccountStanding: typeof onAccountStanding;
	details: typeof detailsFor;
	spendLimit: typeof spendLimitFor;
	spendPosition: typeof spendPositionFor;
	placedOrder: typeof placedOrderFor;
	chargeCard: typeof PaymentBackendService.createCheckoutCardPayment;
	placeOrder: typeof placeOrder;
	processorConnected: () => boolean;
	previewQuote: typeof previewQuote;
	lockQuote: typeof lockQuote;
	checkoutTax: (input: CheckoutTaxInput, actor: ReadActor) => Promise<CheckoutTax>;
	syncTax: () => Promise<unknown>;
}

/**
 * The live checkout tax (`checkout-tax.ts`). A failure — Stripe or the database unreachable — shows no
 * tax rather than a guessed one; while the switch is on the order door then refuses the order
 * (`price_changed`), so nothing is ever placed without its tax.
 */
async function liveCheckoutTax(input: CheckoutTaxInput, actor: ReadActor): Promise<CheckoutTax> {
	if (!actor.accessToken) return NO_TAX;
	try {
		return await checkoutTaxFor(input, liveTaxDeps(actor.accessToken));
	} catch (error) {
		console.error("[checkout:tax]", error instanceof Error ? error.message : error);
		return NO_TAX;
	}
}

const LIVE_IO: CheckoutIo = {
	readBasket,
	listCards,
	walletBalances,
	onAccountStanding,
	details: detailsFor,
	spendLimit: spendLimitFor,
	spendPosition: spendPositionFor,
	placedOrder: placedOrderFor,
	chargeCard: (input, actor) => PaymentBackendService.createCheckoutCardPayment(input, actor),
	placeOrder,
	processorConnected,
	previewQuote,
	lockQuote,
	checkoutTax: liveCheckoutTax,
	syncTax: () => syncTaxRecords(10),
};

let io: CheckoutIo = LIVE_IO;

/**
 * After an order commits on a calculation: its tax transaction at Stripe now (Decision #490), best
 * effort — the tax sweep (`POST /api/finance/cron/tax`) makes whatever this misses.
 */
async function recordTaxAfterCommit(tax: CheckoutTax): Promise<void> {
	if (!tax.quote) return;
	try {
		await io.syncTax();
	} catch (error) {
		console.error("[checkout:tax-sync]", error instanceof Error ? error.message : error);
	}
}

/** Swap some of the checkout's reads and writes for fakes (tests only); `null` restores the live ones. */
export function setCheckoutIoForTesting(fake: Partial<CheckoutIo> | null): void {
	io = fake ? { ...LIVE_IO, ...fake } : LIVE_IO;
}
// #endregion

// #region Dev simulation
/*
 * The `checkoutPayment` axis answers in place of the money call a route was about to make. The
 * processor's answers (`declined`, `authenticate`, `timeout`, `unapplied`) replace a card or express
 * charge only; the order doors' PC409 refusals (`price_changed`, `promo_exhausted`) replace any route's.
 */

/** The id a simulated payment carries. No row has it, so nothing can be checked or settled against it. */
const DEV_PAYMENT_ID = "00000000-0000-4000-8000-00000000c0de";

/**
 * What the processor answers under a `checkoutPayment` simulation, in place of the charge: the card
 * declined, the processor unreachable, or the bank asking for 3-D Secure on a payment that does not
 * exist — so the page reaches the bank step and Stripe.js, given no real intent, refuses it, charging
 * nothing. `null` for every other simulation, and then the real charge is made.
 */
function simulatedCharge(
	sim: CheckoutPaymentSim | null,
	charge: MoneyView,
	savedCard: boolean,
): ServiceResult<CardPaymentHandoff> | null {
	switch (sim) {
		case "declined":
			return fail<CardPaymentHandoff>(422, {
				message: savedCard ? PROCESSOR_ANSWERS.declined : PROCESSOR_ANSWERS.refused,
			});
		case "timeout":
			return fail<CardPaymentHandoff>(503, { message: PROCESSOR_ANSWERS.unreachable });
		case "authenticate":
			return ok({
				paymentId: DEV_PAYMENT_ID,
				purpose: "wallet_topup",
				status: "requires_payment",
				lockStatus: "not_applicable",
				amount: charge,
				providerRef: "pi_dev_simulated",
				clientSecret: "pi_dev_simulated_secret_dev",
				publishableKey: null,
				mode: "test",
				replayed: false,
				confirmation: "authenticate",
			}, { status: 201 });
		default:
			return null;
	}
}

/**
 * What an order door answers under a `checkoutPayment` simulation of one of its PC409 refusals, in
 * place of the call — mapped to its blocker by the same code a real refusal is. `null` otherwise.
 */
function simulatedDoor(sim: CheckoutPaymentSim | null): { data: null; error: DoorError } | null {
	return sim === "price_changed" || sim === "promo_exhausted" || sim === "promo_already_used"
		? {
			data: null,
			error: { code: "PC409", message: `${sim}: simulated by the Dev Context Switcher` },
		}
		: null;
}

/**
 * A card charged whose order was then refused (`settled_unapplied`, Decision #200): the money is in
 * the paying wallet, and the buyer is told so with the order's refusal — what the page reaches once
 * the webhook's placement and its own have both been refused.
 */
function unappliedRefusal(charge: MoneyView): CheckoutBlocker {
	return {
		code: "price_changed",
		message:
			`Your ${charge.display} reached your Projective wallet, but the order wasn't placed: the total changed. Review it and pay from the wallet.`
				.slice(0, 200),
		itemId: null,
	};
}
// #endregion

export class CheckoutBackendService {
	/**
	 * The checkout page's entire server projection — which account is paying, which lines are being paid
	 * for, what each provider costs the buyer in eligibility, what the wallet covers, the totals, and
	 * everything currently blocking Pay.
	 */
	static session(
		query: BasketQuery,
		actor: ReadActor,
	): Promise<ServiceResult<{ session: CheckoutSessionContext }>> {
		return guarded("session", async () => {
			const resolved = await resolve(query, actor);
			if (!resolved) return SIGNED_OUT as ServiceResult<{ session: CheckoutSessionContext }>;
			const { owner, items, money, view } = resolved;

			const promo = await view.resolvePromo(view.promoCode, items);
			const processingOffer = processingOfferFor(money);
			const details = await io.details(owner, query, actor);
			// The tax on the lines in the order's own currency, for this buyer's billing address (Decision
			// #490): recomputed whenever the details change, since saving them returns a fresh session.
			const basket = await originOf(query, actor, resolved, items, promo);
			const tax = await taxFor(resolved, basket, details.buyer, actor);
			const totals = toTotals(
				items,
				promoMinorFor(promo),
				money,
				processingOffer.optedIn ? processingOffer.amount.minor : 0,
				taxViewOf(tax, money),
			);
			// The charge first: it names the wallet the order is paid from, whose balance the wallet route
			// is offered against, the currency the on-account standing is read in, and whose limit,
			// threshold and approvals the spend read answers for. It is the order's own total with its tax,
			// or that total converted into the billing currency the buyer's details name (Decision #435).
			const originTotals = basket ? originTotalsOf(basket, tax) : null;
			const origin = originTotals?.total ?? null;
			const priced = origin
				? await buyerChargeFor(
					owner,
					resolved.basketId,
					origin,
					details.buyer.billingCurrency,
					query.payIn,
					actor,
					resolved.wallets,
				)
				: null;
			const charge = priced?.buyerCharge ?? null;
			const paying = payingWalletOf(resolved.wallets, charge);
			const requirements = checkoutRequirements(items);
			const [onAccount, position] = await Promise.all([
				standingFor(owner, charge, actor),
				io.spendPosition(owner, totals.total.minor, money, actor, {
					basketId: resolved.basketId,
					charge,
				}),
			]);
			const providers = offerFor(resolved, paying, onAccount);
			const { spendLimit, businessAccount } = position;

			return ok({
				session: {
					basketId: resolved.basketId,
					owner: {
						ownerType: owner.ownerType,
						ownerId: owner.ownerId,
						name: owner.name.slice(0, 120),
						handle: owner.isEntity && owner.handle ? owner.handle.slice(0, 40) : null,
						avatar: owner.avatar,
						actingIsMember: owner.actingIsMember,
					},
					currency: money.display,
					// Read off the converted prices themselves, so the rate the buyer is quoted and the
					// figures they are charged cannot come from two different tables.
					settlement: money.settlementFor(items.map((item) => item.unitPrice)),
					items,
					groups: view.groupsFor(items),
					preselect: {
						projectId: query.projectId ?? null,
						serviceId: query.serviceId ?? null,
						ticketId: query.ticketId ?? null,
					},
					provider: null,
					providers,
					wallet: walletStandingOf(paying, resolved.wallets, money),
					savedCards: resolved.cards,
					defaultCardId: defaultCardOf(resolved.cards, owner),
					cardsConnected: io.processorConnected(),
					promo,
					totals,
					buyerCharge: charge,
					...cardFiguresOf(charge),
					// An entity pays from its wallet or a business card, so a bank payment reaches it as a
					// wallet top-up, where the processor's form offers it first too.
					bankFirst: !owner.isEntity && charge !== null && io.processorConnected() &&
						providers.some((offer) => offer.provider === "card" && offer.available) &&
						isBankFirst(charge.minor, charge.currency),
					originTotals,
					payIn: priced?.payIn ?? null,
					requiresEmail: requirements.requiresEmail,
					requiresSchedule: requirements.requiresSchedule,
					requiresStage: requirements.requiresStage,
					blockers: blockersFor(resolved, providers, {
						buyer: details.buyer,
						spendLimit,
						promoCode: view.promoCode,
					}),
					buyer: details.buyer,
					billingContexts: details.billingContexts,
					invoicing: details.invoicing,
					processingOffer,
					spendLimit,
					businessAccount,
				},
			});
		});
	}

	/**
	 * The Details step's read: the buyer's saved record for the paying account, every identity they may
	 * bill through, and the monthly-invoicing offer — the same three values {@link session} carries.
	 */
	static details(query: BasketQuery, actor: ReadActor): Promise<ServiceResult<DetailsPayload>> {
		return guarded("details", async () => {
			const read = await readBasket(query, actor);
			if (!read.ok) return SIGNED_OUT as ServiceResult<DetailsPayload>;
			return ok(await detailsFor(read.value.owner, query, actor));
		});
	}

	/**
	 * The selectable spend departments for each billing identity the viewer may bill through, keyed by
	 * identity so the form can switch between them without a second round trip. An account that
	 * declares no departments yields an empty array — a real answer, not a missing one.
	 */
	static departments(
		query: BasketQuery,
		actor: ReadActor,
	): Promise<ServiceResult<{ departments: Record<string, readonly { id: string; label: string }[]> }>> {
		return guarded("departments", async () => {
			const owners = await listOwners(query, actor);
			if (owners.length === 0) {
				return SIGNED_OUT as ServiceResult<
					{ departments: Record<string, readonly { id: string; label: string }[]> }
				>;
			}
			return ok({
				departments: Object.fromEntries(
					owners.filter((o) => o.isMember).map((owner) => [owner.key, departmentsOf(owner)]),
				),
			});
		});
	}

	/**
	 * Save the buyer's delivery + billing details for the paying account. Returns the refreshed record
	 * AND the whole checkout session, because saving is what clears the `missing_details` blocker.
	 */
	static saveDetails(
		input: SaveBuyerDetails,
		query: BasketQuery,
		actor: ReadActor,
	): Promise<ServiceResult<DetailsPayload & { session: CheckoutSessionContext }>> {
		type Out = DetailsPayload & { session: CheckoutSessionContext };
		return guarded("save-details", async () => {
			const read = await readBasket(query, actor);
			if (!read.ok) return SIGNED_OUT as ServiceResult<Out>;
			const owner = read.value.owner;
			const saved = await saveBuyerDetails(owner, input, actor);
			if (!saved.ok) return fail(saved.status, { message: saved.message }) as ServiceResult<Out>;
			const session = await CheckoutBackendService.session(query, actor);
			if (!session.ok || !session.data) {
				// The save DID land, and a caller told otherwise would re-submit it.
				return fail(500, {
					message:
						"Your details were saved, but we couldn't refresh the checkout. Reload to continue.",
				}) as ServiceResult<Out>;
			}
			return ok({ ...(await detailsFor(owner, query, actor)), session: session.data.session }, {
				message: "Details saved.",
			});
		});
	}

	/**
	 * Charge a checkout — from the Projective wallet, the one provider that can settle here.
	 *
	 * Every check the checkout page shows is re-run against the SUBMITTED lines (a line left out of
	 * this payment must not block it), then the CHARGE the buyer was shown — the total in the listings'
	 * own currency — is compared with a fresh computation: a client-supplied figure accepted blindly is a
	 * price-tampering hole. The display total is never part of that check, because a rate that moved
	 * changes what the buyer reads and not what they pay (audits/finance.md C8). Every refusal comes before
	 * any money call (audits/finance.md CO8). The money then moves in ONE database transaction
	 * (`finance.place_wallet_order`), which re-prices each line against the unit price the buyer saw,
	 * re-validates the promo code, debits the wallet, credits the sellers, writes the order and
	 * consumes the lines. It is idempotent on `idempotencyKey`: a retried submit answers with the order
	 * it already placed.
	 *
	 * A CARD or EXPRESS payment answers `requires_action` with a PaymentIntent for the session's
	 * `buyerCharge` — the order total, or its quoted price in the buyer's currency: the charge tops up
	 * the paying wallet in its currency, and once
	 * the signed webhook has credited it the browser places the wallet order under the SAME attempt key,
	 * so a retried or repeated placement replays rather than ordering twice.
	 *
	 * `dev.payment` is the Dev Context Switcher's `checkoutPayment` simulation, which the route passes
	 * in development only: it answers in place of the money call, after every real check has passed.
	 */
	static create(
		input: CreateCheckout,
		query: BasketQuery,
		actor: ReadActor,
		dev: { payment?: CheckoutPaymentSim | null } = {},
	): Promise<ServiceResult<{ result: CheckoutResult }>> {
		type Out = { result: CheckoutResult };
		return guarded("create", async () => {
			if (!canReadLive(actor)) return SIGNED_OUT as ServiceResult<Out>;
			if (!moneyWritesLive()) return moneyWritesOff<Out>();
			const sim = dev.payment && dev.payment !== "ok" ? dev.payment : null;
			// A retry after a dropped response carries the key of an attempt that may already have been
			// paid — and by then its lines are consumed, so every check below would refuse it as "your
			// basket changed" while the money had moved. The key is answered FIRST.
			const prior = await io.placedOrder(input.idempotencyKey, actor.accessToken);
			if (prior) {
				const result = succeeded(prior);
				return ok({ result }, { message: result.message });
			}

			const resolved = await resolve({ ...query, basketId: input.basketId }, actor);
			if (!resolved) return SIGNED_OUT as ServiceResult<Out>;
			const { owner, money, view } = resolved;
			const refusal = (message: string, blockers: CheckoutBlocker[]): ServiceResult<Out> =>
				ok({ result: failed(message, blockers, money) }, { message });
			const blocker = (code: CheckoutBlocker["code"], message: string): CheckoutBlocker => ({
				code,
				message,
				itemId: null,
			});

			if (!ownerMatches(input, owner)) {
				return refusal("You can't pay from that account in this session. Switch to it and try again.", [
					blocker("not_authorised", "This checkout was submitted for a different account than the one you're acting as."),
				]);
			}

			const wanted = new Set(input.itemIds);
			const chosen = resolved.items.filter((item) => wanted.has(item.id));
			const eligible = chosen.filter(isCheckoutEligible);
			if (eligible.length === 0 || eligible.length !== wanted.size) {
				const blockers = blockersFor({ owner, items: chosen }, []);
				return refusal(
					blockers[0]?.message ?? "Your basket changed while you were paying — review it and try again.",
					blockers.length > 0 ? blockers : [blocker("price_changed", "Your basket changed while you were paying.")],
				);
			}

			const promo = await view.resolvePromo(view.promoCode, eligible);
			const details = await io.details(owner, query, actor);
			// The tax the session showed for these lines (Decision #490): the same calculation, reused for
			// the same lines and address, which the order door takes the tax from.
			const basket = await originOf(query, actor, resolved, eligible, promo);
			const tax = await taxFor(resolved, basket, details.buyer, actor);
			const totals = toTotals(
				eligible,
				promoMinorFor(promo),
				money,
				0,
				taxViewOf(tax, money),
			);
			const priced: Resolved = { ...resolved, items: eligible };
			// The order's total in the lines' own currency — what the order is written in — and what every
			// route charges: that total, or the price in the buyer's currency they confirmed (Decision #435),
			// which this commit locks a quote at below once every other check has passed (Decision #730).
			// The wallet route is offered against the charge, the on-account standing is read in it, and a
			// card, an express wallet or an on-account credit is made for exactly it.
			const origin = basket ? originTotalOf(basket, tax) : null;
			const expected = input.expectedCharge;
			const converts = !!origin && !!expected &&
				expected.currency.toUpperCase() !== origin.currency;
			let charge: BuyerCharge | null = origin
				? converts && expected
					? { ...moneyIn(expected.minor, expected.currency.toUpperCase()), quote: null }
					: { ...origin, quote: null }
				: null;
			let quoteId: string | null = null;
			let quotePaid = false;
			const [standing, spendLimit] = await Promise.all([
				standingFor(owner, charge, actor),
				io.spendLimit(owner, totals.total.minor, money, actor, {
					basketId: resolved.basketId,
					// A business's approval is matched against the charge in its own currency, exactly as
					// the redeemer will match it; nobody else's pre-flight needs the charge.
					charge: owner.ownerType === "business" ? charge : null,
				}),
			]);
			const providers = offerFor(priced, payingWalletOf(resolved.wallets, charge), standing);
			const blocking = blockersFor(priced, providers, {
				buyer: details.buyer,
				spendLimit,
				promoCode: view.promoCode,
			});
			if (blocking.length > 0) return refusal(blocking[0].message, blocking);
			if (!charge || !origin) {
				// The lines share one currency (a blocker above says so otherwise), so a missing charge
				// means they did not read back in it: the basket moved under the payment.
				const message = "Your basket changed while you were paying — review it and try again.";
				return refusal(message, [blocker("price_changed", message)]);
			}

			// A card and the express wallets are the same charge path: a processor top-up of the paying
			// wallet, then the wallet order. Only a card can name a saved instrument. Invoice is the wallet
			// order too, after an on-account credit (PRODUCT_SPEC §Escrow, Wallets & Finance #4).
			const byProcessor = input.provider === "card" || input.provider === "express";
			const onAccount = input.provider === "invoice";
			if (input.provider !== "wallet" && !byProcessor && !onAccount) {
				const offered = providers.find((p) => p.provider === input.provider);
				const message = offered?.reason ?? PROCESSOR_REASON;
				return refusal(message, [blocker("no_provider", message)]);
			}
			const route = providers.find((p) => p.provider === input.provider);
			if (!route?.available) {
				const message = route?.reason ??
					(byProcessor ? PROCESSOR_REASON : "Your Projective wallet can't pay for this order.");
				return refusal(message, [blocker(byProcessor ? "no_provider" : "insufficient_funds", message)]);
			}

			// The request names the display currency it was read in; a page read in another is stale.
			if (input.currency.toUpperCase() !== money.display) {
				const message = `This basket is priced in ${money.display}, not ${input.currency.toUpperCase()}. Reload and try again.`;
				return refusal(message, [blocker("price_changed", message)]);
			}
			if ((input.processingContributionMinor ?? 0) > 0) {
				const message = "The optional contribution isn't available for this payment. Review the total and try again.";
				return refusal(message, [blocker("price_changed", message)]);
			}
			// The charge the buyer confirmed — the order's total, or its quoted price in their currency —
			// re-verified against the fresh one; never the display total, which a moved rate changes while
			// the charge stands (C8). A page that sent no charge predates the check and is told to reload;
			// it is never charged.
			if (!expected) {
				const message = "This checkout page is out of date. Reload it to see the total, then pay.";
				return refusal(message, [blocker("price_changed", message)]);
			}
			if (expected.currency.toUpperCase() !== charge.currency || expected.minor !== charge.minor) {
				const message =
					`The price changed while you were paying — it's now ${charge.display}. Review the total and try again.`;
				return refusal(message, [blocker("price_changed", message)]);
			}
			// The code the buyer saw APPLIED — a refused code on the basket applies nothing and is not sent.
			const appliedCode = promo?.valid ? promo.code : null;
			if (normaliseCode(input.promoCode) !== normaliseCode(appliedCode)) {
				const message = "Your promo code changed while you were paying. Review the total and try again.";
				return refusal(message, [blocker("price_changed", message)]);
			}

			// Paid in the buyer's currency: the quote is locked now, by this commit, at the figure they
			// confirmed; the session only previewed it (Decision #730). A quote a card payment already paid
			// on is honoured past its window while the paying wallet holds that money, as the database
			// honours it. A figure that moved refuses `price_changed` naming the new one, and nothing is
			// written, so the page restates it for a second press; so does a conversion no longer offered
			// at all, naming the order's own total. A door that says why refuses `quote_expired` with it.
			if (converts && origin) {
				const lock = await io.lockQuote(actor, {
					ownerType: owner.ownerType,
					ownerId: owner.ownerId,
					fromCurrency: charge.currency,
					toCurrency: origin.currency,
					toMinor: origin.minor,
					purpose: "checkout",
					refTable: "baskets",
					refId: resolved.basketId,
				}, {
					availableMinor: resolved.wallets.get(charge.currency) ?? 0,
					expectedFromMinor: charge.minor,
				});
				if (!lock.ok) {
					if (lock.changed) {
						const now = moneyIn(lock.changed.minor, lock.changed.currency.toUpperCase());
						const message =
							`The exchange rate moved while you were paying — it's now ${now.display}. Review the total and try again.`;
						return refusal(message, [blocker("price_changed", message)]);
					}
					if (lock.reason === null) {
						const message =
							`The price changed while you were paying — it's now ${origin.display}. Review the total and try again.`;
						return refusal(message, [blocker("price_changed", message)]);
					}
					return refusal(lock.reason, [blocker("quote_expired", lock.reason)]);
				}
				charge = { ...charge, quote: checkoutFxQuoteOf(lock.quote) };
				quoteId = lock.quote.id;
				quotePaid = lock.paid;
			}

			// The buyer's A8 tick (Decision #488), written onto their product lines before any money moves,
			// so the purchase door stamps it on each entitlement — whichever rail completes the payment.
			if (input.deliveryTermsAccepted && !sim) {
				await acceptDeliveryTerms(
					actor.accessToken,
					eligible.filter((item) => item.itemType === "digital_product").map((item) => item.id),
				);
			}

			// The unit price each line was shown in, in the listing's OWN currency (the order's) — what
			// the database compares with the catalogue before any money moves.
			const units: Record<string, number> = {};
			for (const item of eligible) {
				units[item.id] = item.unitPrice.origin?.minor ?? item.unitPrice.minor;
			}

			const rpcArgs = {
				p_basket_id: resolved.basketId,
				p_item_ids: eligible.map((item) => item.id),
				p_currency: origin.currency,
				p_units: units,
				p_promo_code: appliedCode,
				p_idempotency_key: input.idempotencyKey,
			};
			// Named only when set, so a same-currency order still resolves the doors by their old arguments.
			const quoteArg = quoteId ? { p_fx_quote_id: quoteId } : {};
			// The recorded Stripe Tax calculation the order is placed on (Decision #490); none while off.
			const taxArg = tax.quote ? { p_tax_calculation_ref: tax.quote.calculationRef } : {};

			if (onAccount) {
				// Credited on account in the charge's currency — converted into the order's by the quote when
				// there is one — and paid by place_wallet_order, in one database transaction.
				const { data, error } = simulatedDoor(sim) ??
					await io.placeOrder(
						"place_on_account_order",
						{ ...rpcArgs, p_amount: charge.minor, ...quoteArg, ...taxArg },
						actor.accessToken,
					);
				if (error) {
					// Buying as the business needs `purchase` as well as vault `spend` (BB2).
					const authority = businessAuthorityRefusal(error);
					if (authority) {
						return refusal(authority.message, [
							authorityBlocker(authority.details.reason, authority.message),
						]);
					}
					const refused = refusalBlocker(
						error,
						resolved.basketId,
						owner.ownerType,
						error.code === "22023" ? "no_provider" : undefined,
					);
					if (!refused) throw new Error(`finance.place_on_account_order failed: ${error.message}`);
					return refusal(refused.message, [refused]);
				}
				// Written `invoiced` with nothing charged now: the order is billed on the monthly invoice.
				await recordTaxAfterCommit(tax);
				const placed = succeeded(data as PlacedOrder);
				const result: CheckoutResult = {
					...placed,
					walletDelta: null,
					message: (data as PlacedOrder).replayed
						? placed.message
						: `Placed on account: ${charge.display} will be on the next monthly invoice.`,
				};
				return ok({ result }, { message: result.message });
			}

			if (byProcessor) {
				// The processor is charged the figure the session showed as `buyerCharge`, verified again
				// above, into the wallet in its currency; the order is then paid from that wallet — through
				// the quote's conversion when the charge is in the buyer's currency (Decision #435), so the
				// top-up and what the order takes are one amount. An order below the smallest card payment is
				// the exception (Decision #764): the card is charged that minimum, the figure the session
				// showed as `cardCharge`, and what the order doesn't take stays in the wallet.
				// The saved card the buyer chose, re-checked against the owner's OWN list (read as the
				// caller, so a card id from another account resolves to nothing). An express payment
				// names no saved card: the wallet sheet supplies the instrument.
				// A paid quote's money is in the wallet already, and a quote binds one card payment only: the
				// wallet pays, or once it no longer holds the money the page re-quotes.
				if (quotePaid) {
					const held = (resolved.wallets.get(charge.currency) ?? 0) >= charge.minor;
					const message = held
						? `Your card payment of ${charge.display} is already in your Projective wallet. Pay from the wallet to place this order.`
						: QUOTE_EXPIRED;
					return refusal(message, [blocker(held ? "no_provider" : "quote_expired", message)]);
				}
				const cardId = input.provider === "card" ? input.cardId : null;
				const card = cardId ? priced.cards.find((c) => c.id === cardId) ?? null : null;
				if (cardId && !card) {
					const message = "That card is no longer on file. Choose another, or add a new one.";
					return refusal(message, [blocker("no_provider", message)]);
				}
				if (card?.isExpired) {
					const message = "That card has expired. Choose another, or add a new one.";
					return refusal(message, [blocker("no_provider", message)]);
				}
				if (card && owner.isEntity && !card.isBusinessCard) {
					const message = "This account can only pay with a business card. Choose another card.";
					return refusal(message, [blocker("no_provider", message)]);
				}
				// Simulated: the order the charge pays for refused afterwards — the money left in the
				// wallet (`unapplied`), or the door's own PC409 (`price_changed`, `promo_exhausted`).
				if (sim === "unapplied") {
					const left = unappliedRefusal(charge);
					return refusal(left.message, [left]);
				}
				const door = simulatedDoor(sim);
				const doorRefused = door
					? refusalBlocker(door.error, resolved.basketId, owner.ownerType)
					: null;
				if (doorRefused) return refusal(doorRefused.message, [doorRefused]);
				const { cardCharge, cardRemainder } = cardFiguresOf(charge);
				const onCard = cardCharge ?? charge;
				const pay = simulatedCharge(sim, onCard, card !== null) ?? await io.chargeCard({
					ownerType: owner.ownerType,
					ownerId: owner.ownerId,
					amountMinor: onCard.minor,
					currency: charge.currency,
					// Its own namespace, so the card charge and the wallet order that follows it can never
					// collide on one attempt key.
					idempotencyKey: `card-${input.idempotencyKey}`.slice(0, 120),
					savedCardRef: card?.stripePaymentMethodId ?? null,
					// Exactly what `place_wallet_order` is handed below, under the attempt's OWN key — so
					// the webhook placing it and the browser placing it are one order (Decision #153).
					checkout: {
						basketId: resolved.basketId,
						itemIds: eligible.map((item) => item.id),
						currency: origin.currency,
						units,
						promoCode: appliedCode,
						orderKey: input.idempotencyKey,
						// What the order takes of this payment; the rest stays in the wallet.
						expectedMinor: charge.minor,
						...(quoteId ? { fxQuoteId: quoteId } : {}),
						...(tax.quote ? { taxCalculationRef: tax.quote.calculationRef } : {}),
					},
				}, actor);
				if (!pay.ok || !pay.data) {
					const message = pay.message ?? PROCESSOR_REASON;
					// An archived business's card top-up is refused before anyone is charged (#248 (k)):
					// the same gate as its wallet order's refusal, not a processor fault.
					if (pay.details?.reason === BUSINESS_NOT_ACTIVE_REASON) {
						return refusal(message, [businessNotActiveBlocker(message)]);
					}
					// Another live card payment pays for these lines and could not be resumed from here (a
					// readable one is resumed by the payment itself): said as what it is, so the page keeps
					// this attempt's key rather than start a second charge (audits/finance.md CO11).
					if (pay.details?.reason === "payment_in_progress") {
						const live = pc409Blocker("payment_in_progress");
						return refusal(live.message, [live]);
					}
					return refusal(message, [blocker("no_provider", message)]);
				}
				const result: CheckoutResult = {
					status: "requires_action",
					orderId: null,
					charged: money.derived(0),
					nextActionUrl: null,
					message: (input.provider === "express"
						? `Confirm ${onCard.display} in your wallet.`
						: pay.data.confirmation === "collect"
						? `Confirm your card to pay ${onCard.display}.`
						: `Charging your card ${onCard.display}.`) +
						(cardRemainder
							? ` ${cardRemainder.display} of it stays in your Projective wallet.`
							: ""),
					blockers: [],
					walletDelta: null,
					at: new Date().toISOString(),
					payment: pay.data,
				};
				return ok({ result }, { message: result.message, status: 202 });
			}

			// The order's total in its own currency: the database refuses any other net, and holds the quote
			// to it when the buyer pays in their own currency.
			const { data, error } = simulatedDoor(sim) ??
				await io.placeOrder(
					"place_wallet_order",
					{ ...rpcArgs, p_expected_minor: origin.minor, ...quoteArg, ...taxArg },
					actor.accessToken,
				);
			if (error) {
				const authority = businessAuthorityRefusal(error);
				if (authority) {
					return refusal(authority.message, [
						authorityBlocker(authority.details.reason, authority.message),
					]);
				}
				const refused = refusalBlocker(error, resolved.basketId, owner.ownerType);
				if (!refused) throw new Error(`finance.place_wallet_order failed: ${error.message}`);
				return refusal(refused.message, [refused]);
			}

			await recordTaxAfterCommit(tax);
			const result = succeeded(data as PlacedOrder);
			return ok({ result }, { message: result.message });
		});
	}

	/**
	 * Ask for approval of a business checkout, bound to its basket (Decision #243) — the checkout's
	 * "Request approval", never a link to `/spend`.
	 *
	 * The lines are narrowed exactly as {@link create} narrows them and the amount is the charge
	 * {@link create} would make — the order total in the listings' own currency, which is the business
	 * wallet's currency the database compares an approval with — so the approval covers this order and
	 * a client can never ask for more. The request is filed through the one spend-request door
	 * (`fileSpendRequest` → `finance.request_spend_approval`), which checks the member may spend, that
	 * the spend genuinely needs approval and that none is already waiting for this basket. Answers the
	 * fresh session — read in the page's own deep-link scope (`preselect`) — whose spend position now
	 * shows the request as pending, with a sentence the surface shows.
	 *
	 * The two refusals that are not the member's mistake are answered by what the fresh session shows:
	 * a request already waiting (PC409) is the member's own when the session shows it pending, else it
	 * is another member's on this shared basket, and a 409 says so — the member cannot see it, and
	 * cannot file their own until it is decided; "needs no approval" (22023) answers the session when
	 * the session agrees, else a 409 asking for a reload, so the dialog never closes on nothing.
	 */
	static requestApproval(
		input: CheckoutApprovalRequest,
		basketQuery: BasketQuery,
		actor: ReadActor,
	): Promise<ServiceResult<{ session: CheckoutSessionContext }>> {
		type Out = { session: CheckoutSessionContext };
		const query: BasketQuery = input.preselect
			? {
				...basketQuery,
				projectId: input.preselect.projectId,
				serviceId: input.preselect.serviceId,
				ticketId: input.preselect.ticketId ?? null,
			}
			: basketQuery;
		return guarded("approval", async () => {
			if (!canReadLive(actor)) return SIGNED_OUT as ServiceResult<Out>;
			if (!moneyWritesLive()) return moneyWritesOff<Out>();
			const resolved = await resolve({ ...query, basketId: input.basketId }, actor);
			if (!resolved) return SIGNED_OUT as ServiceResult<Out>;
			const { owner, view } = resolved;
			if (owner.ownerType !== "business" || !owner.actingIsMember) {
				return fail(422, {
					message: "Approvals are for purchases made for a business.",
				}) as ServiceResult<Out>;
			}

			const wanted = new Set(input.itemIds);
			const eligible = resolved.items.filter((item) =>
				wanted.has(item.id) && isCheckoutEligible(item)
			);
			if (eligible.length === 0 || eligible.length !== wanted.size) {
				return fail(409, {
					message: "Your basket changed. Review it and try again.",
				}) as ServiceResult<Out>;
			}
			const promo = await view.resolvePromo(view.promoCode, eligible);
			const details = await io.details(owner, query, actor);
			const basket = await originOf(query, actor, resolved, eligible, promo);
			// With its tax (Decision #490), as `create` charges it.
			const origin = basket
				? originTotalOf(basket, await taxFor(resolved, basket, details.buyer, actor))
				: null;
			if (!origin) {
				return fail(422, {
					message: "This basket mixes currencies. Ask for approval of each currency separately.",
				}) as ServiceResult<Out>;
			}
			// The figure that leaves the business's wallet: converted into its billing currency when it pays
			// in that one (Decision #435), which is the wallet and amount the spend gate will count.
			const { buyerCharge: charge } = await buyerChargeFor(
				owner,
				resolved.basketId,
				origin,
				details.buyer.billingCurrency,
				query.payIn,
				actor,
				resolved.wallets,
			);
			const walletId = await businessWalletIn(owner, charge.currency, actor.accessToken);
			if (!walletId) {
				return fail(409, {
					message: `${owner.name} has no ${charge.currency} wallet to pay this from.`,
				}) as ServiceResult<Out>;
			}

			const filed = await fileSpendRequest(actor.accessToken, {
				walletId,
				amountMinor: charge.minor,
				reason: input.reason,
				refTable: "baskets",
				refId: resolved.basketId,
			});
			const outcome = filed.ok
				? "filed"
				: filed.status === 409 && filed.errors?.refId
				? "already"
				: filed.status === 422 && filed.errors?.amountMinor
				? "unneeded"
				: null;
			if (outcome === null) {
				return fail(filed.status, {
					message: filed.message,
					errors: filed.errors,
				}) as ServiceResult<Out>;
			}
			const message = APPROVAL_FILED[outcome];
			const fresh = await CheckoutBackendService.session(
				{ ...query, basketId: resolved.basketId },
				actor,
			);
			if (!fresh.ok || !fresh.data) {
				// The request DID land (or was already there); a caller told otherwise would file it again.
				return fail(500, {
					message: `${message} Reload to see where it stands.`,
				}) as ServiceResult<Out>;
			}
			const limit = fresh.data.session.spendLimit;
			if (outcome === "already" && limit.request?.state !== "pending") {
				return fail(409, { message: APPROVAL_FILED.othersWaiting }) as ServiceResult<Out>;
			}
			if (outcome === "unneeded" && limit.verdict !== "allowed") {
				return fail(409, { message: APPROVAL_FILED.disagrees }) as ServiceResult<Out>;
			}
			return ok({ session: fresh.data.session }, { message });
		});
	}
}

/** What filing a checkout's approval request answers with, by what the database said and the session shows. */
const APPROVAL_FILED = {
	filed: "Request sent for approval.",
	already: "A request for this order is already waiting for approval.",
	unneeded: "This order no longer needs approval. You can place it now.",
	othersWaiting:
		"Another member's request for this basket is already waiting for approval. You can ask once it's decided.",
	disagrees: "This order doesn't need approval right now. Reload the checkout, then pay.",
} as const;

/** The business's wallet in a currency, read as the caller; `null` when it holds none. */
async function businessWalletIn(
	owner: ResolvedOwner,
	currency: string,
	accessToken: string,
): Promise<string | null> {
	const { data, error } = await getUserClient(accessToken).schema("finance").from("wallets")
		.select("id")
		.eq("owner_type", "business")
		.eq("owner_id", owner.ownerId)
		.eq("currency", currency.toUpperCase())
		.limit(1)
		.maybeSingle();
	if (error) throw new Error(`finance.wallets read failed: ${error.message}`);
	return (data as { id: string } | null)?.id ?? null;
}

// #region Charging
/** What `finance.place_wallet_order` answers with — and what a replayed key is re-read as. */
interface PlacedOrder {
	order_id: string;
	reference: string;
	charged_minor: number;
	currency: string;
	replayed: boolean;
	/** What the buyer was charged when they paid through a conversion (Decision #435); else absent. */
	charge_minor?: number;
	charge_currency?: string;
}

/**
 * The order an attempt key already placed, read as the caller, with what its conversion charged when
 * there was one. `null` when none — including when the key belongs to an order the caller cannot see,
 * which the payment function itself then refuses.
 */
async function placedOrderFor(key: string, accessToken: string): Promise<PlacedOrder | null> {
	const db = getUserClient(accessToken).schema("finance");
	const { data, error } = await db.from("orders").select("*").eq("idempotency_key", key)
		.maybeSingle();
	if (error) throw new Error(`finance.orders replay read failed: ${error.message}`);
	if (!data) return null;
	const row = data as {
		id: string;
		reference: string;
		charged_minor: number | string;
		currency: string;
		fx_conversion_id?: string | null;
	};
	const placed: PlacedOrder = {
		order_id: row.id,
		reference: row.reference,
		charged_minor: Number(row.charged_minor),
		currency: row.currency,
		replayed: true,
	};
	if (!row.fx_conversion_id) return placed;
	const conversion = await db.from("fx_conversions").select("*").eq("id", row.fx_conversion_id)
		.maybeSingle();
	if (conversion.error) {
		throw new Error(`finance.fx_conversions replay read failed: ${conversion.error.message}`);
	}
	const paid = conversion.data as { from_minor: number | string; from_currency: string } | null;
	return paid
		? {
			...placed,
			charge_minor: Number(paid.from_minor),
			charge_currency: String(paid.from_currency).trim(),
		}
		: placed;
}

/**
 * A completed wallet payment. The charge is stated in the currency the buyer's wallet actually moved —
 * their own when a conversion paid for it, else the listing's — never re-converted: a receipt quotes
 * what happened, not what it would cost today.
 */
function succeeded(placed: PlacedOrder): CheckoutResult {
	const charged = typeof placed.charge_minor === "number" && placed.charge_currency
		? moneyIn(placed.charge_minor, placed.charge_currency)
		: moneyIn(placed.charged_minor, placed.currency);
	return {
		status: "succeeded",
		orderId: placed.order_id,
		charged,
		nextActionUrl: null,
		message: placed.replayed
			? `This payment was already made — order ${placed.reference}.`
			: `Paid ${charged.display} from your Projective wallet.`,
		blockers: [],
		walletDelta: { ...charged, minor: -charged.minor, display: `-${charged.display}` },
		at: new Date().toISOString(),
	};
}

/** A promo code compared the way the database stores it: trimmed, upper-cased, absent when blank. */
function normaliseCode(code: string | null | undefined): string | null {
	const trimmed = code?.trim().toUpperCase() ?? "";
	return trimmed.length > 0 ? trimmed : null;
}

/** Whether the submitted owner is the account this request may spend from. */
function ownerMatches(input: CreateCheckout, owner: ResolvedOwner): boolean {
	if (input.ownerId !== owner.ownerId) return false;
	if (owner.isEntity) return input.ownerType === owner.ownerType;
	return input.ownerType === "user" || input.ownerType === "freelancer";
}

/** A refusal outcome carrying its blockers. */
function failed(message: string, blockers: CheckoutBlocker[], money: MoneyProjector): CheckoutResult {
	return {
		status: "failed",
		orderId: null,
		charged: money.derived(0),
		nextActionUrl: null,
		message: message.slice(0, 200),
		blockers: blockers.slice(0, 20),
		walletDelta: null,
		at: new Date().toISOString(),
	};
}
// #endregion
