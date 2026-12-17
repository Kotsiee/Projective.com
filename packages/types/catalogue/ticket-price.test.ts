import { test } from "@projective/testing";
import { assertEquals } from "@std/assert";
import { resolveListingPricing } from "./catalogue.ts";
import { cheapestTicketPrice } from "./ticket-price.ts";

test("a ticket costs its cheapest stage, and reads as a floor when the stages differ", () => {
	assertEquals(cheapestTicketPrice([20_000, 16_000, 18_000], 18_000), {
		minor: 16_000,
		varies: true,
	});
	assertEquals(cheapestTicketPrice([18_000, 18_000], 5_000), { minor: 18_000, varies: false });
	assertEquals(cheapestTicketPrice([null, 18_000], 18_000), { minor: 18_000, varies: false });
	assertEquals(cheapestTicketPrice([null, 18_000], null), { minor: 18_000, varies: true });
	assertEquals(cheapestTicketPrice([], 18_000), { minor: 18_000, varies: false });
	assertEquals(cheapestTicketPrice([null], null), { minor: null, varies: false });
});

test("the seller's card states the price the buyer's card starts from", () => {
	const pipeline = (stagePrices: (number | null)[]) =>
		resolveListingPricing({
			kind: "service",
			serviceType: "Pipeline",
			pricing: { amount: 0, ticketPrice: 180, sessionPrice: null } as never,
			currency: "USD",
			stagePrices,
		});
	assertEquals(pipeline([20_000, 16_000]).display, "From $160");
	assertEquals(pipeline([null, null]).display, "$180");
	assertEquals(pipeline([]).display, "$180");
});
