import {
	cardChargeFor,
	clientFeeNoteFor,
	DEFAULT_LOCALE,
	formatMoney,
	type FundingCharge,
	type MoneyView,
} from "@projective/types/finance";
import type { ReadActor } from "../read-actor.ts";
import type { FailureDetails } from "../ServiceResult.ts";
import { resolveOwner, walletBalances } from "./commerce-owner.ts";
import { checkoutFxQuoteOf, lockQuote, previewQuote, type QuoteLock } from "./fx-quotes.ts";
import { buyerDetailsFor } from "./live-buyer.ts";

/**
 * funding-charge — what funding a stage or a paid revision round charges its payer (Decision #436):
 * in their billing currency through a conversion quote when that differs from the project's, else the
 * whole hold: the price, any deadline bonus and the client's service fee (Decision #764). A card is never
 * charged less than the smallest card payment, so the charge also says what the card takes and what of it
 * stays in the wallet. A read prices it through the preview door and writes nothing; the payer's commit
 * locks the quote at the figure they confirmed (Decision #730). The payer, their billing currency and
 * their wallets are the checkout's own reads (`resolveOwner`, `buyerDetailsFor`, `walletBalances`), so
 * a funding and a checkout cannot disagree about who pays in what.
 */

// #region Shapes
/** What a funding holds in the project's currency, as the funding read summed it. */
export interface FundingHold {
	/** The whole hold: the price, any deadline bonus and the client's service fee. */
	minor: number;
	currency: string;
	/** The service fee inside {@link minor}. */
	clientFeeMinor: number;
}

/** What a funding pays for, and who pays for it. */
export interface FundingRequest {
	/** The project's payer: its client business, else the person who pays for it. */
	payer: { scope: "business" | "personal"; id: string };
	/** The whole hold in the project's currency, and the client's service fee inside it. */
	listed: FundingHold;
	refTable: "project_stages" | "tickets" | "revisions";
	refId: string;
	/** The currency the payer chose to pay in; absent, their billing currency. */
	payIn?: string | null;
	/** The paying wallet's balance in the project's currency, when the funding read already has it. */
	listedAvailableMinor?: number;
}

/**
 * What a funding commit locks (Decision #730): the funding it pays for, the converted charge the payer
 * confirmed, and which door executes the quote — `funding` (`finance.fund_with_conversion`, the wallet
 * route) or `escrow_lock` (settled by `finance.settle_card_payment`, the card route).
 */
export interface FundingLockRequest
	extends Omit<FundingRequest, "listed" | "payIn" | "listedAvailableMinor"> {
	/** The whole hold the quote converts to. */
	listed: Pick<FundingHold, "minor" | "currency"> & Partial<FundingHold>;
	confirmed: { minor: number; currency: string };
	purpose: "funding" | "escrow_lock";
	/** The card payment's attempt key, so a retried press finds the quote its payment is bound to. */
	attemptKey?: string;
}

/**
 * Every read {@link fundingChargeFor} makes and the lock {@link lockFundingQuote} takes; a test swaps
 * fakes in ({@link setFundingIoForTesting}).
 */
export interface FundingIo {
	resolveOwner: typeof resolveOwner;
	buyerDetailsFor: typeof buyerDetailsFor;
	walletBalances: typeof walletBalances;
	previewQuote: typeof previewQuote;
	lockQuote: typeof lockQuote;
}
// #endregion

const LIVE_IO: FundingIo = {
	resolveOwner,
	buyerDetailsFor,
	walletBalances,
	previewQuote,
	lockQuote,
};
let io: FundingIo = LIVE_IO;

/** Swap {@link fundingChargeFor}'s reads for a test; `undefined` restores the live ones. */
export function setFundingIoForTesting(next: Partial<FundingIo> | undefined): void {
	io = next ? { ...LIVE_IO, ...next } : LIVE_IO;
}

function exact(minor: number, currency: string): MoneyView {
	return { minor, currency, display: formatMoney(minor, currency, DEFAULT_LOCALE), origin: null };
}

/**
 * What a card is charged to cover `minor`, and the part above it that stays in the payer's wallet when
 * the smallest card payment is more (`finance.begin_card_payment`'s rule), in the charge's currency.
 */
function cardPart(
	minor: number,
	currency: string,
): Pick<FundingCharge, "cardCharge" | "cardRemainder"> {
	const card = cardChargeFor(minor, currency);
	return {
		cardCharge: exact(card, currency),
		cardRemainder: card > minor ? exact(card - minor, currency) : null,
	};
}

/** The service fee inside a hold, broken out beside the figure that includes it. */
function feePart(
	listed: FundingHold,
): Pick<FundingCharge, "clientFee" | "clientFeeNote"> {
	const order = listed.currency.toUpperCase();
	const fee = Math.max(0, listed.clientFeeMinor);
	return { clientFee: exact(fee, order), clientFeeNote: clientFeeNoteFor(fee, order) };
}

/**
 * A funding charged in the project's own currency: the whole hold, `availableMinor` the paying
 * wallet's balance in it, and whether that covers the amount (`walletCovers`, O·WP6). `billing` is the
 * payer's billing currency where it is known; `conversion` and `reason` say whether paying in it is on
 * offer, as {@link FundingCharge}'s `payIn` does.
 */
export function listedCharge(
	listed: FundingHold,
	availableMinor: number,
	billing: string = listed.currency,
	conversion = false,
	reason: string | null = null,
): FundingCharge {
	const order = listed.currency.toUpperCase();
	const amount = exact(listed.minor, order);
	return {
		charge: { ...amount, quote: null },
		listed: amount,
		...feePart(listed),
		...cardPart(amount.minor, order),
		payIn: { selected: order, billing: billing.toUpperCase(), order, conversion, reason },
		walletAvailableMinor: availableMinor,
		walletCovers: availableMinor >= amount.minor,
	};
}

