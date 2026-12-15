import { assertEquals } from "@std/assert";
import type { BuyerDetails, FxConversionQuote } from "@projective/types/finance";
import type { ResolvedOwner } from "./commerce-owner.ts";
import type {
	LockOptions,
	PricedQuote,
	QuoteLock,
	QuotePreview,
	QuoteRequest,
} from "./fx-quotes.ts";
import {
	fundingChargeFor,
	type FundingLockRequest,
	fundingQuoteRefusal,
	type FundingRequest,
	lockFundingQuote,
	setFundingIoForTesting,
} from "./funding-charge.ts";
import { test } from "@projective/testing";

const PAYER = "6ce1906f-caab-4708-a19e-df3d8960666e";
const STAGE = "0f0e0d0c-0b0a-4908-8706-050403020100";
const ACTOR = {
	userId: PAYER,
	accessToken: "token",
	contextId: PAYER,
	contextType: "personal" as const,
};

function quote(id: string, over: Partial<FxConversionQuote> = {}): FxConversionQuote {
	return {
		id,
		ownerType: "user",
		ownerId: PAYER,
		purpose: "funding",
		refTable: "project_stages",
		refId: STAGE,
		fromCurrency: "GBP",
		toCurrency: "EUR",
		toMinor: 9_000,
		principalMinor: 7_692,
		spreadBp: 150,
		spreadMinor: 115,
		fromMinor: 7_807,
		fromRate: 1,
		toRate: 1.17,
		midRate: 1.17,
		rateAsOf: "2026-11-17T00:00:00.000Z",
		rateProvider: "probe",
		createdBy: PAYER,
		createdAt: "2026-11-17T10:00:00.000Z",
		expiresAt: "2026-11-17T10:30:00.000Z",
		consumedAt: null,
		...over,
	};
}

const LOCKED = "7b4e2f10-9c3d-4a5b-8e6f-1a2b3c4d5e6f";

/** A preview's figures: a quote no row backs. */
function priced(over: Partial<FxConversionQuote> = {}): PricedQuote {
	return { ...quote(LOCKED, over), id: null, createdAt: null };
}

/** A €86.96 stage: its 3.5% service fee is €3.04 (truncated), so the whole hold is €90.00. */
const HOLD = { minor: 9_000, currency: "EUR", clientFeeMinor: 304 };

interface World {
	owner?: Partial<ResolvedOwner> | null;
	billing?: string;
	wallets?: Map<string, number>;
	preview?: (request: QuoteRequest) => QuotePreview;
	lock?: (request: QuoteRequest, options?: LockOptions) => QuoteLock;
}

interface Calls {
	previews: { request: QuoteRequest; options?: LockOptions }[];
	locks: { request: QuoteRequest; options?: LockOptions }[];
}

/** Run `body` against fake reads and doors, recording every preview and every lock. */
async function inWorld<T>(world: World, body: () => Promise<T>): Promise<T & Calls> {
	const calls: Calls = { previews: [], locks: [] };
	setFundingIoForTesting({
		resolveOwner: () =>
			Promise.resolve(
				world.owner === null ? null : {
					key: "personal",
					ownerType: "user",
					ownerId: PAYER,
					actingIsMember: true,
					isEntity: false,
					...world.owner,
				} as ResolvedOwner,
			),
		buyerDetailsFor: () =>
			Promise.resolve({ billingCurrency: world.billing ?? "GBP" } as BuyerDetails),
		walletBalances: () =>
			Promise.resolve(world.wallets ?? new Map([["GBP", 10_000], ["EUR", 2_000]])),
		previewQuote: (_actor, request, options) => {
			calls.previews.push({ request, options });
			return Promise.resolve(
				world.preview?.(request) ?? { ok: true, quote: priced({ purpose: request.purpose }) },
			);
		},
		lockQuote: (_actor, request, options) => {
			calls.locks.push({ request, options });
			return Promise.resolve(
				world.lock?.(request, options) ??
					{ ok: true, quote: quote(LOCKED, { purpose: request.purpose }), paid: false },
			);
		},
	});
	try {
		return { ...(await body()), ...calls };
	} finally {
		setFundingIoForTesting(undefined);
	}
}

function chargeIn(world: World, request: Partial<FundingRequest> = {}) {
	return inWorld(world, async () => ({
		funding: await fundingChargeFor({
			payer: { scope: "personal", id: PAYER },
			listed: HOLD,
			refTable: "project_stages",
			refId: STAGE,
			listedAvailableMinor: 2_000,
			...request,
		}, ACTOR),
	}));
}

function lockIn(world: World, request: Partial<FundingLockRequest> = {}) {
	return inWorld(world, async () => ({
		lock: await lockFundingQuote({
			payer: { scope: "personal", id: PAYER },
			listed: { minor: 9_000, currency: "EUR" },
			refTable: "project_stages",
			refId: STAGE,
			confirmed: { minor: 7_807, currency: "gbp" },
			purpose: "funding",
			...request,
		}, ACTOR),
	}));
}

