/**
 * The public pages' fee schedule: the same arithmetic as the fee engine on the published figures, exact
 * to the penny, and the words a sentence states them in.
 */
import { assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import { buyerTotalFor, clientFeeFor } from "@projective/types/finance/fee";
import { publishedFees as serverPublishedFees } from "@server/services/marketing/public-metrics-model.ts";
import {
	commissionOn,
	feeWords,
	publishedFees,
	serviceFeeBack,
	serviceFeeOn,
	stageMoney,
} from "./fee-schedule.ts";

const FEES = publishedFees();

// #region Schedule
test("publishedFees: the schedule the metrics service falls back to", () => {
	assertEquals(FEES, serverPublishedFees());
	assertEquals(publishedFees("USD"), serverPublishedFees("USD"));
});
// #endregion

// #region Money
test("stageMoney: a £1,000 first stage, both sides to the penny", () => {
	assertEquals(stageMoney(100_000, FEES), {
		priceMinor: 100_000,
		serviceFeeMinor: 3_500,
		buyerMinor: 103_500,
		commissionMinor: 12_000,
		receivesMinor: 88_000,
	});
});

test("stageMoney: the commission falls as the same client keeps paying the same team", () => {
	const commissions = [0, 200_000, 400_000].map((paid) =>
		stageMoney(200_000, FEES, paid).commissionMinor
	);
	assertEquals(commissions, [22_000, 20_000, 16_000]);
});

test("serviceFeeOn: the fee engine's own client fee, capped per stage", () => {
	for (const price of [0, 1, 500, 1_050, 33_333, 142_857, 142_858, 200_000, 5_000_000]) {
		assertEquals(serviceFeeOn(price, FEES), clientFeeFor(price, "GBP"));
		assertEquals(stageMoney(price, FEES).buyerMinor, buyerTotalFor(price, "GBP"));
	}
	assertEquals(serviceFeeOn(1_050, FEES), 36);
	assertEquals(serviceFeeOn(200_000, FEES), 5_000);
	assertEquals(serviceFeeOn(200_000, { ...FEES, clientFeeCapMinor: null }), 7_000);
});

test("commissionOn: never under the minimum, never over the share", () => {
	assertEquals(commissionOn(500, FEES), 100);
	assertEquals(commissionOn(60, FEES), 60);
	assertEquals(commissionOn(0, FEES), 0);
});

test("serviceFeeBack: the part of the fee the work did not earn", () => {
	assertEquals(serviceFeeBack(100_000, 200_000, FEES), 2_500);
	assertEquals(serviceFeeBack(0, 200_000, FEES), 5_000);
	assertEquals(serviceFeeBack(200_000, 200_000, FEES), 0);
	// The earned part rounds down, so an odd penny goes back to the client.
	assertEquals(serviceFeeBack(525, 1_050, FEES), 18);
	assertEquals(serviceFeeBack(262, 1_050, FEES), 28);
});
// #endregion

// #region Words
test("feeWords: the published schedule in a sentence's words", () => {
	assertEquals(feeWords(FEES), {
		commission:
			"12% on the first £1,000 a client pays them, 10% from there to £4,000 and 8% above that",
		firstRate: "12%",
		lastRate: "8%",
		minimum: "£1",
		serviceRate: "3.5%",
		serviceRule: "3.5% of the stage's price, up to £50 a stage",
		serviceLabel: "Service fee (3.5%, up to £50)",
	});
	assertEquals(
		feeWords(FEES, "you pay them").commission,
		"12% on the first £1,000 you pay them, 10% from there to £4,000 and 8% above that",
	);
});

test("feeWords: one rate and no cap still read as sentences", () => {
	const words = feeWords({ ...FEES, tiers: [[null, 950]], clientFeeCapMinor: null });
	assertEquals(words.commission, "9.5% of each stage");
	assertEquals(words.serviceRule, "3.5% of the stage's price");
	assertEquals(words.serviceLabel, "Service fee (3.5%)");
});
// #endregion
