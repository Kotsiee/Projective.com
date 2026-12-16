import { z } from "zod";

/**
 * explore.delivery-forecast — when a seller would likely deliver a job, and what that does to their place
 * in search when a client says when they need it (PRODUCT_SPEC §Search & Discovery; Decision #769).
 *
 * Nothing here limits how much work anyone takes. A seller's queue only moves their predicted date, and the
 * date only counts when the client gives one. The figures behind it are measured, never typed: they come
 * from `org.entity_standing` (`org.fn_refresh_delivery_inputs`), projected by `org.profiles_index`.
 */

// #region Inputs
/** How a seller delivers: `org.entity_standing`'s three forecast columns. */
export interface DeliveryRecord {
	/** When the work they hold should be finished, at their own pace; `null` with none in hand. */
	busyUntil: string | null;
	/** Promised days delivered in one day of work; above 1 carries jobs side by side on time. */
	pace: number;
	/** How long a job takes them beside what they promised; 1 is exactly as promised. */
	ratio: number;
}

/** Somebody with no work in hand who delivers as promised: how a seller with no history yet reads. */
export const FRESH_DELIVERY_RECORD: DeliveryRecord = { busyUntil: null, pace: 1, ratio: 1 };

/** The length a job is taken to be, in days, when the seller states no delivery time. */
export const DEFAULT_JOB_DAYS = 7;
// #endregion

// #region The prediction
const DAY_MS = 86_400_000;

/** A stored figure, or 1 when it is missing or cannot divide a job. */
const usable = (figure: number): number => Number.isFinite(figure) && figure > 0 ? figure : 1;

/**
 * The days from now until this seller would likely deliver a job they promise in `jobDays`, in whole days
 * and at least one: the longer of the job at their usual speed (`ratio`) and the job taken after the work
 * they already hold, at the rate they get through work (`pace`).
 */
export function predictedDeliveryDays(
	jobDays: number,
	record: DeliveryRecord,
	nowMs: number,
): number {
	const job = Math.max(1, jobDays);
	const busyMs = record.busyUntil === null ? 0 : Date.parse(record.busyUntil) - nowMs;
	const queue = Number.isFinite(busyMs) ? Math.max(0, busyMs / DAY_MS) : 0;
	const days = Math.max(job * usable(record.ratio), queue + job / usable(record.pace));
	return Math.max(1, Math.ceil(days - 1e-6));
}

/** A result's likely delivery against the date the client gave. */
export const DeliveryForecastSchema = z.object({
	/** Days from now until the likely delivery. */
	days: z.number().int().min(1),
	/** The likely delivery day, `YYYY-MM-DD`. */
	date: z.string(),
	/** Days after the client's date; 0 when it would be on time. */
	lateDays: z.number().int().min(0),
});
export type DeliveryForecast = z.infer<typeof DeliveryForecastSchema>;

/** The {@link DeliveryForecast} of one job for a client who needs it within `neededWithinDays`. */
export function deliveryForecast(
	jobDays: number,
	record: DeliveryRecord,
	neededWithinDays: number,
	nowMs: number,
): DeliveryForecast {
	const days = predictedDeliveryDays(jobDays, record, nowMs);
	return {
		days,
		date: new Date(nowMs + days * DAY_MS).toISOString().slice(0, 10),
		lateDays: Math.max(0, days - neededWithinDays),
	};
}
// #endregion

// #region The effect on rank
/** The share of a result's score one day late takes off, on a two-day deadline (`deadline_fit`, 00005050). */
export const DEADLINE_FIT_RATE = 0.15;
/** The least a late result keeps of its score, so a strong seller is moved down and never hidden. */
export const DEADLINE_FIT_FLOOR = 0.2;

/**
 * What a result keeps of its score when it would likely arrive `lateDays` after the client's date: 1 on
 * time, then less for each day late, and less harshly the longer the deadline was. Against two days, one
 * day late keeps 85 % and three days 55 %; against eight days, one day late keeps 92.5 %.
 */
export function deadlineFit(
	lateDays: number,
	neededWithinDays: number,
	rate: number = DEADLINE_FIT_RATE,
): number {
	if (lateDays <= 0) return 1;
	const scale = Math.sqrt(2 / Math.max(1, neededWithinDays));
	return Math.max(DEADLINE_FIT_FLOOR, 1 - rate * lateDays * scale);
}
// #endregion
