import { assertEquals } from "@std/assert";
import { freelancerFloorAmount, projectBudgetAmount, serviceStartingPrice } from "./pricing.ts";
import type { ProfileItem, ProjectItem, ServiceItem } from "../types/explore-types.ts";
import { test } from "@projective/testing";

/** The fields pricing reads; every other field is irrelevant to it. */
function service(over: Partial<ServiceItem>): ServiceItem {
	return { type: "services", price: "", serviceType: "One-Off", ...over } as ServiceItem;
}

test("a Pipeline whose stages cost different amounts starts at its cheapest, in its own currency", () => {
	const p = serviceStartingPrice(
		service({
			serviceType: "Pipeline",
			ticketPrice: 180,
			ticketPriceVaries: true,
			currency: "GBP",
		}),
	);
	// £180.00 and its £6.30 service fee: what a buyer pays, with the fee beside it (Decision #764).
	assertEquals(p.amount, { minor: 18630, currency: "GBP" });
	assertEquals(p.fee, { minor: 630, currency: "GBP" });
	assertEquals(p.unit, "ticket");
	assertEquals(p.isFloor, true);
});

test("a Pipeline whose stages all cost the same is quoted at that price, never a floor", () => {
	const p = serviceStartingPrice(
		service({ serviceType: "Pipeline", ticketPrice: 240, currency: "GBP" }),
	);
	assertEquals(p.amount, { minor: 24840, currency: "GBP" });
	assertEquals(p.isFloor, false);
});

test("a One-Off quotes its whole price, never a floor", () => {
	const p = serviceStartingPrice(service({ priceMinor: 180000, currency: "EUR" }));
	// 3.5% of €1,800.00 is €63.00, over the €59.00 cap.
	assertEquals(p.amount, { minor: 185900, currency: "EUR" });
	assertEquals(p.isFloor, false);
});

test("a One-Off sold in milestones carries each milestone's own capped fee", () => {
	const p = serviceStartingPrice(
		service({ priceMinor: 400000, serviceFeeMinor: 10000, currency: "GBP" }),
	);
	assertEquals([p.amount?.minor, p.fee?.minor], [410000, 10000]);
});

test("a yen session is not scaled by a hundred", () => {
	const p = serviceStartingPrice(
		service({ serviceType: "Session", sessionPrice: 5000, currency: "JPY" }),
	);
	assertEquals(p.amount, { minor: 5175, currency: "JPY" });
});

test("a freelancer's floor is structured, and absent across currencies", () => {
	const fl = {
		type: "freelancers",
		servicePrices: [5, 120, 130, 140, 150, 160],
		serviceCurrency: "GBP",
	} as ProfileItem;
	assertEquals(freelancerFloorAmount(fl), { minor: 12000, currency: "GBP" });
	assertEquals(freelancerFloorAmount({ ...fl, serviceCurrency: undefined }), null);
});

test("a project budget is structured money, or nothing", () => {
	const pj = { type: "projects", budget: "€54,000", budgetMinor: 5400000, currency: "EUR" };
	assertEquals(projectBudgetAmount(pj as ProjectItem), { minor: 5400000, currency: "EUR" });
	assertEquals(projectBudgetAmount({ ...pj, budgetMinor: undefined } as ProjectItem), null);
});
