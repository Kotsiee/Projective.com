/**
 * What Projective charges, held to the seeded `security.platform_params` rows and to the figures of
 * `documentation/business/models/pricing-simulation-2026-12.xlsx` (`1B unit economics`). The probe
 * `client_seller_tiers.sql` pins the same figures on the SQL side.
 */
import { assert, assertEquals, assertExists } from "@std/assert";
import { readFileSync } from "node:fs";
import type { BasketItem } from "./basket.ts";
import { checkoutTotals } from "./checkout.ts";
import {
	BANK_FIRST_MINOR,
	buyerTotalFor,
	cardChargeFor,
	CLIENT_FEE_BP,
	CLIENT_FEE_CAP_MINOR,
	clientFeeEarned,
	clientFeeFor,
	feeBrackets,
	isBankFirst,
	MIN_CARD_PAYMENT_MINOR,
	MIN_PLATFORM_FEE_MINOR,
	MIN_STAGE_PRICE_MINOR,
	MIN_WITHDRAWAL_MINOR,
	minorFor,
	minStagePriceFor,
	minWithdrawalFor,
	negotiatedFeeTerms,
	PLATFORM_FEE_BP,
	PLATFORM_FEE_TIERS,
	platformFeeFor,
	PRODUCT_COMMISSION_BP,
	publishedFeeTerms,
	saleCommissionFor,
	stageFeeBp,
	stageFeeFor,
} from "./fee.ts";
import { SETTLEMENT_CURRENCIES } from "./fx.ts";
import { test } from "@projective/testing";

const PARAMS = readFileSync(
	new URL("../../../supabase/migrations/00005001_seed_platform_params.sql", import.meta.url),
	"utf8",
);
const GBP = publishedFeeTerms("GBP");

/** One seeded param's JSON value. */
function seeded(key: string): unknown {
	const match = PARAMS.match(new RegExp(`\\('${key}',\\s*'([^']*)'::jsonb`));
	assertExists(match, `${key} is not seeded in 00005001`);
	return JSON.parse(match[1]);
}

// #region The seed
test("every published figure is its seeded platform_params row", () => {
	assertEquals(PLATFORM_FEE_BP, seeded("platform_fee_bp"));
	assertEquals(PLATFORM_FEE_TIERS, seeded("platform_fee_tiers"));
	assertEquals(MIN_PLATFORM_FEE_MINOR, seeded("min_platform_fee_minor"));
	assertEquals(CLIENT_FEE_BP, seeded("client_fee_bp"));
	assertEquals(CLIENT_FEE_CAP_MINOR, seeded("client_fee_cap_minor"));
	assertEquals(MIN_STAGE_PRICE_MINOR, seeded("min_stage_price_minor"));
	assertEquals(MIN_CARD_PAYMENT_MINOR, seeded("min_card_payment_minor"));
	assertEquals(BANK_FIRST_MINOR, seeded("bank_first_minor"));
	assertEquals(MIN_WITHDRAWAL_MINOR, seeded("min_withdrawal_minor"));
	assertEquals([minWithdrawalFor("GBP"), minWithdrawalFor("SEK")], [5_000, 5_000]);
});

