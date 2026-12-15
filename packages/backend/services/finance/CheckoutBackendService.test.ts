import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import {
	availableProviders,
	type BasketItem,
	type BuyerDetails,
	type CardPaymentHandoff,
	type CheckoutResult,
	type CheckoutSessionContext,
	type CreateCheckout,
	formatMoney,
	type FxConversionQuote,
	type MoneyView,
	type SavedCard,
	type SpendLimitBlock,
} from "@projective/types/finance";
import { clientFeeFor } from "@projective/types/finance/fee";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import type { ReadActor } from "../read-actor.ts";
import {
	CheckoutBackendService,
	type CheckoutIo,
	payingWalletOf,
	scopedBuyerAllowed,
	scopedBuyerRefusal,
	setCheckoutIoForTesting,
	walletStandingOf,
} from "./CheckoutBackendService.ts";
import type { BasketQuery } from "./basket-query.ts";
import { type MoneyProjector, projectorFor } from "./commerce-money.ts";
import { payingWallets, type ResolvedOwner } from "./commerce-owner.ts";
import type { LockOptions, QuoteLock, QuotePreview, QuoteRequest } from "./fx-quotes.ts";
import { locksQuote, quoteRow, withStandInPostgrest } from "./fx-quotes.testing.ts";
import { type BasketView, PROMO_NOT_APPLICABLE, promoExcludedLine } from "./live-basket.ts";
import { PROCESSOR_ANSWERS } from "./PaymentBackendService.ts";
import { type CheckoutTax, type CheckoutTaxInput, NO_TAX } from "./checkout-tax.ts";
import { test } from "@projective/testing";
import process from "node:process";

/**
 * The checkout service: "wallet covers" counts only the wallet that pays (FCA N7), and a payment
 * refuses before any money is touched (audits/finance.md CO8) — the charge the buyer was shown, in the
 * listings' own currency, is what the price check compares (C8), a promo beside an escrow line never
 * reaches Stripe, an attempt key replays the order it placed, and a card id resolves only in the
 * owner's own list. `create` runs over faked reads and writes (`setCheckoutIoForTesting`), so every
 * money call is a spy.
 */

// #region Wallet fixtures
/** An owner holding GBP 50 and EUR 100, reading the checkout in EUR. */
const WALLETS = payingWallets([
	{ owner_type: "user", currency: "GBP", balance_cents: 5_000 },
	{ owner_type: "user", currency: "EUR", balance_cents: 10_000 },
], "user");

const MONEY = projectorFor("EUR", {
	base: "EUR",
	rates: { EUR: 1, GBP: 1.15 },
	asOf: "2026-10-31T00:00:00.000Z",
	provider: "seed",
	stale: false,
});

/** A charge in the listing's own currency, as `chargeFor` answers it. */
function gbp(minor: number): MoneyView {
	return { minor, currency: "GBP", display: formatMoney(minor, "GBP"), origin: null };
}

function walletRoute(charge: MoneyView | null) {
	return availableProviders({
		ownerType: "user",
		actingIsMember: true,
		wallet: payingWalletOf(WALLETS, charge),
		savedCards: [],
		kybStatus: null,
		verificationTier: null,
	}).find((entry) => entry.provider === "wallet");
}
// #endregion

// #region Wallet covers (N7)
test("a GBP 80 item is not offered the wallet: the GBP wallet holds 50, and the EUR 100 never counts", () => {
	const route = walletRoute(gbp(8_000));
	assertEquals(route?.available, false);
	assert(route?.reason?.includes("GBP wallet") && !route.reason.includes("€"));
	const standing = walletStandingOf(payingWalletOf(WALLETS, gbp(8_000)), WALLETS, MONEY);
	assertEquals(
		[
			standing.available.minor,
			standing.shortfall.minor,
			standing.shortfall.currency,
			standing.covers,
		],
		[5_000, 3_000, "GBP", false],
	);
});

test("a GBP 40 item is offered the wallet, and the standing covers it", () => {
	assertEquals(walletRoute(gbp(4_000))?.available, true);
	const standing = walletStandingOf(payingWalletOf(WALLETS, gbp(4_000)), WALLETS, MONEY);
	assertEquals([standing.available.currency, standing.shortfall.minor, standing.covers], [
		"GBP",
		0,
		true,
	]);
});

test("an item in a currency with no wallet has nothing to pay from", () => {
	assertEquals(payingWalletOf(WALLETS, { ...gbp(100), currency: "USD" })?.availableMinor, 0);
});

test("lines in two currencies have no paying wallet: refused, and never read as covering", () => {
	assertEquals(payingWalletOf(WALLETS, null), null);
	assertEquals(walletRoute(null)?.available, false);
	const standing = walletStandingOf(null, WALLETS, MONEY);
	assertEquals([standing.available.minor, standing.available.currency, standing.covers], [
		10_000,
		"EUR",
		false,
	]);
});
// #endregion

// #region Checkout fixtures
const OWNER = "6f1e3c2a-0d4b-4a8e-9c71-2b5d8e4f0a13";
const BASKET = "55ed9bd6-ec5d-4937-a473-6140d634d1e9";
const ACTOR: ReadActor = {
	userId: OWNER,
	contextId: OWNER,
	contextType: "personal",
	accessToken: "test-access-token",
};
const QUERY: BasketQuery = {};

/** A line as the test states it: an amount in the listing's own currency, and what kind it is. */
interface Line {
	id: string;
	minor: number;
	currency: string;
	kind?: BasketItem["itemType"];
	ticketId?: string;
	selected?: boolean;
	metadata?: Record<string, unknown>;
}

/** The facts one test's checkout reads; every money call it makes is recorded. */
interface World {
	lines: Line[];
	/** The code attached to the basket, as typed. */
	promoCode?: string | null;
	cards?: SavedCard[];
	/** The paying wallets' Available, per currency. */
	wallets?: Map<string, number>;
	/** The order an attempt key already placed. */
	prior?: {
		order_id: string;
		reference: string;
		charged_minor: number;
		currency: string;
		replayed: boolean;
	};
	chargeCard?: CheckoutIo["chargeCard"];
	/** The buyer's billing currency (default GBP). */
	billing?: string;
	/** What the preview door answers a read; absent, paying in the billing currency is not offered. */
	preview?: (request: QuoteRequest) => QuotePreview;
	/** What the lock answers a commit (Decision #730); absent, it refuses with no reason. */
	lock?: (request: QuoteRequest, options?: LockOptions) => QuoteLock;
	/** Leave the real quote doors in place, for a test that answers PostgREST itself (PRD-C31). */
	liveQuotes?: boolean;
	/** The account the basket is paid from (default the person's own). */
	ownerType?: ResolvedOwner["ownerType"];
	/** What checkout tax answers (Decision #490); absent, the switch is off. */
	tax?: (input: CheckoutTaxInput) => CheckoutTax;
}

