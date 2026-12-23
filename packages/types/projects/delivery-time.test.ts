import { assertEquals } from "@std/assert";
import {
	DELIVERY_AMOUNT_MAX,
	DELIVERY_UNITS,
	formatDeliveryTime,
	parseDeliveryTime,
	SESSION_DURATION_UNITS,
	STAGE_DELIVERY_UNITS,
} from "./delivery-time.ts";
import { test } from "@projective/testing";

test("every amount the form can write reads back as itself", () => {
	for (const unit of DELIVERY_UNITS) {
		for (const amount of [1, 2, 12, DELIVERY_AMOUNT_MAX]) {
			const text = formatDeliveryTime({ amount, unit });
			assertEquals(parseDeliveryTime(text), { amount, unit }, text);
			assertEquals(formatDeliveryTime(parseDeliveryTime(text)!), text);
		}
	}
	assertEquals(formatDeliveryTime({ amount: 1, unit: "week" }), "1 week");
	assertEquals(formatDeliveryTime({ amount: 2, unit: "week" }), "2 weeks");
});

test("the phrases people typed into the old free-text field still parse", () => {
	const typed: [string, number, string][] = [
		["2 weeks", 2, "week"],
		["  2  Weeks ", 2, "week"],
		["2 wks", 2, "week"],
		["2wks.", 2, "week"],
		["2-week", 2, "week"],
		["a week", 1, "week"],
		["an hour", 1, "hour"],
		["three months", 3, "month"],
		["1 mo", 1, "month"],
		["10 days", 10, "day"],
		["60 minutes", 60, "minute"],
		["90 min", 90, "minute"],
	];
	for (const [text, amount, unit] of typed) {
		assertEquals(parseDeliveryTime(text), { amount, unit: unit as never }, text);
	}
});

test("text that is not one exact length of time is left for the caller to keep", () => {
	for (
		const text of [
			"",
			"Accepted and paid",
			"Concepts signed off",
			"Wireframes · Prototype",
			"2-3 weeks",
			"1.5 weeks",
			"10 working days",
			"about 2 weeks",
			"2 weeks after kickoff",
			"0 days",
			"2",
			"weeks",
			"12 fortnights",
		]
	) {
		assertEquals(parseDeliveryTime(text), null, text);
	}
});

test("a unit the field does not offer is kept as text, not silently converted", () => {
	assertEquals(parseDeliveryTime("60 minutes", STAGE_DELIVERY_UNITS), null);
	assertEquals(parseDeliveryTime("2 weeks", SESSION_DURATION_UNITS), null);
	assertEquals(parseDeliveryTime("2 weeks", STAGE_DELIVERY_UNITS), { amount: 2, unit: "week" });
});
