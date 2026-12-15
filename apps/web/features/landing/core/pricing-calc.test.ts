/**
 * The Pricing calculator's arithmetic against the database's (`flows/LANDING.md` §4.9; claims
 * C1–C7). A hold takes the client's service fee as an integer division, capped per stage
 * (`finance.fn_client_fee_minor`); a release takes the commission on each bracket's part of the price,
 * divides once and raises it to the minimum (`finance.fn_stage_fee_minor`). `bigint / integer` truncates
 * toward zero, which for a non-negative amount is the floor: these tests restate both rules
 * independently ({@link sqlServiceFee}, {@link sqlCommission}) and pin the calculator to them on the
 * worked examples and odd pennies.
 */
import { assertEquals } from "@std/assert";
import {
	CALCULATOR_COPY,
	calculatorAnnouncement,
	DEFAULT_PRICE_MINOR,
	formatPounds,
	formatPoundsShort,
	formatPriceInput,
	parseStagePrice,
	PRICE_MAX_MINOR,
	PRICE_MIN_MINOR,
	PRICE_STEP_MINOR,
	PRICING_COPY,
	stepPrice,
} from "./pricing-calc.ts";
import { feeWords, publishedFees, stageMoney } from "@features/marketing/core/fee-schedule.ts";
import { test } from "@projective/testing";

const FEES = publishedFees();
const WORDS = feeWords(FEES, "you pay them");

/** The client's fee as SQL takes it: 3.5% in integer division, up to £50. */
function sqlServiceFee(priceMinor: number): number {
	const fee = (BigInt(priceMinor) * 350n) / 10_000n;
	return Number(fee > 5_000n ? 5_000n : fee);
}

/** A first stage's commission as SQL takes it: 12% to £1,000, 10% to £4,000, 8% above, at least £1. */
function sqlCommission(priceMinor: number): number {
	const price = BigInt(priceMinor);
	const part = (from: bigint, to: bigint) => {
		const top = price < to ? price : to;
		return top > from ? top - from : 0n;
	};
	const scaled = part(0n, 100_000n) * 1_200n + part(100_000n, 400_000n) * 1_000n +
		part(400_000n, price) * 800n;
	const fee = scaled / 10_000n;
	const raised = fee < 100n ? 100n : fee;
	return Number(raised > price ? price : raised);
}

// #region Arithmetic — the hold's service fee, the release's commission
test("the worked example: a £2,000 stage costs £2,050 and pays the team £1,780 (C4)", () => {
	assertEquals(stageMoney(200_000, FEES), {
		priceMinor: 200_000,
		serviceFeeMinor: 5_000,
		buyerMinor: 205_000,
		commissionMinor: 22_000,
		receivesMinor: 178_000,
	});
});

test("odd pennies truncate both fees down, never up (C6)", () => {
	// £10.50: 36.75p → 36p, 126p. £333.33: 1,166.65p → £11.66, 3,999.96p → £39.99.
	assertEquals(stageMoney(1_050, FEES), {
		priceMinor: 1_050,
		serviceFeeMinor: 36,
		buyerMinor: 1_086,
		commissionMinor: 126,
		receivesMinor: 924,
	});
	assertEquals(stageMoney(33_333, FEES), {
		priceMinor: 33_333,
		serviceFeeMinor: 1_166,
		buyerMinor: 34_499,
		commissionMinor: 3_999,
		receivesMinor: 29_334,
	});
});

test("every price matches SQL's integer division, and the parts add back up", () => {
	const prices = [500, 501, 833, 834, 1_049, 1_050, 9_999, 100_000, 100_001, 142_858, 400_001];
	for (const price of [...prices, 1_234_567, PRICE_MAX_MINOR]) {
		const money = stageMoney(price, FEES);
		assertEquals(money.serviceFeeMinor, sqlServiceFee(price), `service fee on ${price}`);
		assertEquals(money.commissionMinor, sqlCommission(price), `commission on ${price}`);
		assertEquals(money.buyerMinor, price + money.serviceFeeMinor);
		assertEquals(money.receivesMinor + money.commissionMinor, price);
	}
});

test("the steppers move £100 and stay between nothing and the cap", () => {
	assertEquals(stepPrice(200_000, 1), 200_000 + PRICE_STEP_MINOR);
	assertEquals(stepPrice(200_000, -1), 200_000 - PRICE_STEP_MINOR);
	assertEquals(stepPrice(5_000, -1), 0);
	assertEquals(stepPrice(null, 1), PRICE_STEP_MINOR);
	assertEquals(stepPrice(null, -1), 0);
	assertEquals(stepPrice(PRICE_MAX_MINOR, 1), PRICE_MAX_MINOR);
});
// #endregion

// #region Parsing
test("pounds and pence parse to exact pence", () => {
	assertEquals(parseStagePrice("2000"), { kind: "ok", minor: 200_000 });
	assertEquals(parseStagePrice("2000.50"), { kind: "ok", minor: 200_050 });
	assertEquals(parseStagePrice("2000.5"), { kind: "ok", minor: 200_050 });
	assertEquals(parseStagePrice("10.50"), { kind: "ok", minor: 1050 });
	assertEquals(parseStagePrice("2000.10"), { kind: "ok", minor: 200_010 });
	assertEquals(parseStagePrice("5.07"), { kind: "ok", minor: 507 });
	assertEquals(parseStagePrice("002000"), { kind: "ok", minor: 200_000 });
});