/** What a test's checkout did: each read of the basket, each standing asked for, each money call. */
interface Spy {
	reads: number;
	standings: string[];
	charges: Parameters<CheckoutIo["chargeCard"]>[0][];
	orders: { door: string; args: Record<string, unknown> }[];
	/** Each read's preview: what it priced. A read never locks (Decision #730). */
	previews: QuoteRequest[];
	/** The paying wallet's Available each preview was offered a paid quote against. */
	available: (number | undefined)[];
	/** Each commit's lock, and what it was told the buyer confirmed. */
	locks: { request: QuoteRequest; options?: LockOptions }[];
	/** What each tax read was asked, and how many tax syncs ran after a commit. */
	taxInputs: CheckoutTaxInput[];
	taxSyncs: number;
}

/** USD per GBP, read at the moment each basket read is made — a test moves it to move the rate. */
let usdPerGbp = 1.25;

function projector(display: string): MoneyProjector {
	return projectorFor(display, {
		base: "GBP",
		rates: { GBP: 1, USD: usdPerGbp },
		asOf: "2026-10-31T00:00:00.000Z",
		provider: "seed",
		stale: false,
	});
}

function owner(display: string, ownerType: ResolvedOwner["ownerType"] = "user"): ResolvedOwner {
	return {
		key: "personal",
		ownerType,
		ownerId: OWNER,
		name: "Ada Lovelace",
		handle: null,
		avatar: null,
		actingIsMember: true,
		isMember: true,
		kybStatus: null,
		verificationTier: null,
		display,
		isEntity: false,
		invoicingMode: null,
		billingDay: null,
		billing: null,
		person: null,
		departments: [],
	};
}

/** A line read in `money`'s display currency, converted the way the basket read converts it. */
function itemOf(money: MoneyProjector, line: Line): BasketItem {
	const unitPrice = money.price(line.minor, line.currency);
	// Work is held in escrow and carries the client's service fee on its price; a product carries none.
	const held = line.ticketId || (line.kind ?? "digital_product") !== "digital_product";
	const clientFee = money.price(
		held ? clientFeeFor(line.minor, line.currency) : 0,
		line.currency,
	);
	return {
		id: line.id,
		basketId: BASKET,
		itemType: line.kind ?? "digital_product",
		itemId: line.id,
		stageId: line.ticketId ? "stg-design" : null,
		ticketId: line.ticketId ?? null,
		revisionId: null,
		title: line.ticketId ? "Logo ticket" : "Brush pack",
		subtitle: null,
		unitPrice,
		quantity: 1,
		discountCode: null,
		discountAmount: money.derived(0),
		lineTotal: money.derived(unitPrice.minor),
		clientFee,
		buyerTotal: money.derived(unitPrice.minor + clientFee.minor),
		isSelectedForCheckout: line.selected ?? true,
		savedForLater: false,
		destinationEmail: "ada@example.com",
		metadata: line.metadata ?? {},
		createdAt: "2026-10-30T09:00:00.000Z",
		updatedAt: "2026-10-30T09:00:00.000Z",
		thumbnail: null,
		sellerHandle: null,
		sellerName: null,
		href: null,
		originalPrice: null,
		licence: null,
		format: null,
		scheduledAt: null,
		scheduledLabel: null,
		timezone: null,
		stageLabel: null,
		seats: null,
		available: true,
		unavailableReason: null,
	};
}

/** `SAVE10` takes 10% off — except beside an escrow line, which no code discounts. */
function promoOf(code: string | null, lines: readonly BasketItem[], money: MoneyProjector) {
	if (!code) return null;
	if (promoExcludedLine(lines)) {
		return {
			code,
			label: code,
			valid: false,
			amount: money.derived(0),
			message: PROMO_NOT_APPLICABLE,
		};
	}
	const net = lines.reduce((sum, line) => sum + line.unitPrice.minor, 0);
	return {
		code,
		label: "Save 10%",
		valid: true,
		amount: money.derived(Math.round(net / 10)),
		message: null,
	};
}

const BUYER = {
	contextId: "personal",
	contextKind: "personal",
	delivery: { firstName: "Ada", lastName: "Lovelace", email: "ada@example.com" },
	personal: {
		name: "Ada Lovelace",
		email: "ada@example.com",
		address: { line1: "1 Analytical Way", city: "London", postcode: "N1 9GU", country: "GB" },
	},
	business: {},
	invoicing: {},
	billingCurrency: "GBP",
	savedAt: "2026-10-30T09:00:00.000Z",
} as unknown as BuyerDetails;

const ALLOWED: SpendLimitBlock = {
	applies: false,
	verdict: "allowed",
	reason: null,
	cap: null,
	spent: gbp(0),
	remaining: null,
	periodLabel: null,
	gate: null,
	request: null,
	requestRef: null,
	approved: false,
};

function card(id: string, over: Partial<SavedCard> = {}): SavedCard {
	return {
		id,
		ownerType: "user",
		ownerId: OWNER,
		paymentMethodId: null,
		stripePaymentMethodId: `pm_${id}`,
		brand: "visa",
		last4: "4242",
		expMonth: 12,
		expYear: 2030,
		cardholderName: null,
		binNumber: null,
		isBusinessCard: false,
		isDefault: true,
		createdByUserId: OWNER,
		createdAt: "2026-10-01T00:00:00.000Z",
		isExpired: false,
		...over,
	};
}

/** The card rails' hand-off for a charge: a PaymentIntent the browser confirms. */
function handoff(
	input: Parameters<CheckoutIo["chargeCard"]>[0],
): ServiceResult<CardPaymentHandoff> {
	return ok({
		paymentId: "0d6c1f9a-6a7e-4f3b-8a52-3b1f0e9c7d21",
		purpose: "wallet_topup",
		status: "requires_payment",
		lockStatus: "not_applicable",
		amount: {
			minor: input.amountMinor,
			currency: input.currency,
			display: formatMoney(input.amountMinor, input.currency),
			origin: null,
		},
		providerRef: "pi_test_checkout",
		clientSecret: "pi_test_checkout_secret_test",
		publishableKey: "pk_test_XXXX",
		mode: "test",
		replayed: false,
		confirmation: "collect",
	}, { status: 201 });
}

/**
 * The money switch on (`FINANCE_BACKEND_LIVE`, Supabase configured, not mocked) — a checkout pays only
 * where money may move (`money-gate.ts`); `money-gate.test.ts` proves it refuses where it may not.
 * Answers the function that puts the environment back.
 */
