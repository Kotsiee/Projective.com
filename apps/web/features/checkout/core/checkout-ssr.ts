import type { UserContext } from "@projective/types/auth";
import { EMPTY_ADDRESS } from "@projective/types/finance";
import { BasketBackendService } from "@server/services/finance/BasketBackendService.ts";
import { CheckoutBackendService } from "@server/services/finance/CheckoutBackendService.ts";
import { CardsBackendService } from "@server/services/finance/CardsBackendService.ts";
import { OrderBackendService } from "@server/services/finance/OrderBackendService.ts";
import { basketQueryFrom } from "@server/services/finance/basket-query.ts";
import type { ReadActor } from "@server/services/read-actor.ts";
import { defaultOwnerParam } from "./basket-model.ts";
import type {
	BasketBootstrap,
	BasketLists,
	BillingContext,
	BuyerDetails,
	CheckoutBootstrap,
	MonthlyInvoicing,
	OrderHistoryPage,
	OrderPage,
	SavedCard,
} from "../types/checkout-types.ts";

/**
 * checkout-ssr — the server-only bootstraps for the `/basket` + `/checkout` first paint.
 *
 * They call the fat services DIRECTLY (no HTTP hop), so the lane, the bands and the body all ship their
 * first byte already resolved against the acting account's basket; the islands then refine through the
 * thin `BasketService` / `CheckoutService`. Mirrors `wallet-ssr` / `catalogue-ssr`.
 *
 * Every resolver is ASYNC and takes the session's `ReadActor`: the fat services read the live
 * `finance.*` tables as the signed-in caller, so the identity is part of the question. Route handlers
 * and the `(dashboard)/_layout.tsx` slot resolvers await them before rendering. Never imported by an
 * island.
 */

/** Resolve the acting owner scope for a request: an explicit `?owner=`, else the active context's. */
export function resolveOwnerParam(context: UserContext, url: URL): string {
	return url.searchParams.get("owner") ?? defaultOwnerParam(context);
}

/**
 * Resolve the `/basket` bootstrap: the open basket, its siblings, and any attached promo.
 *
 * A failed read degrades to a coherent EMPTY basket rather than to nothing, so the route still paints a
 * complete surface with its empty state — a blank region would read as a broken page, and on a basket
 * that means "your items are gone".
 */
export async function resolveBasket(
	context: UserContext,
	url: URL,
	actor: ReadActor,
): Promise<BasketBootstrap> {
	const query = basketQueryFrom(url.searchParams, context);
	const owner = resolveOwnerParam(context, url);
	const res = await BasketBackendService.get(query, actor);
	if (!res.ok || !res.data) {
		const display = (url.searchParams.get("display") ?? "GBP").toUpperCase();
		return { basket: emptyBasket(display), baskets: [], promo: null, owner, display };
	}
	return {
		basket: res.data.basket,
		baskets: res.data.baskets,
		promo: res.data.promo,
		owner,
		display: res.data.basket.currency,
	};
}

/** Resolve just the account's basket list — the lane's switcher on a `/checkout` route. */
export async function resolveBasketSummaries(
	context: UserContext,
	url: URL,
	actor: ReadActor,
): Promise<BasketBootstrap["baskets"]> {
	const res = await BasketBackendService.list(basketQueryFrom(url.searchParams, context), actor);
	return res.ok && res.data ? res.data.baskets : [];
}

/**
 * Resolve the `/checkout` bootstrap: the whole session projection plus the account's baskets.
 *
 * A failed session degrades to an EMPTY projection carrying a single `empty` blocker, because the one
 * thing a checkout must never do is render a Pay control it cannot explain the state of.
 */
export async function resolveCheckoutSession(
	context: UserContext,
	url: URL,
	actor: ReadActor,
): Promise<CheckoutBootstrap> {
	const query = basketQueryFrom(url.searchParams, context);
	const owner = resolveOwnerParam(context, url);
	const [baskets, res] = await Promise.all([
		resolveBasketSummaries(context, url, actor),
		CheckoutBackendService.session(query, actor),
	]);
	if (!res.ok || !res.data) {
		const display = (url.searchParams.get("display") ?? "GBP").toUpperCase();
		return { session: emptySession(display), baskets, owner, display };
	}
	return { session: res.data.session, baskets, owner, display: res.data.session.currency };
}

