import { getStripe, isPaymentsLive, type Stripe } from "../../core/stripe.ts";
import { getServiceClient } from "../../core/supabase.ts";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";

/**
 * seat-sync — keep the billed seat count of each seat-priced plan in step with its subject (SBP S4;
 * Decision #618 (4), #252 flag (a)).
 *
 * A seat-priced plan (Pro Team, Business Pro, Agency, Enterprise) bills each seat past its
 * `included_seats` as the quantity of a second Stripe Price, its seat Price. Seats are never refused:
 * they are billed. `finance.claim_subscription_seat_syncs` names each Stripe-billed subscription whose
 * seats to bill differ from the ones recorded; this job sets the Stripe seat item (adding it, moving it
 * to the current plan's seat Price after a plan change in the portal, or removing it at zero; prorated)
 * and records the count, which the next `customer.subscription.updated` confirms.
 */

// #region The plan
/** One item of a Stripe subscription, as the planner reads it. */
export interface SeatItem {
	id: string;
	price: string;
	quantity: number;
}

/** What one subscription's seat item needs. */
export type SeatSyncStep =
	| { kind: "none" }
	| { kind: "create"; price: string; quantity: number }
	| { kind: "update"; item: string; price: string; quantity: number }
	| { kind: "delete"; item: string };

/**
 * The step that bills `wanted` seats on `seatPrice`. The seat item is the item that is not the plan's
 * base Price, so one left on another plan's seat Price by a portal plan change is found and moved.
 * Pure.
 */
export function planSeatSync(
	items: readonly SeatItem[],
	basePrice: string,
	seatPrice: string,
	wanted: number,
): SeatSyncStep {
	const seat = items.find((item) => item.price !== basePrice);
	if (!seat) {
		return wanted > 0 ? { kind: "create", price: seatPrice, quantity: wanted } : { kind: "none" };
	}
	if (wanted <= 0) return { kind: "delete", item: seat.id };
	if (seat.price !== seatPrice || seat.quantity !== wanted) {
		return { kind: "update", item: seat.id, price: seatPrice, quantity: wanted };
	}
	return { kind: "none" };
}
// #endregion

// #region Running it
/** One worklist row (`finance.claim_subscription_seat_syncs`). */
export interface SeatSyncWork {
	subscriptionId: string;
	providerRef: string;
	priceRef: string;
	seatPriceRef: string;
	billed: number;
	wanted: number;
}

/** What the job reads and writes, so a test can stand in for Stripe and the database. */
export interface SeatSyncPort {
	claim(limit: number): Promise<SeatSyncWork[]>;
	items(subscription: string): Promise<SeatItem[]>;
	apply(subscription: string, step: Exclude<SeatSyncStep, { kind: "none" }>): Promise<void>;
	record(subscriptionId: string, seats: number): Promise<void>;
}

/** One run's outcome. */
export interface SeatSyncRun {
	checked: number;
	changed: number;
	failed: number;
}

function workOf(row: Record<string, unknown>): SeatSyncWork | null {
	const s = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : null);
	const n = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);
	const subscriptionId = s(row.subscription_id);
	const providerRef = s(row.provider_ref);
	const priceRef = s(row.price_ref);
	const seatPriceRef = s(row.seat_price_ref);
	const billed = n(row.billed);
	const wanted = n(row.wanted);
	if (
		!subscriptionId || !providerRef || !priceRef || !seatPriceRef || billed === null ||
		wanted === null
	) {
		return null;
	}
	return { subscriptionId, providerRef, priceRef, seatPriceRef, billed, wanted };
}

/** The live port: the service-role doors and the platform's Stripe account. */
export function liveSeatSyncPort(stripe: Stripe = getStripe()): SeatSyncPort {
	const finance = () => getServiceClient().schema("finance");
	return {
		async claim(limit) {
			const { data, error } = await finance().rpc("claim_subscription_seat_syncs", {
				p_limit: limit,
			});
			if (error) throw new Error(`claim_subscription_seat_syncs: ${error.message}`);
			return ((data ?? []) as Record<string, unknown>[]).map(workOf).filter((
				w,
			): w is SeatSyncWork => w !== null);
		},
		async items(subscription) {
			const list = await stripe.subscriptionItems.list({ subscription, limit: 20 });
			return list.data.map((item) => ({
				id: item.id,
				price: typeof item.price === "string" ? item.price : item.price.id,
				quantity: item.quantity ?? 0,
			}));
		},
		async apply(subscription, step) {
			const proration_behavior = "create_prorations" as const;
			if (step.kind === "create") {
				await stripe.subscriptionItems.create({
					subscription,
					price: step.price,
					quantity: step.quantity,
					proration_behavior,
				});
			} else if (step.kind === "update") {
				await stripe.subscriptionItems.update(step.item, {
					price: step.price,
					quantity: step.quantity,
					proration_behavior,
				});
			} else {
				await stripe.subscriptionItems.del(step.item, { proration_behavior });
			}
		},
		async record(subscriptionId, seats) {
			const { error } = await finance().rpc("record_subscription_seats", {
				p_subscription_id: subscriptionId,
				p_seats: seats,
			});
			if (error) throw new Error(`record_subscription_seats: ${error.message}`);
		},
	};
}

/**
 * One seat-sync run over at most `limit` subscriptions. A subscription that fails is logged and left
 * for the next run (its recorded count is unchanged); the others go on.
 */
export async function runSeatSync(port: SeatSyncPort, limit: number): Promise<SeatSyncRun> {
	const work = await port.claim(limit);
	const run: SeatSyncRun = { checked: work.length, changed: 0, failed: 0 };
	for (const w of work) {
		try {
			const step = planSeatSync(
				await port.items(w.providerRef),
				w.priceRef,
				w.seatPriceRef,
				w.wanted,
			);
			if (step.kind !== "none") {
				await port.apply(w.providerRef, step);
				run.changed += 1;
			}
			await port.record(w.subscriptionId, w.wanted);
		} catch (error) {
			run.failed += 1;
			console.error(
				"[seat-sync]",
				w.subscriptionId,
				error instanceof Error ? error.message : error,
			);
		}
	}
	return run;
}

/** The cron's entry: refuses while payments are off on this host, else runs once. */
export async function syncSubscriptionSeats(limit: number): Promise<ServiceResult<SeatSyncRun>> {
	if (!isPaymentsLive()) {
		return fail(503, {
			message: "Payments are off on this server.",
			details: { reason: "payments_off" },
		});
	}
	try {
		return ok(await runSeatSync(liveSeatSyncPort(), limit));
	} catch (error) {
		console.error("[seat-sync]", error instanceof Error ? error.message : error);
		return fail(503, { message: "The seat sync couldn't run just now." });
	}
}
// #endregion