/** The payer's account, as the checkout resolves it, or `null` when the actor may not pay for it. */
async function payerOwner(
	payer: FundingRequest["payer"],
	order: string,
	actor: ReadActor,
) {
	const owner = await io.resolveOwner({
		owner: payer.scope === "business" ? `business:${payer.id}` : "personal",
		display: order,
	}, actor);
	return owner && owner.ownerId === payer.id && owner.actingIsMember ? owner : null;
}

/**
 * The charge for one funding, for a read: it writes nothing (Decision #730). Paying in one's own
 * currency is offered only to the payer (a member who may spend from the client business, or the person
 * who pays for the project) when their billing currency differs from the project's and the preview door
 * prices it. The figure is `indicative` and the same for the wallet and the card route, since the
 * `funding` and `escrow_lock` quotes the commit locks price identically. Never throws: a failed read
 * answers the whole hold in the project's currency.
 */
export async function fundingChargeFor(
	request: FundingRequest,
	actor: ReadActor,
): Promise<FundingCharge> {
	const order = request.listed.currency.toUpperCase();
	const listed = exact(request.listed.minor, order);
	const inListed = (
		billing: string,
		conversion: boolean,
		reason: string | null,
		available: number,
	): FundingCharge => listedCharge(request.listed, available, billing, conversion, reason);
	const fallback = request.listedAvailableMinor ?? 0;

	try {
		const owner = await payerOwner(request.payer, order, actor);
		if (!owner) return inListed(order, false, null, fallback);
		const [details, wallets] = await Promise.all([
			io.buyerDetailsFor(owner, actor, order),
			io.walletBalances(owner, actor),
		]);
		const billing = details.billingCurrency.toUpperCase();
		const inOrder = request.listedAvailableMinor ?? wallets.get(order) ?? 0;
		if (billing === order || request.listed.minor <= 0) {
			return inListed(billing, false, null, inOrder);
		}

		const quoteRequest = {
			ownerType: owner.ownerType,
			ownerId: owner.ownerId,
			fromCurrency: billing,
			toCurrency: order,
			toMinor: request.listed.minor,
			refTable: request.refTable,
			refId: request.refId,
		};
		const preview = await io.previewQuote(actor, { ...quoteRequest, purpose: "funding" }, {
			reuse: false,
		});
		if (!preview.ok) return inListed(billing, false, preview.reason, inOrder);
		if ((request.payIn ?? billing).trim().toUpperCase() === order) {
			return inListed(billing, true, null, inOrder);
		}
		// Compared in the billing currency the charge is stated in, never against the project's.
		const available = wallets.get(billing) ?? 0;
		return {
			charge: {
				...exact(preview.quote.fromMinor, billing),
				quote: checkoutFxQuoteOf(preview.quote),
			},
			listed,
			...feePart(request.listed),
			...cardPart(preview.quote.fromMinor, billing),
			payIn: { selected: billing, billing, order, conversion: true, reason: null },
			walletAvailableMinor: available,
			walletCovers: available >= preview.quote.fromMinor,
		};
	} catch (error) {
		console.error("[funding-charge]", error instanceof Error ? error.message : error);
		return inListed(order, false, null, fallback);
	}
}

/** Why a funding commit could not pay in the payer's own currency, when the door says nothing. */
const CONVERSION_UNAVAILABLE =
	"Paying in your own currency isn't available for this right now. Review the figure, then try again.";

/**
 * Lock the quote a funding commit pays on, in the same request as the charge (Decision #730): the
 * payer's own (as {@link fundingChargeFor} resolves them), a new quote at exactly the figure they
 * confirmed, or with `attemptKey` the one the card payment begun under it is bound to. A figure that has
 * moved answers `changed` and writes nothing. Never throws.
 */
export async function lockFundingQuote(
	request: FundingLockRequest,
	actor: ReadActor,
): Promise<QuoteLock> {
	const order = request.listed.currency.toUpperCase();
	try {
		const owner = await payerOwner(request.payer, order, actor);
		if (!owner) return { ok: false, reason: CONVERSION_UNAVAILABLE };
		return await io.lockQuote(actor, {
			ownerType: owner.ownerType,
			ownerId: owner.ownerId,
			fromCurrency: request.confirmed.currency.toUpperCase(),
			toCurrency: order,
			toMinor: request.listed.minor,
			purpose: request.purpose,
			refTable: request.refTable,
			refId: request.refId,
		}, {
			reuse: false,
			expectedFromMinor: request.confirmed.minor,
			...(request.attemptKey ? { attemptKey: request.attemptKey } : {}),
		});
	} catch (error) {
		console.error("[funding-charge:lock]", error instanceof Error ? error.message : error);
		return { ok: false, reason: null };
	}
}

/**
 * A funding commit's refusal for a quote it could not lock: 409 `price_changed` naming the new charge
 * (`details.chargeMinor` / `chargeCurrency`), so the dialog restates it for a second press, or 409
 * `quote_unavailable` with the door's reason. `null` for a locked quote.
 */
export function fundingQuoteRefusal(
	lock: QuoteLock,
): { status: 409; message: string; details: FailureDetails } | null {
	if (lock.ok) return null;
	if (lock.changed) {
		const charge = exact(lock.changed.minor, lock.changed.currency.toUpperCase());
		return {
			status: 409,
			message:
				`The exchange rate moved: this now costs ${charge.display}. Review it, then press again.`,
			details: {
				reason: "price_changed",
				chargeMinor: charge.minor,
				chargeCurrency: charge.currency,
			},
		};
	}
	return {
		status: 409,
		message: lock.reason ?? CONVERSION_UNAVAILABLE,
		details: { reason: "quote_unavailable" },
	};
}
