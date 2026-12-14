import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import {
	PlanCheckoutInputSchema,
	PlanPortalInputSchema,
	subscriptionStateOfStripe,
	subscriptionSubjectOf,
} from "./plan-checkout.ts";
import { test } from "@projective/testing";

/** Buying a plan (SBP S4): the request contract and the reading of Stripe's subscription status. */

test("subscriptionStateOfStripe: every Stripe status reads as the state the door records", () => {
	assertEquals(
		["trialing", "active", "past_due", "unpaid", "paused", "canceled", "incomplete_expired"].map(
			subscriptionStateOfStripe,
		),
		["trialing", "active", "past_due", "past_due", "paused", "cancelled", "expired"],
	);
	assertStrictEquals(subscriptionStateOfStripe("incomplete"), null, "not started: no row yet");
	assertStrictEquals(subscriptionStateOfStripe("something_new"), null);
});

test("PlanCheckoutInputSchema: a personal plan names no id; an entity's must", () => {
	assert(
		PlanCheckoutInputSchema.safeParse({
			planCode: "individual_pro",
			cycle: "annual",
			subject: { type: "personal" },
		}).success,
	);
	assert(
		PlanCheckoutInputSchema.safeParse({
			planCode: "team_pro",
			cycle: "monthly",
			subject: { type: "team", id: "213dc9f8-3ad7-4f35-ac4b-baa674bf48b3" },
		}).success,
	);
	assert(
		!PlanCheckoutInputSchema.safeParse({
			planCode: "team_pro",
			cycle: "monthly",
			subject: { type: "team" },
		}).success,
		"a team with no id",
	);
	assert(
		!PlanCheckoutInputSchema.safeParse({
			planCode: "team_pro",
			cycle: "custom",
			subject: { type: "personal" },
		}).success,
		"a contract cycle is never a checkout",
	);
	assert(
		!PlanCheckoutInputSchema.safeParse({
			planCode: "nope",
			cycle: "monthly",
			subject: { type: "personal" },
		}).success,
	);
	assert(PlanPortalInputSchema.safeParse({ subject: { type: "personal" } }).success);
});

test("subscriptionSubjectOf: a person's plan is a user subscription", () => {
	assertStrictEquals(subscriptionSubjectOf({ type: "personal" }), "user");
	assertStrictEquals(
		subscriptionSubjectOf({ type: "business", id: "edb582e0-25d2-48a3-a0db-4a96f1d1a8d1" }),
		"business",
	);
});
