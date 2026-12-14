import { assertEquals, assertStrictEquals } from "@std/assert";
import {
	encodePricingSim,
	parsePricingSim,
	PricingViewerSim,
	simulatedHolder,
} from "./pricing-sim.ts";
import { test } from "@projective/testing";

/** The `pricingViewer` dev axis (SBP S6): a cookie round trip, and the holder each position means. */

test("every position round-trips through the cookie, and auto removes it", () => {
	for (const viewer of PricingViewerSim.options) {
		const encoded = encodePricingSim(viewer);
		assertStrictEquals(parsePricingSim(encoded), viewer);
	}
	assertStrictEquals(encodePricingSim("auto"), null);
});

test("an unrecognised cookie reads as auto", () => {
	assertStrictEquals(parsePricingSim("platinum"), "auto");
	assertStrictEquals(parsePricingSim(undefined), "auto");
});

test("auto keeps the real holder, guest has none, a plan position stands in for it", () => {
	const real = { planCode: "business_pro", plane: "business" as const };
	assertStrictEquals(simulatedHolder("auto", real), real);
	assertStrictEquals(simulatedHolder("guest", real), null);
	assertEquals(simulatedHolder("agency", real), { planCode: "team_agency", plane: "team" });
	assertEquals(simulatedHolder("individual_pro", null), {
		planCode: "individual_pro",
		plane: "individual",
	});
});