/**
 * Resolve the basket lane's navigation model for the first paint.
 *
 * The entry the URL addresses comes from `?list=`, falling back to the basket the URL names, so the
 * lane paints its active row in the first byte rather than discovering it after hydration.
 *
 * A failed read degrades to an EMPTY model rather than to nothing: the lane still renders, with its
 * own empty state, instead of a blank column that reads as a broken page.
 */
export async function resolveBasketLists(
	context: UserContext,
	url: URL,
	actor: ReadActor,
): Promise<BasketLists> {
	const sp = url.searchParams;
	const activeId = sp.get("list") ?? sp.get("basketId") ?? sp.get("basket");
	const res = await BasketBackendService.lists(basketQueryFrom(sp, context), actor, activeId);
	if (!res.ok || !res.data) {
		const display = (sp.get("display") ?? "GBP").toUpperCase();
		return {
			lists: [],
			tickets: [],
			sessions: [],
			activeId: null,
			activeSubtotal: zero(display),
			activeCheckoutHref: "/checkout/details",
		};
	}
	return res.data.lists;
}

/**
 * Resolve the Details step's record: the buyer's saved details, the identities they may bill through,
 * and the monthly-invoicing offer.
 *
 * A failed read degrades to an EMPTY, NEVER-SAVED record. That is the safe direction by construction:
 * `buyerDetailsComplete` refuses a record with no `savedAt`, so a degraded read can only ever send a
 * buyer TO the form — never past it, which would deliver an order to details nobody confirmed.
 */
export async function resolveBuyerDetails(
	context: UserContext,
	url: URL,
	actor: ReadActor,
): Promise<{ buyer: BuyerDetails; billingContexts: BillingContext[]; invoicing: MonthlyInvoicing }> {
	const res = await CheckoutBackendService.details(basketQueryFrom(url.searchParams, context), actor);
	if (!res.ok || !res.data) {
		const display = (url.searchParams.get("display") ?? "GBP").toUpperCase();
		const session = emptySession(display);
		return { buyer: session.buyer, billingContexts: [], invoicing: session.invoicing };
	}
	return res.data;
}

/**
 * Resolve the confirmation step's order.
 *
 * `null` when the account has no order at all — which the route turns into a redirect back to the
 * basket, because a confirmation page with nothing to confirm has to invent something. It is
 * deliberately NOT a degraded empty order: an order shape filled with zeroes is a receipt, and a
 * receipt for a purchase that did not happen is the one thing this surface must never render.
 */
export async function resolveOrder(
	context: UserContext,
	url: URL,
	actor: ReadActor,
): Promise<OrderPage | null> {
	const sp = url.searchParams;
	const res = await OrderBackendService.get({
		...basketQueryFrom(sp, context),
		orderId: sp.get("order"),
	}, actor);
	return res.ok && res.data ? res.data.page : null;
}

/**
 * Resolve one page of the acting account's order history (`/checkout/orders`): `?owner=` as the basket
 * reads it, and at most one page boundary, `?after=` before `?before=`. `null` when the read failed,
 * which the page renders as its own unreachable state rather than as an empty history.
 */
export async function resolveOrderHistory(
	context: UserContext,
	url: URL,
	actor: ReadActor,
): Promise<OrderHistoryPage | null> {
	const sp = url.searchParams;
	const res = await OrderBackendService.history({
		...basketQueryFrom(sp, context),
		after: sp.get("after"),
		before: sp.get("before"),
	}, actor);
	return res.ok && res.data ? res.data.page : null;
}

/** Resolve the acting account's saved cards (the checkout's instrument picker). */
export async function resolveCards(
	context: UserContext,
	url: URL,
	actor: ReadActor,
): Promise<{ cards: SavedCard[]; defaultCardId: string | null }> {
	const res = await CardsBackendService.list(basketQueryFrom(url.searchParams, context), actor);
	return res.ok && res.data
		? { cards: res.data.cards, defaultCardId: res.data.defaultCardId }
		: { cards: [], defaultCardId: null };
}

// #region Degraded fallbacks (a coherent first paint, never a blank region)
/** A zero `MoneyView` in a currency — the only figure this module ever constructs. */
function zero(display: string): BasketBootstrap["basket"]["subtotal"] {
	return { minor: 0, currency: display, display: "—", origin: null };
}

