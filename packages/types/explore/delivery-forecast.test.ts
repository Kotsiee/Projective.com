/**
 * explore.delivery-forecast — the prediction and its effect on rank (Decision #769), at the figures the rule
 * was agreed on: a busy seller is never capped, only dated later; a late date lowers a rank and never hides.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import {
	DEADLINE_FIT_FLOOR,
	deadlineFit,
	DEFAULT_JOB_DAYS,
	deliveryForecast,
	type DeliveryRecord,
	FRESH_DELIVERY_RECORD,
	predictedDeliveryDays,
} from "./delivery-forecast.ts";

const NOW = Date.parse("2026-12-16T09:00:00Z");
const busyFor = (days: number): string => new Date(NOW + days * 86_400_000).toISOString();
const record = (over: Partial<DeliveryRecord>): DeliveryRecord => ({
	...FRESH_DELIVERY_RECORD,
	...over,
});

test("a free seller who delivers as promised is dated at their promise", () => {
	assertEquals(predictedDeliveryDays(2, FRESH_DELIVERY_RECORD, NOW), 2);
	assertEquals(predictedDeliveryDays(0, FRESH_DELIVERY_RECORD, NOW), 1);
});

test("work in hand pushes the date out, and a fast pace pulls it back", () => {
	assertEquals(predictedDeliveryDays(2, record({ busyUntil: busyFor(3) }), NOW), 5);
	assertEquals(predictedDeliveryDays(2, record({ busyUntil: busyFor(3), pace: 4 }), NOW), 4);
	assertEquals(
		predictedDeliveryDays(2, record({ busyUntil: busyFor(-3) }), NOW),
		2,
		"already past",
	);
});

test("a seller who runs over their promises is dated by how long they take", () => {
	assertEquals(predictedDeliveryDays(4, record({ ratio: 1.5 }), NOW), 6);
	assertEquals(
		predictedDeliveryDays(4, record({ ratio: 1.5, pace: 4 }), NOW),
		6,
		"pace never beats it",
	);
});

test("a figure that cannot divide a job reads as 1", () => {
	assertEquals(predictedDeliveryDays(3, { busyUntil: "soon", pace: 0, ratio: Number.NaN }, NOW), 3);
});

test("the forecast names the day and how late it is", () => {
	assertEquals(deliveryForecast(2, record({ busyUntil: busyFor(3) }), 2, NOW), {
		days: 5,
		date: "2026-12-21",
		lateDays: 3,
	});
	assertEquals(deliveryForecast(DEFAULT_JOB_DAYS, FRESH_DELIVERY_RECORD, 7, NOW).lateDays, 0);
});

test("the rank effect is the agreed one: a 2-day deadline keeps 85 % a day late and 55 % at three", () => {
	assertEquals(deadlineFit(0, 2), 1);
	assertAlmostEquals(deadlineFit(1, 2), 0.85);
	assertAlmostEquals(deadlineFit(3, 2), 0.55);
	assertAlmostEquals(deadlineFit(1, 8), 0.925);
});

test("a late result is lowered and never hidden", () => {
	assertEquals(deadlineFit(400, 1), DEADLINE_FIT_FLOOR);
	for (let late = 1; late < 20; late++) {
		assert(deadlineFit(late, 7) <= deadlineFit(late - 1, 7), `day ${late}`);
	}
});