test("#436/#730: a GBP payer funding a EUR stage reads its charge in GBP through the preview, locking nothing", async () => {
	const { funding, previews, locks } = await chargeIn({});
	assertEquals([funding.charge.minor, funding.charge.currency], [7_807, "GBP"]);
	assertEquals([funding.charge.quote?.quoteId, funding.charge.quote?.indicative], [null, true]);
	assertEquals([funding.listed.minor, funding.listed.currency], [9_000, "EUR"]);
	assertEquals(funding.payIn, {
		selected: "GBP",
		billing: "GBP",
		order: "EUR",
		conversion: true,
		reason: null,
	});
	assertEquals(funding.walletAvailableMinor, 10_000);
	assertEquals(previews.map((p) => [p.request.purpose, p.request.refTable, p.options?.reuse]), [
		["funding", "project_stages", false],
	]);
	assertEquals(locks.length, 0);
});

test("#436: a payer in the stage's own currency is charged its amount and nothing is priced", async () => {
	const { funding, previews, locks } = await chargeIn({ billing: "EUR" });
	assertEquals([funding.charge.minor, funding.charge.currency, funding.charge.quote], [
		9_000,
		"EUR",
		null,
	]);
	assertEquals([funding.payIn.conversion, funding.walletAvailableMinor], [false, 2_000]);
	assertEquals([previews.length, locks.length], [0, 0]);
});

test("O·WP6 L-20: whether the wallet covers the charge is judged in the charge's own currency", async () => {
	// A GBP charge of 7,807 against the GBP Available, whatever the EUR wallet holds.
	assertEquals((await chargeIn({})).funding.walletCovers, true);
	const short = await chargeIn({ wallets: new Map([["GBP", 7_806], ["EUR", 50_000]]) });
	assertEquals([short.funding.walletAvailableMinor, short.funding.walletCovers], [7_806, false]);
	// In the stage's own currency: the EUR Available against the EUR amount.
	assertEquals((await chargeIn({ billing: "EUR" })).funding.walletCovers, false);
	assertEquals(
		(await chargeIn({ billing: "EUR" }, { listedAvailableMinor: 9_000 })).funding.walletCovers,
		true,
	);
	// Paying in the stage's currency instead is judged against that wallet, not the billing one.
	assertEquals((await chargeIn({}, { payIn: "eur" })).funding.walletCovers, false);
});

test("O·WP6 L-20: a paid revision's quote decides walletCovers in the charge's currency", async () => {
	// As RevisionPurchaseBackendService.quote asks it: a round, with no Available read beforehand.
	const round = { refTable: "revisions" as const, listedAvailableMinor: undefined };
	const inGbp = (gbp: number, eur = 0) =>
		chargeIn({ wallets: new Map([["GBP", gbp], ["EUR", eur]]) }, round);
	assertEquals((await inGbp(7_807)).funding.walletCovers, true);
	assertEquals((await inGbp(7_806)).funding.walletCovers, false);
	// The EUR wallet covers the €90.00 round in its own currency, but the charge is £78.07.
	const mixed = await inGbp(7_806, 50_000);
	assertEquals(
		[mixed.funding.charge.currency, mixed.funding.walletAvailableMinor, mixed.funding.walletCovers],
		["GBP", 7_806, false],
	);
	// A payer billed in the round's own currency is judged against that wallet.
	const eur = (minor: number) =>
		chargeIn({ billing: "EUR", wallets: new Map([["EUR", minor]]) }, round);
	assertEquals((await eur(9_000)).funding.walletCovers, true);
	assertEquals((await eur(8_999)).funding.walletCovers, false);
	// A caller who may not pay for the round reads no wallet, so the wallet is never offered.
	assertEquals((await chargeIn({ owner: null }, round)).funding.walletCovers, false);
});

test("#436: paying in the stage's currency instead keeps the conversion on offer", async () => {
	const { funding, previews, locks } = await chargeIn({}, { payIn: "eur" });
	assertEquals([funding.charge.currency, funding.charge.quote], ["EUR", null]);
	assertEquals(funding.payIn, {
		selected: "EUR",
		billing: "GBP",
		order: "EUR",
		conversion: true,
		reason: null,
	});
	assertEquals([previews.map((p) => p.request.purpose), locks.length], [["funding"], 0]);
});

test("#436: a refused preview leaves the stage's currency with the door's reason", async () => {
	const { funding } = await chargeIn({
		preview: () => ({ ok: false, reason: "Today's rate isn't in yet." }),
	});
	assertEquals([funding.charge.currency, funding.payIn.conversion, funding.payIn.reason], [
		"EUR",
		false,
		"Today's rate isn't in yet.",
	]);
});