function moneySwitchOn(): () => void {
	const vars: Record<string, string | undefined> = {
		FINANCE_BACKEND_LIVE: "true",
		USE_MOCKS: "false",
		VITE_USE_MOCKS: undefined,
		SUPABASE_URL: process.env.SUPABASE_URL ?? "http://127.0.0.1:59999",
		SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY ?? "anon-key",
	};
	const prior = new Map(Object.keys(vars).map((key) => [key, process.env[key]]));
	const apply = (values: Iterable<[string, string | undefined]>) => {
		for (const [key, value] of values) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	};
	apply(Object.entries(vars));
	return () => apply(prior);
}

/** Run `run` against a checkout reading `world`, every read and write faked; the live I/O comes back after. */
async function withCheckout(world: World, run: (spy: Spy) => Promise<void>): Promise<void> {
	const restoreEnv = moneySwitchOn();
	const spy: Spy = {
		reads: 0,
		standings: [],
		charges: [],
		orders: [],
		previews: [],
		available: [],
		locks: [],
		taxInputs: [],
		taxSyncs: 0,
	};
	const buyer = { ...BUYER, billingCurrency: world.billing ?? "GBP" };
	setCheckoutIoForTesting({
		readBasket: (query) => {
			spy.reads++;
			const money = projector((query.display ?? "GBP").toUpperCase());
			const items = world.lines.map((line) => itemOf(money, line));
			const view = {
				owner: owner(money.display, world.ownerType),
				money,
				baskets: [],
				basket: { id: BASKET, items } as unknown as BasketView["basket"],
				promo: null,
				promoCode: world.promoCode ?? null,
				account: {} as BasketView["account"],
				resolvePromo: (code: string | null, lines: readonly BasketItem[]) =>
					Promise.resolve(promoOf(code, lines, money)),
				groupsFor: () => [],
			} as BasketView;
			return Promise.resolve({ ok: true as const, message: null, value: view });
		},
		listCards: () => Promise.resolve(world.cards ?? []),
		walletBalances: () =>
			Promise.resolve(world.wallets ?? new Map([["GBP", 100_000], ["USD", 100_000]])),
		onAccountStanding: (_owner, currency) => {
			spy.standings.push(currency);
			return Promise.resolve(null);
		},
		details: () => Promise.resolve({ buyer, billingContexts: [], invoicing: buyer.invoicing }),
		...(world.liveQuotes ? {} : {
			previewQuote: (_actor: ReadActor, request: QuoteRequest, options?: LockOptions) => {
				spy.previews.push(request);
				spy.available.push(options?.availableMinor);
				return Promise.resolve(world.preview?.(request) ?? { ok: false, reason: null });
			},
			lockQuote: (_actor: ReadActor, request: QuoteRequest, options?: LockOptions) => {
				spy.locks.push({ request, options });
				return Promise.resolve(world.lock?.(request, options) ?? { ok: false, reason: null });
			},
		}),
		spendLimit: () => Promise.resolve(ALLOWED),
		spendPosition: () => Promise.resolve({ spendLimit: ALLOWED, businessAccount: null }),
		placedOrder: () => Promise.resolve(world.prior ?? null),
		chargeCard: (input, actor) => {
			spy.charges.push(input);
			return world.chargeCard ? world.chargeCard(input, actor) : Promise.resolve(handoff(input));
		},
		placeOrder: (door, args) => {
			spy.orders.push({ door, args });
			return Promise.resolve({
				data: {
					order_id: "8a1d2c3b-4e5f-4a6b-9c7d-0e1f2a3b4c5d",
					reference: "PJ-1001",
					charged_minor: Number(args.p_expected_minor ?? args.p_amount),
					currency: String(args.p_currency),
					replayed: false,
				},
				error: null,
			});
		},
		processorConnected: () => true,
		checkoutTax: (input) => {
			spy.taxInputs.push(input);
			return Promise.resolve(world.tax?.(input) ?? NO_TAX);
		},
		syncTax: () => {
			spy.taxSyncs++;
			return Promise.resolve();
		},
	});
	try {
		await run(spy);
	} finally {
		setCheckoutIoForTesting(null);
		usdPerGbp = 1.25;
		restoreEnv();
	}
}

/** A charge for `world`'s lines, as a page that read them would send it. */
function payFor(world: World, over: Partial<CreateCheckout> = {}): CreateCheckout {
	return {
		basketId: BASKET,
		ownerType: "user",
		ownerId: OWNER,
		itemIds: world.lines.filter((line) => line.selected !== false).map((line) => line.id),
		provider: "wallet",
		cardId: null,
		promoCode: null,
		currency: "GBP",
		expectedCharge: null,
		processingContributionMinor: 0,
		idempotencyKey: "co_test_attempt_1",
		...over,
	};
}

async function sessionOf(): Promise<CheckoutSessionContext> {
	const read = await CheckoutBackendService.session(QUERY, ACTOR);
	assert(read.ok && read.data, read.message);
	return read.data.session;
}

async function create(
	input: CreateCheckout,
	dev: Parameters<typeof CheckoutBackendService.create>[3] = {},
): Promise<CheckoutResult> {
	const res = await CheckoutBackendService.create(input, QUERY, ACTOR, dev);
	assert(res.ok && res.data, res.message);
	return res.data.result;
}

const product = (id: string, minor: number, currency = "GBP"): Line => ({ id, minor, currency });
// #endregion

// #region The charge is what is checked (C8)
test("C8: a moved rate moves the display total, not the charge, and the charge the buyer saw still pays", async () => {
	const world: World = { lines: [product("line-usd", 5_000, "USD")] };
	await withCheckout(world, async (spy) => {
		const before = await sessionOf();
		assertEquals([
			before.buyerCharge?.minor,
			before.buyerCharge?.currency,
			before.buyerCharge?.quote,
			before.totals.total.minor,
		], [5_000, "USD", null, 4_000]);
		usdPerGbp = 1.4;
		const after = await sessionOf();
		assert(after.totals.total.minor !== before.totals.total.minor, "the display total moved");
		assertEquals(after.buyerCharge?.minor, before.buyerCharge?.minor);

		const result = await create(
			payFor(world, { expectedCharge: { minor: 5_000, currency: "USD" } }),
		);
		assertEquals(result.status, "succeeded");
		assertEquals(
			spy.orders.map(({ door, args }) => [door, args.p_currency, args.p_expected_minor]),
			[
				["place_wallet_order", "USD", 5_000],
			],
		);
	});
});

