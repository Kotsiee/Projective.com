import { assertEquals } from "@std/assert";
import { planSeatSync, runSeatSync, type SeatSyncPort, type SeatSyncStep } from "./seat-sync.ts";
import { test } from "@projective/testing";

/** Seat sync (SBP S4, #618 (4)): the step each subscription's seat item needs, and one run over a port. */

const base = { id: "si_base", price: "price_pro", quantity: 1 };

test("planSeatSync: a first billed seat adds the seat item", () => {
	assertEquals(planSeatSync([base], "price_pro", "price_pro_seat", 3), {
		kind: "create",
		price: "price_pro_seat",
		quantity: 3,
	});
	assertEquals(planSeatSync([base], "price_pro", "price_pro_seat", 0), { kind: "none" });
});

test("planSeatSync: a changed count updates it; the same count does nothing", () => {
	const seat = { id: "si_seat", price: "price_pro_seat", quantity: 2 };
	assertEquals(planSeatSync([base, seat], "price_pro", "price_pro_seat", 4), {
		kind: "update",
		item: "si_seat",
		price: "price_pro_seat",
		quantity: 4,
	});
	assertEquals(planSeatSync([base, seat], "price_pro", "price_pro_seat", 2), { kind: "none" });
});

test("planSeatSync: no seat past the included ones removes the seat item", () => {
	assertEquals(
		planSeatSync(
			[base, { id: "si_seat", price: "price_pro_seat", quantity: 2 }],
			"price_pro",
			"price_pro_seat",
			0,
		),
		{ kind: "delete", item: "si_seat" },
	);
});

test("planSeatSync: a seat item left on another plan's seat Price moves to this plan's", () => {
	assertEquals(
		planSeatSync(
			[{ id: "si_base", price: "price_agency", quantity: 1 }, {
				id: "si_seat",
				price: "price_pro_seat",
				quantity: 2,
			}],
			"price_agency",
			"price_agency_seat",
			2,
		),
		{ kind: "update", item: "si_seat", price: "price_agency_seat", quantity: 2 },
	);
});

test("runSeatSync: applies each needed step, records every count, and survives one failure", async () => {
	const applied: [string, SeatSyncStep][] = [];
	const recorded: [string, number][] = [];
	const port: SeatSyncPort = {
		claim: () =>
			Promise.resolve([
				{
					subscriptionId: "a",
					providerRef: "sub_a",
					priceRef: "price_pro",
					seatPriceRef: "price_pro_seat",
					billed: 0,
					wanted: 2,
				},
				{
					subscriptionId: "b",
					providerRef: "sub_b",
					priceRef: "price_pro",
					seatPriceRef: "price_pro_seat",
					billed: 1,
					wanted: 1,
				},
				{
					subscriptionId: "c",
					providerRef: "sub_c",
					priceRef: "price_pro",
					seatPriceRef: "price_pro_seat",
					billed: 0,
					wanted: 5,
				},
			]),
		items: (sub) => {
			if (sub === "sub_c") return Promise.reject(new Error("stripe down"));
			return Promise.resolve(
				sub === "sub_b"
					? [{ id: "si_b", price: "price_pro", quantity: 1 }, {
						id: "si_bs",
						price: "price_pro_seat",
						quantity: 1,
					}]
					: [{ id: "si_a", price: "price_pro", quantity: 1 }],
			);
		},
		apply: (sub, step) => {
			applied.push([sub, step]);
			return Promise.resolve();
		},
		record: (id, seats) => {
			recorded.push([id, seats]);
			return Promise.resolve();
		},
	};
	assertEquals(await runSeatSync(port, 50), { checked: 3, changed: 1, failed: 1 });
	assertEquals(applied, [["sub_a", { kind: "create", price: "price_pro_seat", quantity: 2 }]]);
	assertEquals(recorded, [["a", 2], ["b", 1]], "a failed subscription keeps its recorded count");
});