test("a product sale's commission is the seeded one, at every Standing rung", () => {
	const seeds = readFileSync(
		new URL(
			"../../../supabase/migrations/00005030_seed_billing_plans_entitlements.sql",
			import.meta.url,
		),
		"utf8",
	);
	const insert = seeds.match(/INSERT INTO finance\.standing_commission_tiers[\s\S]*?;/);
	assertExists(insert, "finance.standing_commission_tiers is not seeded in 00005030");
	const rates = [...insert[0].matchAll(/\(\s*([1-5])\s*,\s*(\d+)/g)].map((m) => Number(m[2]));
	assertEquals(rates, [800, 800, 800, 800, 800]);
	assertEquals(PRODUCT_COMMISSION_BP, 800);
});

test("every settlement currency has its own brackets and figures", () => {
	for (const code of SETTLEMENT_CURRENCIES) {
		assertExists(PLATFORM_FEE_TIERS[code], `${code} has no brackets`);
		for (
			const table of [
				MIN_PLATFORM_FEE_MINOR,
				CLIENT_FEE_CAP_MINOR,
				MIN_STAGE_PRICE_MINOR,
				MIN_CARD_PAYMENT_MINOR,
				MIN_WITHDRAWAL_MINOR,
			]
		) assertExists(table[code], `${code} is missing a figure`);
	}
});

test("every schedule's bounds rise, its rates fall and its last bracket is open", () => {
	for (const [code, tiers] of Object.entries(PLATFORM_FEE_TIERS)) {
		assertEquals(tiers[0][1], PLATFORM_FEE_BP, code);
		assertEquals(tiers.at(-1)?.[0], null, code);
		for (let i = 1; i < tiers.length; i++) {
			assert((tiers[i][0] ?? Infinity) > (tiers[i - 1][0] ?? 0), code);
			assert(tiers[i][1] < tiers[i - 1][1], code);
		}
	}
});
// #endregion

// #region The seller's commission
test("the workbook's examples, for a new client and one past the last bracket", () => {
	const rows: readonly [price: number, client: number, first: number, mature: number][] = [
		[500, 17, 100, 100],
		[5_000, 175, 600, 400],
		[25_000, 875, 3_000, 2_000],
		[100_000, 3_500, 12_000, 8_000],
		[500_000, 5_000, 60_000, 40_000],
	];
	for (const [price, client, first, mature] of rows) {
		assertEquals(clientFeeFor(price, "GBP"), client, `client fee on ${price}`);
		assertEquals(buyerTotalFor(price, "GBP"), price + client);
		assertEquals(stageFeeFor(price, 400_000, GBP), mature, `mature client on ${price}`);
		// The workbook's "new" column charges the first bracket's rate on the whole price.
		assertEquals(
			Math.max(platformFeeFor(price), GBP.minMinor),
			first,
			`first bracket on ${price}`,
		);
	}
	// A £5,000 stage for a new client crosses both bounds: £120 + £300 + £80.
	assertEquals(stageFeeFor(500_000, 0, GBP), 50_000);
});

test("a release on a bound pays the lower bracket up to it and the next one from it", () => {
	assertEquals(stageFeeFor(100_000, 0, GBP), 12_000);
	assertEquals(stageFeeFor(100_000, 100_000, GBP), 10_000);
	assertEquals(stageFeeFor(300_000, 100_000, GBP), 30_000);
	assertEquals(stageFeeFor(10_000, 400_000, GBP), 800);
	assertEquals(stageFeeFor(20_000, 90_000, GBP), 1_200 + 1_000);
	assertEquals(stageFeeFor(20_000, 390_000, GBP), 1_000 + 800);
	assertEquals(feeBrackets(400_000, 50_000, GBP), [
		{ amountMinor: 50_000, rateBp: 1200 },
		{ amountMinor: 300_000, rateBp: 1000 },
		{ amountMinor: 50_000, rateBp: 800 },
	]);
});

test("a commission over two brackets truncates once, on the sum", () => {
	// 0.12 × 4 + 0.10 × 6 = 1.08, where truncating each bracket would make nothing.
	const terms = { negotiated: false, minMinor: 0, tiers: GBP.tiers };
	assertEquals(stageFeeFor(10, 99_996, terms), 1);
});

test("the minimum is £1 and never more than the share", () => {
	assertEquals(stageFeeFor(500, 0, GBP), 100);
	assertEquals(stageFeeFor(834, 0, GBP), 100);
	assertEquals(stageFeeFor(850, 0, GBP), 102);
	assertEquals(stageFeeFor(60, 0, GBP), 60);
	assertEquals(stageFeeFor(0, 0, GBP), 0);
});

test("a negotiated rate replaces the brackets and the minimum", () => {
	const terms = negotiatedFeeTerms(300);
	assertEquals(stageFeeFor(500_000, 0, terms), 15_000);
	assertEquals(stageFeeFor(500, 0, terms), 15);
	assertEquals(saleCommissionFor(500, "GBP", 300, true), 15);
});

test("a rate is named only when one rate is true", () => {
	assertEquals(stageFeeBp(50_000, 0, GBP), 1200);
	assertEquals(stageFeeBp(50_000, 400_000, GBP), 800);
	assertEquals(stageFeeBp(150_000, 0, GBP), null);
	assertEquals(stageFeeBp(500, 0, GBP), null);
});

test("a currency with no brackets pays the first bracket's rate flat, with the default minimum", () => {
	const terms = publishedFeeTerms("XXX");
	assertEquals(stageFeeFor(1_000_000, 5_000_000, terms), 120_000);
	assertEquals(terms.minMinor, MIN_PLATFORM_FEE_MINOR.default);
});

test("a product sale pays 8 %, at least the minimum and never more than the sale", () => {
	assertEquals(saleCommissionFor(10_000, "GBP"), 800);
	assertEquals(saleCommissionFor(1_250, "GBP"), 100);
	assertEquals(saleCommissionFor(1_249, "GBP"), 100);
	assertEquals(saleCommissionFor(100, "GBP"), 100);
	assertEquals(saleCommissionFor(50, "GBP"), 50);
	assertEquals(saleCommissionFor(0, "GBP"), 0);
});

test("an odd-penny fee truncates, as SQL integer division does", () => {
	assertEquals(platformFeeFor(1050), 126);
	assertEquals(platformFeeFor(1055, 1000), 105);
	assertEquals(platformFeeFor(0), 0);
	assertEquals(platformFeeFor(-500), 0);
	assertEquals(platformFeeFor(1050, 0), 0);
	for (const amount of [1, 7, 1010, 1050, 33_333, 3_200_000]) {
		assertEquals(platformFeeFor(amount, 275), Math.trunc((amount * 275) / 10_000));
	}
});
// #endregion

// #region The client's service fee
test("the service fee reaches its £50 cap at £1,428.58", () => {
	assertEquals(clientFeeFor(142_857, "GBP"), 4_999);
	assertEquals(clientFeeFor(142_858, "GBP"), 5_000);
	assertEquals(clientFeeFor(142_900, "GBP"), 5_000);
	assertEquals(clientFeeFor(10_000_000, "GBP"), 5_000);
	assertEquals(buyerTotalFor(100_000, "GBP"), 103_500);
	assertEquals(clientFeeFor(0, "GBP"), 0);
	assertEquals(clientFeeFor(-100, "GBP"), 0);
	assertEquals(clientFeeFor(1_000_000, "USD"), 6_400);
});

test("a released share earns its part of the service fee", () => {
	assertEquals(clientFeeEarned(3_500, 100_000, 100_000), 3_500);
	assertEquals(clientFeeEarned(3_500, 33_333, 100_000), 1_166);
	assertEquals(clientFeeEarned(3_500, 0, 100_000), 0);
	assertEquals(clientFeeEarned(3_500, 200_000, 100_000), 3_500);
	assertEquals(clientFeeEarned(0, 100, 100), 0);
});

/** A basket line as {@link checkoutTotals} reads it. */
function line(
	unitMinor: number,
	clientFeeMinor: number,
	over: Partial<BasketItem> = {},
): BasketItem {
	return {
		itemType: "project_task",
		quantity: 1,
		unitPrice: { minor: unitMinor },
		discountAmount: { minor: 0 },
		clientFee: { minor: clientFeeMinor },
		isSelectedForCheckout: true,
		savedForLater: false,
		available: true,
		...over,
	} as BasketItem;
}

test("a checkout's total holds every eligible line's own service fee", () => {
	// Two stages past the cap carry £50 each, never £50 between them; the product carries none.
	const items = [
		line(200_000, 5_000),
		line(200_000, 5_000),
		line(1_050, 0, { itemType: "digital_product" }),
	];
	const totals = checkoutTotals({ items });
	assertEquals(totals.netMinor, 401_050);
	assertEquals(totals.clientFeeMinor, 10_000);
	assertEquals(totals.totalMinor, 411_050);
});

test("a line left out of the checkout carries no service fee into it, and a discount lowers none", () => {
	const items = [
		line(100_000, 3_500),
		line(50_000, 1_750, { isSelectedForCheckout: false }),
		line(10_000, 0, { itemType: "digital_product" }),
	];
	const totals = checkoutTotals({ items, promoDiscountMinor: 2_000, taxMinor: 500 });
	assertEquals(totals.clientFeeMinor, 3_500);
	assertEquals(totals.netMinor, 108_000);
	assertEquals(totals.totalMinor, 108_000 + 3_500 + 500);
});
// #endregion

// #region Minimums and rails
test("a small card payment is charged the minimum", () => {
	assertEquals(cardChargeFor(517, "GBP"), 2_000);
	assertEquals(cardChargeFor(2_000, "GBP"), 2_000);
	assertEquals(cardChargeFor(2_001, "GBP"), 2_001);
	assertEquals(cardChargeFor(0, "GBP"), 0);
});

test("Pay by Bank comes first from £250 and €290, and never in another currency", () => {
	assert(!isBankFirst(24_999, "GBP"));
	assert(isBankFirst(25_000, "GBP"));
	assert(isBankFirst(29_000, "EUR"));
	assert(!isBankFirst(10_000_000, "USD"));
});

test("the lowest stage price is £5, with a default for an unlisted currency", () => {
	assertEquals(minStagePriceFor("gbp"), 500);
	assertEquals(minStagePriceFor("XXX"), 500);
	assertEquals(minorFor(BANK_FIRST_MINOR, "USD"), null);
});
// #endregion