test("price_changed: a charge that moved since the buyer saw it is refused before any money call", async () => {
	const world: World = { lines: [product("line-usd", 5_500, "USD")] };
	await withCheckout(world, async (spy) => {
		const result = await create(
			payFor(world, { expectedCharge: { minor: 5_000, currency: "USD" } }),
		);
		assertEquals([result.status, result.blockers[0]?.code], ["failed", "price_changed"]);
		assertStringIncludes(result.message, formatMoney(5_500, "USD"));
		assertEquals([spy.orders.length, spy.charges.length], [0, 0]);
	});
});

test("price_changed: the same amount in another currency is not the charge the buyer saw", async () => {
	const world: World = { lines: [product("line-usd", 5_000, "USD")] };
	await withCheckout(world, async (spy) => {
		const result = await create(
			payFor(world, { expectedCharge: { minor: 5_000, currency: "GBP" } }),
		);
		assertEquals(result.blockers[0]?.code, "price_changed");
		assertEquals(spy.orders.length, 0);
	});
});

test("a page that sends no expected charge is told to reload, and is never charged", async () => {
	const world: World = { lines: [product("line-gbp", 4_000)] };
	await withCheckout(world, async (spy) => {
		const stale = payFor(world);
		delete stale.expectedCharge;
		const result = await create(stale);
		assertEquals([result.status, result.blockers[0]?.code], ["failed", "price_changed"]);
		assertStringIncludes(result.message, "Reload");
		assertEquals([spy.orders.length, spy.charges.length], [0, 0]);
	});
});

test("N23: the on-account standing is read in the charge's currency, never the display one", async () => {
	await withCheckout({ lines: [product("line-usd", 5_000, "USD")] }, async (spy) => {
		await sessionOf();
		assertEquals(spy.standings, ["USD"]);
	});
});
// #endregion

// #region Promo codes (CO8)
test("promo mismatch: a code that changed while the buyer paid is refused, never charged", async () => {
	const world: World = { lines: [product("line-gbp", 5_000)], promoCode: "SAVE10" };
	await withCheckout(world, async (spy) => {
		const session = await sessionOf();
		assertEquals([session.promo?.valid, session.buyerCharge?.minor], [true, 4_500]);
		const expectedCharge = { minor: 4_500, currency: "GBP" };

		const dropped = await create(payFor(world, { expectedCharge, promoCode: null }));
		assertEquals(dropped.blockers[0]?.code, "price_changed");
		assertStringIncludes(dropped.message, "promo code changed");
		assertEquals(spy.orders.length, 0);

		const applied = await create(payFor(world, { expectedCharge, promoCode: "save10" }));
		assertEquals(applied.status, "succeeded");
		assertEquals(spy.orders[0].args.p_promo_code, "SAVE10");
	});
});

// #region The service fee, the card minimum and Pay by Bank (Decision #764)
const ticketLine = (minor: number): Line => ({
	id: "line-ticket",
	minor,
	currency: "GBP",
	kind: "project_ticket",
	ticketId: "tkt-logo",
});

test("#764: the total holds the service fee, broken out with its rule, and it is what is charged", async () => {
	await withCheckout({ lines: [ticketLine(100_000)] }, async () => {
		const { totals, buyerCharge, originTotals } = await sessionOf();
		assertEquals([totals.clientFee.minor, totals.total.minor, buyerCharge?.minor], [
			3_500,
			103_500,
			103_500,
		]);
		// And in the currency the charge is made in, so the two can stand beside each other.
		assertEquals([originTotals?.clientFee.minor, originTotals?.clientFee.currency], [3_500, "GBP"]);
		assertEquals(totals.clientFeeNote, "3.5% of each stage's price, up to £50 a stage");
	});
	await withCheckout({ lines: [{ id: "l", minor: 100_000, currency: "GBP" }] }, async () => {
		const { totals } = await sessionOf();
		assertEquals([totals.clientFee.minor, totals.clientFeeNote, totals.total.minor], [
			0,
			null,
			100_000,
		]);
	});
});

test("#764: a £10 stage charges a card £20, and the order takes only its own £10.35", async () => {
	const world: World = { lines: [ticketLine(1_000)] };
	await withCheckout(world, async (spy) => {
		const session = await sessionOf();
		assertEquals([session.cardCharge?.minor, session.cardRemainder?.minor], [2_000, 965]);
		const result = await create(payFor(world, {
			provider: "card",
			expectedCharge: { minor: 1_035, currency: "GBP" },
		}));
		assertEquals(result.status, "requires_action");
		assertEquals(spy.charges.map((c) => [c.amountMinor, c.checkout?.expectedMinor]), [[
			2_000,
			1_035,
		]]);
		assertStringIncludes(result.message, "£9.65 of it stays in your Projective wallet");
	});
	await withCheckout({ lines: [ticketLine(5_000)] }, async () => {
		const session = await sessionOf();
		assertEquals([session.cardCharge?.minor, session.cardRemainder], [5_175, null]);
	});
});

test("#764: Pay by Bank is offered first on a person's order from £250", async () => {
	const first = async (world: World) => {
		let bankFirst = false;
		await withCheckout(world, async () => {
			bankFirst = (await sessionOf()).bankFirst;
		});
		return bankFirst;
	};
	assertEquals(await first({ lines: [ticketLine(24_000)] }), false);
	assertEquals(await first({ lines: [ticketLine(25_000)] }), true);
});
// #endregion

test("CO8: a promo beside a ticket line is refused before Stripe is touched", async () => {
	const world: World = {
		lines: [{
			id: "line-ticket",
			minor: 8_000,
			currency: "GBP",
			kind: "project_ticket",
			ticketId: "tkt-logo",
		}],
		promoCode: "SAVE10",
	};
	await withCheckout(world, async (spy) => {
		const session = await sessionOf();
		assertEquals(session.promo?.valid, false);
		assertEquals(session.blockers.map((b) => b.code), ["promo_not_applicable"]);

		const result = await create(payFor(world, {
			provider: "card",
			expectedCharge: { minor: 8_280, currency: "GBP" },
		}));
		assertEquals([result.status, result.blockers[0]?.code], ["failed", "promo_not_applicable"]);
		assertEquals(result.message, PROMO_NOT_APPLICABLE);
		assertEquals(spy.charges.length, 0, "the card was never charged");
		assertEquals(spy.orders.length, 0);
	});

	// The same ticket with no code on the basket does reach the card rails.
	const clean: World = { ...world, promoCode: null };
	await withCheckout(clean, async (spy) => {
		const result = await create(payFor(clean, {
			provider: "card",
			expectedCharge: { minor: 8_280, currency: "GBP" },
		}));
		assertEquals(result.status, "requires_action");
		assertEquals(spy.charges.length, 1);
	});
});

