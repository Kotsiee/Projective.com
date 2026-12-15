import { assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import { type CalendarEvent, EventPricingSchema } from "@projective/types/scheduling";
import { eventMoney } from "./event-money.ts";

const START = Date.parse("2026-12-20T10:00:00.000Z");

function paidEvent(over: Record<string, unknown> = {}): CalendarEvent {
	const gbp = (minor: number, display: string) => ({
		minor,
		currency: "GBP",
		display,
		origin: null,
	});
	return {
		id: "0b6f1f7e-4c1d-4a8e-9c35-0d6c1b7f2a11",
		title: "Group class",
		kind: "sync",
		start: START,
		end: START + 3_600_000,
		pricing: EventPricingSchema.parse({
			model: "per_seat",
			unitPrice: gbp(9_000, "£90.00"),
			paidSeats: 2,
			occurrenceEarnings: gbp(15_840, "£158.40"),
			seriesEarnings: null,
			remainingOccurrences: 1,
			...over,
		}),
	};
}

test("a seat costs its attendee the price and the service fee; its host reads what they earn", () => {
	const access = (isFreelancer: boolean) => ({ isFreelancer }) as Parameters<typeof eventMoney>[1];
	// £90.00 and 3.5% of it, £3.15.
	const seat = eventMoney(paidEvent(), access(false));
	assertEquals(seat?.label, "Seat price");
	assertEquals([seat?.value.minor, seat?.value.display], [9_315, "£93.15"]);
	assertEquals(seat?.note, "Includes £3.15 service fee");

	const paid = eventMoney(paidEvent({ viewerHasPaid: true }), access(false));
	assertEquals([paid?.label, paid?.value.minor, paid?.note], ["Your seat", 9_315, "Paid"]);

	const host = eventMoney(paidEvent(), access(true));
	assertEquals([host?.label, host?.value.minor], ["You earn", 15_840]);
});
