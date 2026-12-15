import { buyerTotalFor } from "@projective/types/finance/fee";
import { formatMoney, type MoneyView } from "@projective/types/finance";
import type { CalendarEvent } from "@projective/types/scheduling";
import type { EventAccess } from "./event-access.ts";

/**
 * event-money — what an occurrence is worth to the person reading it, host or attendee. Pure and
 * DOM-free.
 *
 * @module
 */

/** Which figure the footer shows, and what to call it — the same money, read from two sides. */
export interface EventMoneyView {
	label: string;
	/** The figure, in the ONE money shape on the platform, rendered verbatim. */
	value: MoneyView;
	/** A supporting line — what the figure covers. `null` when the label says it all. */
	note: string | null;
}

/**
 * The money the acting seat cares about.
 *
 * A provider reads what the occurrence EARNS them, computed on the server: the client never multiplies a
 * seat price by a head count, because a rounded per-seat figure times a count does not reliably equal the
 * amount that will actually be released, and a host reading a fabricated number is reading a promise
 * nobody made. A buyer reads what one seat COSTS them in the listing's own currency: its price with the
 * service fee in it (Decision #764), worked out by the same rule the checkout charges by.
 *
 * A `free` occurrence returns `null` rather than a zero: deliberately free and not-yet-priced are
 * different facts, and £0.00 states the second while meaning the first.
 */
export function eventMoney(event: CalendarEvent, access: EventAccess): EventMoneyView | null {
	const pricing = event.pricing;
	if (!pricing || pricing.model === "free") return null;

	if (access.isFreelancer) {
		if (!pricing.occurrenceEarnings) return null;
		return {
			label: "You earn",
			value: pricing.occurrenceEarnings,
			note: pricing.model === "per_seat"
				? `${pricing.paidSeats} ${pricing.paidSeats === 1 ? "seat" : "seats"} sold`
				: null,
		};
	}
	if (!pricing.unitPrice) return null;
	const { minor, currency } = pricing.unitPrice.origin ?? pricing.unitPrice;
	const total = buyerTotalFor(minor, currency);
	return {
		label: pricing.viewerHasPaid ? "Your seat" : "Seat price",
		value: { minor: total, currency, display: formatMoney(total, currency), origin: null },
		note: pricing.viewerHasPaid
			? "Paid"
			: `Includes ${formatMoney(total - minor, currency)} service fee`,
	};
}