test("promoExcludedLine: tickets, revisions, seats and sessions take no code; products do; unselected lines don't count", () => {
	const money = projector("GBP");
	const line = (over: Partial<Line>) =>
		itemOf(money, { id: "l", minor: 1_000, currency: "GBP", ...over });
	assertEquals(promoExcludedLine([line({})]), null);
	for (
		const kind of [
			"paid_revision",
			"course_group_session",
			"service_session",
			"set_session",
		] as const
	) {
		assert(promoExcludedLine([line({}), line({ kind })]), kind);
	}
	assert(promoExcludedLine([line({ kind: "project_ticket", ticketId: "tkt-1" })]));
	assertEquals(promoExcludedLine([line({ kind: "service_session", selected: false })]), null);
});
// #endregion

// #region Attempt keys, cards and currencies
test("a prior key replays the order it placed, before anything is read or charged", async () => {
	const world: World = {
		lines: [product("line-gbp", 4_000)],
		prior: {
			order_id: "3c2b1a09-8f7e-4d6c-9b5a-4e3d2c1b0a99",
			reference: "PJ-2041",
			charged_minor: 4_000,
			currency: "GBP",
			replayed: true,
		},
	};
	await withCheckout(world, async (spy) => {
		const result = await create(payFor(world, { provider: "card", cardId: "card-a" }));
		assertEquals([result.status, result.orderId], [
			"succeeded",
			"3c2b1a09-8f7e-4d6c-9b5a-4e3d2c1b0a99",
		]);
		assertStringIncludes(result.message, "already made — order PJ-2041");
		assertEquals([spy.reads, spy.charges.length, spy.orders.length], [0, 0, 0]);
	});
});

test("card-id ownership: a card the owner does not hold is refused, never charged", async () => {
	const world: World = { lines: [product("line-gbp", 4_000)], cards: [card("card-a")] };
	await withCheckout(world, async (spy) => {
		const expectedCharge = { minor: 4_000, currency: "GBP" };
		const foreign = await create(
			payFor(world, { provider: "card", cardId: "card-of-someone-else", expectedCharge }),
		);
		assertEquals([foreign.status, foreign.blockers[0]?.code], ["failed", "no_provider"]);
		assertStringIncludes(foreign.message, "no longer on file");
		assertEquals(spy.charges.length, 0);

		const own = await create(payFor(world, { provider: "card", cardId: "card-a", expectedCharge }));
		assertEquals(own.status, "requires_action");
		assertEquals(spy.charges.map((charge) => [charge.savedCardRef, charge.amountMinor]), [[
			"pm_card-a",
			4_000,
		]]);
	});
});

test("lines in two currencies are refused by the session's blockers, before any route is tried", async () => {
	const world: World = { lines: [product("line-gbp", 4_000), product("line-usd", 5_000, "USD")] };
	await withCheckout(world, async (spy) => {
		const session = await sessionOf();
		assertEquals([session.buyerCharge, session.originTotals, session.payIn], [null, null, null]);
		assertEquals(session.blockers.map((b) => b.code), ["no_provider"]);
		assertStringIncludes(session.blockers[0].message, "mixes currencies");

		const result = await create(payFor(world, { provider: "card" }));
		assertStringIncludes(result.message, "mixes currencies");
		assertEquals([spy.charges.length, spy.orders.length], [0, 0]);
	});
});

test("a live card payment the rails could not resume is payment_in_progress, the code that keeps the key", async () => {
	const world: World = {
		lines: [product("line-gbp", 4_000)],
		chargeCard: () =>
			Promise.resolve(fail<CardPaymentHandoff>(409, {
				message:
					"A payment for these items is already in progress — finish it or wait for it to end",
				details: {
					reason: "payment_in_progress",
					paymentId: "b3c4d5e6-f7a8-4b9c-8d0e-1f2a3b4c5d6e",
				},
			})),
	};
	await withCheckout(world, async () => {
		const result = await create(
			payFor(world, { provider: "card", expectedCharge: { minor: 4_000, currency: "GBP" } }),
		);
		assertEquals([result.status, result.blockers.map((b) => b.code)], ["failed", [
			"payment_in_progress",
		]]);
	});
});
// #endregion

// #region The checkoutPayment simulation (CO29)
test("checkoutPayment: each processor answer replaces the card charge, and nothing reaches the rails", async () => {
	const world: World = { lines: [product("line-gbp", 4_000)], cards: [card("card-a")] };
	await withCheckout(world, async (spy) => {
		const byCard = payFor(world, {
			provider: "card",
			cardId: "card-a",
			expectedCharge: { minor: 4_000, currency: "GBP" },
		});
		const declined = await create(byCard, { payment: "declined" });
		assertEquals([declined.status, declined.message], ["failed", PROCESSOR_ANSWERS.declined]);
		const timeout = await create(byCard, { payment: "timeout" });
		assertEquals(timeout.message, PROCESSOR_ANSWERS.unreachable);
		const challenged = await create(byCard, { payment: "authenticate" });
		assertEquals([challenged.status, challenged.payment?.confirmation], [
			"requires_action",
			"authenticate",
		]);
		const unapplied = await create(byCard, { payment: "unapplied" });
		assertEquals(unapplied.status, "failed");
		assertStringIncludes(unapplied.message, "reached your Projective wallet");
		assertEquals(spy.charges.length, 0);
	});
});

test("checkoutPayment: the door's PC409s replace the wallet order; the processor's leave it alone", async () => {
	const world: World = { lines: [product("line-gbp", 4_000)] };
	await withCheckout(world, async (spy) => {
		const byWallet = payFor(world, { expectedCharge: { minor: 4_000, currency: "GBP" } });
		assertEquals(
			(await create(byWallet, { payment: "price_changed" })).blockers[0]?.code,
			"price_changed",
		);
		assertEquals(
			(await create(byWallet, { payment: "promo_exhausted" })).blockers[0]?.code,
			"promo_exhausted",
		);
		assertEquals(
			(await create(byWallet, { payment: "promo_already_used" })).blockers[0]?.code,
			"promo_already_used",
		);
		assertEquals(spy.orders.length, 0);
		// A card's answer has no card to answer for here: the real order is placed.
		assertEquals((await create(byWallet, { payment: "declined" })).status, "succeeded");
		assertEquals(spy.orders.length, 1);
	});
});

test("checkoutPayment: a simulation never hides a real refusal", async () => {
	const world: World = { lines: [product("line-gbp", 4_500)] };
	await withCheckout(world, async () => {
		const stale = payFor(world, {
			provider: "card",
			expectedCharge: { minor: 4_000, currency: "GBP" },
		});
		assertEquals((await create(stale, { payment: "declined" })).blockers[0]?.code, "price_changed");
	});
});
// #endregion

// #region Paying in one's own currency (Decision #435)
const QUOTE_ID = "7b4e2f10-9c3d-4a5b-8e6f-1a2b3c4d5e6f";