test("#436: only the payer is priced — anyone else, or a failed read, sees the stage's amount", async () => {
	for (
		const owner of [null, { ownerId: "2bdebf14-f7dc-40af-acd8-fe22cb9916fd" }, {
			actingIsMember: false,
		}]
	) {
		const { funding, previews } = await chargeIn({ owner });
		assertEquals([funding.charge.currency, funding.payIn.conversion, previews.length], [
			"EUR",
			false,
			0,
		]);
	}
	setFundingIoForTesting({ resolveOwner: () => Promise.reject(new Error("down")) });
	try {
		const funding = await fundingChargeFor({
			payer: { scope: "personal", id: PAYER },
			listed: HOLD,
			refTable: "project_stages",
			refId: STAGE,
		}, ACTOR);
		assertEquals([funding.charge.minor, funding.charge.currency], [9_000, "EUR"]);
	} finally {
		setFundingIoForTesting(undefined);
	}
});

test("#764: the service fee inside the hold is broken out in the project's currency, with its rule", async () => {
	for (const world of [{}, { billing: "EUR" }]) {
		const { funding } = await chargeIn(world);
		assertEquals([funding.clientFee.minor, funding.clientFee.currency], [304, "EUR"]);
		assertEquals(
			funding.clientFeeNote,
			"3.5% of each stage's price, up to €59 a stage",
		);
	}
	const none = await chargeIn({ billing: "EUR" }, {
		listed: { minor: 9_000, currency: "EUR", clientFeeMinor: 0 },
	});
	assertEquals([none.funding.clientFee.minor, none.funding.clientFeeNote], [0, null]);
});

test("#764: a card is charged at least the card minimum, in the currency it is charged in", async () => {
	// Above the minimum, the card takes exactly the charge and nothing is left over.
	const above = await chargeIn({});
	assertEquals([above.funding.cardCharge.minor, above.funding.cardCharge.currency], [7_807, "GBP"]);
	assertEquals(above.funding.cardRemainder, null);
	// A €10.35 hold (a €10.00 price) in its own currency: the card takes €23.00 and €12.65 stays.
	const small = { minor: 1_035, currency: "EUR", clientFeeMinor: 35 };
	const own = await chargeIn({ billing: "EUR" }, { listed: small });
	assertEquals([own.funding.charge.minor, own.funding.cardCharge.minor], [1_035, 2_300]);
	assertEquals(
		[own.funding.cardRemainder?.minor, own.funding.cardRemainder?.currency],
		[1_265, "EUR"],
	);
	// Paid in GBP at £9.00, the pound's own £20.00 minimum applies.
	const converted = await chargeIn({
		preview: () => ({ ok: true, quote: priced({ fromMinor: 900, toMinor: 1_035 }) }),
	}, { listed: small });
	assertEquals(
		[converted.funding.cardCharge.minor, converted.funding.cardCharge.currency],
		[2_000, "GBP"],
	);
	assertEquals(
		[converted.funding.cardRemainder?.minor, converted.funding.cardRemainder?.currency],
		[1_100, "GBP"],
	);
});

test("#730: the payer's commit locks a fresh quote at exactly the figure they confirmed", async () => {
	const { lock, locks, previews } = await lockIn({});
	assertEquals([lock.ok, lock.ok && lock.quote.id], [true, LOCKED]);
	assertEquals(locks.map((l) => [l.request, l.options]), [[
		{
			ownerType: "user",
			ownerId: PAYER,
			fromCurrency: "GBP",
			toCurrency: "EUR",
			toMinor: 9_000,
			purpose: "funding",
			refTable: "project_stages",
			refId: STAGE,
		},
		{ reuse: false, expectedFromMinor: 7_807 },
	]]);
	assertEquals(previews.length, 0);
	assertEquals(fundingQuoteRefusal(lock), null);
});

test("#730: a card commit carries its attempt key, so a retried press finds its bound quote", async () => {
	const { locks } = await lockIn({}, { purpose: "escrow_lock", attemptKey: "attempt-1" });
	assertEquals(locks.map((l) => [l.request.purpose, l.options]), [[
		"escrow_lock",
		{ reuse: false, expectedFromMinor: 7_807, attemptKey: "attempt-1" },
	]]);
});

test("#730: a figure that moved refuses price_changed naming the new charge", async () => {
	const { lock } = await lockIn({
		lock: () => ({ ok: false, reason: null, changed: { minor: 7_900, currency: "GBP" } }),
	});
	const refusal = fundingQuoteRefusal(lock);
	assertEquals(refusal?.status, 409);
	assertEquals(refusal?.details, {
		reason: "price_changed",
		chargeMinor: 7_900,
		chargeCurrency: "GBP",
	});
	assertEquals(refusal?.message.includes("79.00"), true);
});

test("#730: anyone but the payer locks nothing and is refused quote_unavailable", async () => {
	const { lock, locks } = await lockIn({ owner: { actingIsMember: false } });
	assertEquals([lock.ok, locks.length], [false, 0]);
	assertEquals(fundingQuoteRefusal(lock)?.details, { reason: "quote_unavailable" });
});
