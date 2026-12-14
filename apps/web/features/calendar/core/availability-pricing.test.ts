import { assertEquals } from "@std/assert";
import { schedulerPricing } from "./availability-pricing.ts";
import { test } from "@projective/testing";

const FEE = { amountMinor: 6000, currency: "EUR" };

test("schedulerPricing — a rule is priced in the call fee's currency and inherits it", () => {
	assertEquals(schedulerPricing({ callFee: FEE }), { currency: "EUR", inherited: FEE });
});

test("schedulerPricing — with no call fee set, the platform base currency and nothing to inherit", () => {
	assertEquals(schedulerPricing({ callFee: null }), { currency: "GBP", inherited: null });
	assertEquals(schedulerPricing(null), { currency: "GBP", inherited: null });
});