/** A GBP buyer's quote for a US$50.00 order at 1 GBP = 1.25 USD with a 2.5% conversion fee: £40.00 + £1.00. */
function usdQuote(over: Partial<FxConversionQuote> = {}): FxConversionQuote {
	return {
		id: QUOTE_ID,
		ownerType: "user",
		ownerId: OWNER,
		purpose: "checkout",
		refTable: "baskets",
		refId: BASKET,
		fromCurrency: "GBP",
		toCurrency: "USD",
		toMinor: 5_000,
		principalMinor: 4_000,
		spreadBp: 250,
		spreadMinor: 100,
		fromMinor: 4_100,
		fromRate: 1,
		toRate: 1.25,
		midRate: 1.25,
		rateAsOf: "2026-10-31T00:00:00.000Z",
		rateProvider: "seed",
		createdBy: OWNER,
		createdAt: "2026-11-16T10:00:00.000Z",
		expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
		consumedAt: null,
		...over,
	};
}

/**
 * A US$50.00 order: the preview prices it at £41.00 and writes nothing; the commit's lock locks it at
 * £41.00 only when that is the figure the buyer confirmed, as `finance.quote_fx_conversion` does.
 */
const usdOrder = (over: Partial<World> = {}): World => ({
	lines: [product("line-usd", 5_000, "USD")],
	preview: () => ({ ok: true, quote: { ...usdQuote(), id: null, createdAt: null } }),
	lock: (_request, options) =>
		options?.expectedFromMinor !== undefined && options.expectedFromMinor !== 4_100
			? { ok: false, reason: null, changed: { minor: 4_100, currency: "GBP" } }
			: { ok: true, quote: usdQuote(), paid: false },
	...over,
});

const IN_GBP = { expectedCharge: { minor: 4_100, currency: "GBP" } };

test("#435/#730: a GBP buyer reads the previewed charge in GBP beside the USD listing, and the read locks nothing", async () => {
	await withCheckout(usdOrder(), async (spy) => {
		const session = await sessionOf();
		assertEquals(
			[
				session.buyerCharge?.minor,
				session.buyerCharge?.currency,
				session.buyerCharge?.quote?.quoteId,
				session.buyerCharge?.quote?.indicative,
			],
			[4_100, "GBP", null, true],
		);
		assertEquals([session.originTotals?.currency, session.originTotals?.total.minor], [
			"USD",
			5_000,
		]);
		assertEquals(session.payIn, {
			selected: "GBP",
			billing: "GBP",
			order: "USD",
			conversion: true,
			reason: null,
		});
		assertEquals(session.buyerCharge?.quote?.rateLabel, "1 GBP = 1.25 USD");
		assertEquals(session.buyerCharge?.quote?.marginLabel, "2.5% conversion fee");
		assertEquals(session.buyerCharge?.quote?.margin.minor, 100);
		assertEquals(
			spy.previews.map((
				r,
			) => [r.fromCurrency, r.toCurrency, r.toMinor, r.purpose, r.refTable, r.refId]),
			[
				["GBP", "USD", 5_000, "checkout", "baskets", BASKET],
			],
		);
		assertEquals(spy.locks.length, 0, "a read never locks a quote (Decision #730)");
		assertEquals(spy.standings, ["GBP"], "the on-account standing is read in the currency charged");
	});
});

test("GET gate (PRD-C31): reading a checkout in the buyer's own currency locks no quote", async () => {
	await withCheckout(usdOrder({ liveQuotes: true }), async () => {
		const { value: session, calls } = await withStandInPostgrest(
			() => sessionOf(),
			quoteRow({
				owner_id: OWNER,
				purpose: "checkout",
				ref_table: "baskets",
				ref_id: BASKET,
				to_currency: "USD",
				to_minor: 5_000,
				principal_minor: 4_000,
				spread_minor: 100,
				from_minor: 4_100,
				to_rate: 1.25,
				mid_rate: 1.25,
				created_by: OWNER,
			}),
		);
		assertEquals(
			[session.buyerCharge?.minor, session.buyerCharge?.currency],
			[4_100, "GBP"],
			"the read priced the conversion",
		);
		assertEquals(calls.filter(locksQuote), [], "the read wrote no fx_quotes row");
	});
});

test("#435: ?pay_in= the order's currency charges the listing price, with the conversion still on offer", async () => {
	await withCheckout(usdOrder(), async () => {
		const read = await CheckoutBackendService.session({ payIn: "usd" }, ACTOR);
		assert(read.ok && read.data);
		const session = read.data.session;
		assertEquals([
			session.buyerCharge?.minor,
			session.buyerCharge?.currency,
			session.buyerCharge?.quote,
		], [
			5_000,
			"USD",
			null,
		]);
		assertEquals([session.payIn?.selected, session.payIn?.conversion], ["USD", true]);
	});
});

test("#435: a refused preview leaves the order's currency, with the door's reason or none", async () => {
	const stale = "Today's exchange rate isn't in yet.";
	await withCheckout(usdOrder({ preview: () => ({ ok: false, reason: stale }) }), async () => {
		const session = await sessionOf();
		assertEquals([session.buyerCharge?.currency, session.buyerCharge?.quote], ["USD", null]);
		assertEquals([session.payIn?.conversion, session.payIn?.reason], [false, stale]);
	});
	await withCheckout(usdOrder({ preview: undefined }), async () => {
		const session = await sessionOf();
		assertEquals([session.payIn?.conversion, session.payIn?.reason], [false, null]);
	});
});

test("#435: a same-currency order prices and locks nothing", async () => {
	const world = usdOrder({ lines: [product("line-gbp", 4_000)] });
	await withCheckout(world, async (spy) => {
		const session = await sessionOf();
		assertEquals([session.buyerCharge?.currency, session.buyerCharge?.quote], ["GBP", null]);
		assertEquals(session.payIn?.conversion, false);
		const result = await create(
			payFor(world, { expectedCharge: { minor: 4_000, currency: "GBP" } }),
		);
		assertEquals(result.status, "succeeded");
		assertEquals([spy.previews.length, spy.locks.length], [0, 0]);
	});
});

test("#730: the wallet commit locks the quote at the confirmed figure, and the order is held to its USD total", async () => {
	const world = usdOrder();
	await withCheckout(world, async (spy) => {
		const result = await create(payFor(world, IN_GBP));
		assertEquals(result.status, "succeeded");
		assertEquals(
			spy.locks.map(({ request, options }) => [
				request.fromCurrency,
				request.toCurrency,
				request.toMinor,
				request.purpose,
				request.refId,
				options?.expectedFromMinor,
			]),
			[["GBP", "USD", 5_000, "checkout", BASKET, 4_100]],
		);
		assertEquals(
			spy.orders.map((
				{ door, args },
			) => [door, args.p_currency, args.p_expected_minor, args.p_fx_quote_id]),
			[["place_wallet_order", "USD", 5_000, QUOTE_ID]],
		);
	});
});

