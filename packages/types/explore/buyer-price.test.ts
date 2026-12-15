import { assertEquals } from "@std/assert";
import { buyerPriceOf, serviceBuyerPrice } from "./buyer-price.ts";
import { test } from "@projective/testing";

/**
 * explore.buyer-price — every price shown to a buyer carries the client's service fee: 3.5% of the price,
 * capped per escrow (DMCC Act 2024 s.230, Decision #764).
 */

test("buyerPriceOf adds 3.5%, capped at £50 a stage", () => {
	assertEquals(buyerPriceOf(100_000, "GBP"), { minor: 103_500, feeMinor: 3_500, currency: "GBP" });
	assertEquals(buyerPriceOf(142_900, "GBP").feeMinor, 5_000);
	assertEquals(buyerPriceOf(500_000, "GBP"), { minor: 505_000, feeMinor: 5_000, currency: "GBP" });
});

test("a tiered pipeline prices both ends; a fixed one prices one", () => {
	const pipeline = { serviceType: "Pipeline", ticketPrice: 1_000, currency: "GBP" } as const;
	const tiered = serviceBuyerPrice({ ...pipeline, tieredIntensity: true });
	assertEquals([tiered?.from.minor, tiered?.to?.minor, tiered?.unit], [77_625, 155_000, "ticket"]);
	const fixed = serviceBuyerPrice({ ...pipeline, tieredIntensity: false });
	assertEquals([fixed?.from.minor, fixed?.to], [103_500, null]);
});

test("a session, a seat and an hourly rate each carry the fee on their own unit", () => {
	const at = (over: Partial<Parameters<typeof serviceBuyerPrice>[0]>) =>
		serviceBuyerPrice({ serviceType: "Session", sessionPrice: 60, currency: "GBP", ...over });
	assertEquals([at({})?.from.minor, at({})?.unit], [6_210, "session"]);
	assertEquals(at({ sessionPricingUnit: "per_hour" })?.unit, "hour");
	assertEquals(at({ serviceType: "Group Session" })?.unit, "seat");
});

test("a milestone offer reads the sum of its milestones' fees; an unpriced service has no price", () => {
	const oneOff = { serviceType: "One-Off", priceMinor: 1_000_000, currency: "GBP" } as const;
	assertEquals(serviceBuyerPrice(oneOff)?.from.minor, 1_005_000);
	assertEquals(serviceBuyerPrice({ ...oneOff, serviceFeeMinor: 10_000 })?.from.minor, 1_010_000);
	assertEquals(serviceBuyerPrice({ serviceType: "One-Off", currency: "GBP" }), null);
});