/** An empty basket that renders as an empty basket, not as a broken page. */
function emptyBasket(display: string): BasketBootstrap["basket"] {
	const now = new Date(0).toISOString();
	return {
		id: "",
		ownerType: "user",
		ownerId: "",
		name: "Basket",
		isDefault: true,
		currency: display,
		items: [],
		groups: [],
		subtotal: zero(display),
		creatorDiscounts: zero(display),
		net: zero(display),
		clientFee: zero(display),
		total: zero(display),
		itemCount: 0,
		selectedCount: 0,
		savedForLaterCount: 0,
		unavailableCount: 0,
		createdAt: now,
		updatedAt: now,
	};
}

/**
 * An empty checkout projection.
 *
 * Every provider is omitted rather than fabricated as unavailable: the offer is the server's to state,
 * and inventing six refusals with invented reasons would be worse than an honest "nothing to pay for".
 * The single `empty` blocker is the true reason Pay is closed in this state.
 */
function emptySession(display: string): CheckoutBootstrap["session"] {
	return {
		basketId: "",
		owner: {
			ownerType: "user",
			ownerId: "",
			name: "Your account",
			handle: null,
			avatar: null,
			actingIsMember: true,
		},
		currency: display,
		// No lines means nothing was converted, so every FX field is `null` rather than a fabricated
		// rate — the same rule the populated projection follows.
		settlement: {
			currency: display,
			symbol: display,
			label: display,
			fxRate: null,
			fxBase: null,
			fxAsOf: null,
			rateLabel: null,
			asOfLabel: null,
			originCurrency: null,
			rates: [],
			stale: false,
			provider: null,
		},
		items: [],
		groups: [],
		preselect: { projectId: null, serviceId: null },
		provider: null,
		providers: [],
		wallet: { available: zero(display), shortfall: zero(display), covers: false },
		savedCards: [],
		defaultCardId: null,
		// Nothing to pay for, so nothing to add a card for; the populated projection states the truth.
		cardsConnected: false,
		promo: null,
		totals: {
			subtotal: zero(display),
			creatorDiscounts: zero(display),
			promoDiscount: zero(display),
			net: zero(display),
			clientFee: zero(display),
			clientFeeNote: null,
			taxes: zero(display),
			taxNote: null,
			processingContribution: zero(display),
			total: zero(display),
		},
		// Nothing to pay for, so there is no charge, listed total or currency choice to state.
		buyerCharge: null,
		cardCharge: null,
		cardRemainder: null,
		bankFirst: false,
		originTotals: null,
		payIn: null,
		requiresEmail: false,
		requiresSchedule: false,
		requiresStage: false,
		blockers: [{
			code: "empty",
			message: "There's nothing to pay for yet. Add something to your basket to continue.",
			itemId: null,
		}],
		// An EMPTY buyer record, not a fabricated one. `savedAt: null` is what makes
		// `buyerDetailsComplete` refuse it, so a degraded read can never accidentally authorise the
		// Details step's auto-skip — the failure mode would be a buyer sent past the form by an error.
		buyer: {
			contextId: "personal",
			contextKind: "personal",
			delivery: { firstName: "", lastName: "", email: "" },
			personal: { name: "", phone: "", email: "", address: { ...EMPTY_ADDRESS } },
			business: {
				companyName: "",
				registrationNumber: "",
				taxId: "",
				corporateEmail: "",
				phone: "",
				address: { ...EMPTY_ADDRESS },
				departmentId: null,
			},
			invoicing: {
				mode: "per_transaction",
				billingDay: 1,
				eligible: false,
				ineligibleReason: "Monthly invoicing is available to verified business accounts.",
				nextStatementLabel: null,
			},
			billingCurrency: display,
			savedAt: null,
		},
		// No identity is invented: the switcher renders nothing rather than offering an account the
		// degraded read cannot actually confirm the viewer has.
		billingContexts: [],
		invoicing: {
			mode: "per_transaction",
			billingDay: 1,
			eligible: false,
			ineligibleReason: "Monthly invoicing is available to verified business accounts.",
			nextStatementLabel: null,
		},
		processingOffer: {
			offered: false,
			optedIn: false,
			amount: zero(display),
			note: "No third-party gateway fee applies to this payment method.",
		},
		spendLimit: {
			applies: false,
			verdict: "allowed",
			reason: null,
			cap: zero(display),
			spent: zero(display),
			remaining: zero(display),
			periodLabel: null,
			gate: null,
			request: null,
			requestRef: null,
			approved: false,
		},
		businessAccount: null,
	};
}
// #endregion