test("#730: the card commit locks the quote, charges the GBP figure and binds the quote to the order", async () => {
	const world = usdOrder({ cards: [card("card-a")] });
	await withCheckout(world, async (spy) => {
		const result = await create(payFor(world, { provider: "card", cardId: "card-a", ...IN_GBP }));
		assertEquals(result.status, "requires_action");
		assertEquals(spy.locks.length, 1);
		assertEquals(
			spy.charges.map((
				c,
			) => [c.amountMinor, c.currency, c.checkout?.currency, c.checkout?.fxQuoteId]),
			[[4_100, "GBP", "USD", QUOTE_ID]],
		);
	});
});

test("#730: a rate that moved since the page is price_changed naming the new figure, and nothing is charged", async () => {
	const world = usdOrder({
		cards: [card("card-a")],
		lock: () => ({ ok: false, reason: null, changed: { minor: 4_100, currency: "GBP" } }),
	});
	await withCheckout(world, async (spy) => {
		for (const pay of [IN_GBP, { provider: "card" as const, cardId: "card-a", ...IN_GBP }]) {
			const result = await create(payFor(world, pay));
			assertEquals([result.status, result.blockers.map((b) => b.code)], ["failed", [
				"price_changed",
			]]);
			assertStringIncludes(result.message, "41.00");
		}
		assertEquals([spy.orders.length, spy.charges.length], [0, 0]);
	});
});

test("#730: a lock the door refuses says why; a conversion no longer offered names the order's own total", async () => {
	const cases = [
		["Today's rate isn't in yet.", "quote_expired", "isn't in yet"],
		[null, "price_changed", formatMoney(5_000, "USD")],
	] as const;
	for (const [reason, code, said] of cases) {
		const world = usdOrder({ lock: () => ({ ok: false, reason }) });
		await withCheckout(world, async (spy) => {
			const result = await create(payFor(world, IN_GBP));
			assertEquals([result.status, result.blockers.map((b) => b.code)], ["failed", [code]]);
			assertStringIncludes(result.message, said);
			assertEquals([spy.orders.length, spy.charges.length], [0, 0]);
		});
	}
});

test("#436: a quote a card payment already paid on is honoured past its window from the wallet", async () => {
	const past = new Date(Date.now() - 60 * 60 * 1000).toISOString();
	const world = usdOrder({
		lock: () => ({ ok: true, quote: usdQuote({ expiresAt: past }), paid: true }),
	});
	await withCheckout(world, async (spy) => {
		const result = await create(payFor(world, IN_GBP));
		assertEquals(result.status, "succeeded");
		assertEquals(
			spy.orders.map(({ door, args }) => [door, args.p_expected_minor, args.p_fx_quote_id]),
			[["place_wallet_order", 5_000, QUOTE_ID]],
		);
	});
});

test("#436: the read and the commit offer a paid quote only against the paying wallet's Available", async () => {
	const world = usdOrder({ wallets: new Map([["GBP", 4_100], ["USD", 0]]) });
	await withCheckout(world, async (spy) => {
		await sessionOf();
		assertEquals(spy.available, [4_100]);
		await create(payFor(world, IN_GBP));
		assertEquals(spy.locks.map((l) => l.options?.availableMinor), [4_100]);
	});
});

test("#436: a paid quote never starts a second card payment", async () => {
	const past = new Date(Date.now() - 60 * 60 * 1000).toISOString();
	const paid = {
		lock: (): QuoteLock => ({ ok: true, quote: usdQuote({ expiresAt: past }), paid: true }),
		cards: [card("card-a")],
	};
	const pay = { provider: "card" as const, cardId: "card-a", ...IN_GBP };
	const held = usdOrder(paid);
	await withCheckout(held, async (spy) => {
		const result = await create(payFor(held, pay));
		assertEquals([result.status, result.blockers.map((b) => b.code)], ["failed", ["no_provider"]]);
		assertEquals(result.message.includes("already in your Projective wallet"), true);
		assertEquals(spy.charges.length, 0);
	});
	const spent = usdOrder({ ...paid, wallets: new Map([["GBP", 4_000], ["USD", 0]]) });
	await withCheckout(spent, async (spy) => {
		const result = await create(payFor(spent, pay));
		assertEquals(result.blockers.map((b) => b.code), ["quote_expired"]);
		assertEquals(spy.charges.length, 0);
	});
});

test("#435: a confirmed figure in the order's own currency pays the listing, and no quote is locked", async () => {
	const world = usdOrder();
	await withCheckout(world, async (spy) => {
		const result = await create(
			payFor(world, { expectedCharge: { minor: 5_000, currency: "USD" } }),
		);
		assertEquals(result.status, "succeeded");
		assertEquals(spy.locks.length, 0);
		assertEquals(
			spy.orders.map(({ door, args }) => [door, args.p_currency, args.p_fx_quote_id ?? null]),
			[["place_wallet_order", "USD", null]],
		);
	});
});
// #endregion

// #region One-Offs and Tasks (Decision #457)
const oneOff = (over: Partial<Line> = {}): Line => ({
	id: "line-one-off",
	minor: 40_000,
	currency: "GBP",
	kind: "one_off_service",
	metadata: { requirements: "A landing page for the launch.", fundingScope: "first_stage" },
	...over,
});

test("a One-Off carrying its brief is paid from the wallet: the order door re-prices its unit", async () => {
	const world: World = { lines: [oneOff()] };
	await withCheckout(world, async (spy) => {
		const session = await sessionOf();
		assertEquals(session.blockers, []);
		const result = await create(
			payFor(world, { expectedCharge: { minor: 41_400, currency: "GBP" } }),
		);
		assertEquals(result.status, "succeeded");
		assertEquals(
			spy.orders.map((
				{ door, args },
			) => [door, (args.p_units as Record<string, number>)["line-one-off"]]),
			[["place_wallet_order", 40_000]],
		);
	});
});

test("a One-Off or Task with no brief is not refused as unpayable: it is sent back to its listing", async () => {
	for (const kind of ["one_off_service", "single_service_task"] as const) {
		const world: World = { lines: [oneOff({ kind, metadata: { requirements: "   " } })] };
		await withCheckout(world, async (spy) => {
			const session = await sessionOf();
			assertEquals(session.blockers.map((b) => b.code), ["no_provider"]);
			assertStringIncludes(session.blockers[0].message, "Reopen Brush pack from its listing");
			const result = await create(
				payFor(world, { expectedCharge: { minor: 41_400, currency: "GBP" } }),
			);
			assertEquals([result.status, spy.orders.length, spy.charges.length], ["failed", 0, 0]);
		});
	}
});