test("a price under the stage minimum is too low; the minimum itself is fine", () => {
	assertEquals(PRICE_MIN_MINOR, 500);
	assertEquals(parseStagePrice("5"), { kind: "ok", minor: 500 });
	for (const text of ["4.99", "0.07", ".5", "0"]) {
		assertEquals(parseStagePrice(text), { kind: "low" }, text);
	}
});

test("the field's own forms parse: a £ sign, grouping, spaces, a trailing point", () => {
	assertEquals(parseStagePrice("£2,000"), { kind: "ok", minor: 200_000 });
	assertEquals(parseStagePrice(" £ 2,000.50 "), { kind: "ok", minor: 200_050 });
	assertEquals(parseStagePrice("1,234,567"), { kind: "ok", minor: 123_456_700 });
	assertEquals(parseStagePrice("2 000"), { kind: "ok", minor: 200_000 });
	assertEquals(parseStagePrice("2000."), { kind: "ok", minor: 200_000 });
});

test("nothing typed is empty", () => {
	assertEquals(parseStagePrice(""), { kind: "empty" });
	assertEquals(parseStagePrice("   "), { kind: "empty" });
	assertEquals(parseStagePrice("£"), { kind: "empty" });
});

test("negatives, letters, a third decimal place, bad grouping and NaN are invalid", () => {
	for (
		const text of [
			"-5",
			"-2000",
			"−2000",
			"abc",
			"20o0",
			"1e3",
			"NaN",
			"Infinity",
			"2000.505",
			"2,00",
			"20,00",
			"2,000,00",
			".",
			"2..0",
			"$2000",
			"2000£",
		]
	) {
		assertEquals(parseStagePrice(text), { kind: "invalid" }, text);
	}
});

test("a price over the sane maximum is invalid; the maximum itself is fine", () => {
	assertEquals(parseStagePrice("10000000"), { kind: "ok", minor: PRICE_MAX_MINOR });
	assertEquals(parseStagePrice("10000000.01"), { kind: "invalid" });
	assertEquals(parseStagePrice("99999999"), { kind: "invalid" });
	assertEquals(parseStagePrice("99999999999999999999"), { kind: "invalid" });
});
// #endregion

// #region Formatting and copy
test("calculator figures always show pence; sentences drop them when whole", () => {
	assertEquals(formatPounds(200_000), "£2,000.00");
	assertEquals(formatPounds(52), "£0.52");
	assertEquals(formatPounds(123_456_789), "£1,234,567.89");
	assertEquals(formatPoundsShort(200_000), "£2,000");
	assertEquals(formatPoundsShort(998), "£9.98");
	assertEquals(formatPoundsShort(1050), "£10.50");
	assertEquals(formatPoundsShort(52), "52p");
	assertEquals(formatPoundsShort(0), "0p");
	assertEquals(formatPriceInput(DEFAULT_PRICE_MINOR), "2,000");
	assertEquals(formatPriceInput(200_050), "2,000.50");
	assertEquals(formatPriceInput(5), "0.05");
	for (const minor of [500, 1050, 200_050, 123_456_789]) {
		assertEquals(parseStagePrice(formatPriceInput(minor)), { kind: "ok", minor });
	}
});

test("the worked examples show both sides, and the commission falling with the same team (C4)", () => {
	assertEquals(
		PRICING_COPY.workedExample(FEES),
		"On a £2,000 stage you pay £2,050, with a £50 service fee in it. " +
			"A team new to you receives £1,780 after a £220 commission.",
	);
	assertEquals(
		PRICING_COPY.repeatExample(FEES),
		"Pay the same team for two more £2,000 stages and their commission is £200, then £160.",
	);
});

test("the live region speaks every state the panel shows: figures, too low, invalid, empty", () => {
	assertEquals(
		calculatorAnnouncement(parseStagePrice("2,000"), FEES),
		"You pay £2,050, with a £50 service fee in it. The team receives £1,780.",
	);
	assertEquals(
		calculatorAnnouncement(parseStagePrice("10.50"), FEES),
		"You pay £10.86, with a 36p service fee in it. The team receives £9.24.",
	);
	assertEquals(calculatorAnnouncement(parseStagePrice("4"), FEES), "Stages start at £5.");
	assertEquals(calculatorAnnouncement(parseStagePrice("20o0"), FEES), CALCULATOR_COPY.invalid);
	assertEquals(calculatorAnnouncement(parseStagePrice(""), FEES), CALCULATOR_COPY.empty);
	assertEquals(CALCULATOR_COPY.empty, "Type a stage price to see who gets what.");
});

test("no banned or omitted wording reaches the section (§4, §5.1, #281)", () => {
	const words = [
		PRICING_COPY.headingPrice,
		PRICING_COPY.headingFee,
		...PRICING_COPY.body(null),
		...PRICING_COPY.body(WORDS),
		PRICING_COPY.workedExample(FEES),
		PRICING_COPY.repeatExample(FEES),
		...PRICING_COPY.notes(WORDS),
		...(Object.values(CALCULATOR_COPY) as unknown[]).filter((v): v is string =>
			typeof v === "string"
		),
		CALCULATOR_COPY.live(stageMoney(200_000, FEES)),
	].join(" ").toLowerCase();
	for (
		const banned of [
			"flat",
			"until you approve",
			"only paid when you approve",
			"when you approve",
			"no bidding",
			"card fee",
			"processing",
			"instant",
			"escrow",
			"release",
			"nothing on top",
			"nothing added",
		]
	) {
		assertEquals(words.includes(banned), false, banned);
	}
});
// #endregion