test("a business account pays a One-Off or Task from its wallet: no blocker, the order door re-prices it (Decision #751)", async () => {
	for (const kind of ["one_off_service", "single_service_task"] as const) {
		const world: World = { lines: [oneOff({ kind })], ownerType: "business" };
		await withCheckout(world, async (spy) => {
			const session = await sessionOf();
			assertEquals(session.blockers, []);
			const result = await create(
				payFor(world, { expectedCharge: { minor: 41_400, currency: "GBP" } }),
			);
			assertEquals(result.status, "succeeded");
			assertEquals(
				spy.orders.map((
					{ door, args },
				) => [door, (args.p_units as Record<string, number>)["line-one-off"]]),
				[["place_wallet_order", 40_000]],
			);
		});
	}
});

test("a team or enterprise account is told before Pay that a One-Off is bought from a personal or business account", async () => {
	for (const ownerType of ["team", "enterprise"] as const) {
		const world: World = { lines: [oneOff()], ownerType };
		await withCheckout(world, async (spy) => {
			const session = await sessionOf();
			const blocker = session.blockers.find((b) => b.itemId === "line-one-off");
			assertEquals(blocker?.code, "no_provider");
			assertEquals(blocker?.message, scopedBuyerRefusal("Brush pack"));
			const result = await create(
				payFor(world, { expectedCharge: { minor: 41_400, currency: "GBP" } }),
			);
			assertEquals([result.status, spy.orders.length, spy.charges.length], ["failed", 0, 0]);
		});
	}
});

test("scopedBuyerAllowed: a person or a business buys a One-Off or Task, a team or an enterprise does not", () => {
	assertEquals(
		(["user", "freelancer", "business", "team", "enterprise"] as const).map(scopedBuyerAllowed),
		[true, true, true, false, false],
	);
	assertStringIncludes(
		scopedBuyerRefusal("Logo sprint"),
		"Logo sprint can only be bought from a personal or business account",
	);
});

test("no promo code applies beside a One-Off: it is an escrow line", async () => {
	const world: World = { lines: [oneOff(), product("line-gbp", 4_000)], promoCode: "SAVE10" };
	await withCheckout(world, async () => {
		const session = await sessionOf();
		assertEquals(session.blockers.map((b) => b.code), ["promo_not_applicable"]);
	});
});
// #endregion

// #region Tax at checkout (CK4, Decision #490)
/** Stripe Tax's answer for a GB consumer: 20% VAT on every line, recorded as `taxcalc_test_gb`. */
function gbVat(input: CheckoutTaxInput): CheckoutTax {
	const lines = Object.fromEntries(input.lines.map((line) => {
		const amount = line.unitPrice.minor;
		return [line.id, { amount, tax: amount / 5 }];
	}));
	const taxMinor = Object.values(lines).reduce((sum, line) => sum + line.tax, 0);
	return {
		quote: {
			calculationRef: "taxcalc_test_gb",
			currency: input.currency,
			taxMinor,
			taxableMinor: taxMinor * 5,
			lines,
			jurisdiction: "United Kingdom VAT 20%",
			reverseCharge: false,
			buyerTaxId: null,
			expiresAt: "2027-02-20T00:00:00.000Z",
		},
		note: "United Kingdom VAT 20%",
	};
}

test("CK4: switched off, the session and the wallet order are today's: no tax, no note, no calculation", async () => {
	const world: World = { lines: [product("line-gbp", 1_000)] };
	await withCheckout(world, async (spy) => {
		const session = await sessionOf();
		assertEquals(
			[
				session.totals.taxes.minor,
				session.totals.taxNote,
				session.buyerCharge?.minor,
				session.totals.total.minor,
			],
			[0, null, 1_000, 1_000],
		);
		const result = await create(
			payFor(world, { expectedCharge: { minor: 1_000, currency: "GBP" } }),
		);
		assertEquals(result.status, "succeeded");
		assertEquals(
			spy.orders.map(({ args }) => ["p_tax_calculation_ref" in args, args.p_expected_minor]),
			[[false, 1_000]],
		);
		assertEquals(spy.taxSyncs, 0);
	});
});

test("CK4: a GB consumer buying a digital product, switched on, sees the tax line and pays net + tax", async () => {
	const world: World = { lines: [product("line-gbp", 1_000)], tax: gbVat };
	await withCheckout(world, async (spy) => {
		const session = await sessionOf();
		assertEquals(
			[
				session.totals.taxes.minor,
				session.totals.taxNote,
				session.buyerCharge?.minor,
				session.totals.total.minor,
			],
			[200, "United Kingdom VAT 20%", 1_200, 1_200],
		);
		assertEquals(spy.taxInputs[0].currency, "GBP");
		assertEquals(spy.taxInputs[0].buyer.personal.address.country, "GB");

		const result = await create(
			payFor(world, { expectedCharge: { minor: 1_200, currency: "GBP" } }),
		);
		assertEquals(result.status, "succeeded");
		assertEquals(
			spy.orders.map(({ door, args }) => [door, args.p_expected_minor, args.p_tax_calculation_ref]),
			[["place_wallet_order", 1_200, "taxcalc_test_gb"]],
		);
		assertEquals(spy.taxSyncs, 1);
	});
});

test("CK4: the charge the buyer saw without the tax is price_changed once the tax applies", async () => {
	const world: World = { lines: [product("line-gbp", 1_000)], tax: gbVat };
	await withCheckout(world, async (spy) => {
		const result = await create(
			payFor(world, { expectedCharge: { minor: 1_000, currency: "GBP" } }),
		);
		assertEquals(result.blockers.map((b) => b.code), ["price_changed"]);
		assertEquals(spy.orders.length, 0);
	});
});

test("CK4: a card payment charges net + tax and carries the calculation to the webhook's placement", async () => {
	const world: World = { lines: [product("line-gbp", 1_000)], tax: gbVat };
	await withCheckout(world, async (spy) => {
		const result = await create(payFor(world, {
			provider: "card",
			expectedCharge: { minor: 1_200, currency: "GBP" },
		}));
		assertEquals(result.status, "requires_action");
		assertEquals(
			// The card is charged the £20 minimum (#764); the order takes its net and tax from it.
			spy.charges.map((
				c,
			) => [c.amountMinor, c.checkout?.expectedMinor, c.checkout?.taxCalculationRef]),
			[[2_000, 1_200, "taxcalc_test_gb"]],
		);
	});
});
// #endregion
