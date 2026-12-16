import {
	deadlineFit,
	DEFAULT_JOB_DAYS,
	type DeliveryForecast,
	deliveryForecast,
	type DeliveryRecord,
	type ExploreItem,
	type ExploreParams,
} from "@projective/types/explore";
import type { RankingWeights } from "./ranking.ts";

/**
 * deadline — what a client's date does to a search (PRODUCT_SPEC §Search & Discovery, Decision #769).
 *
 * A client who says when they need the work (`?delivery=`, in days) still sees everyone. Each seller's likely
 * delivery date comes from the work they already hold and how they usually deliver, and a result that would
 * arrive late keeps less of its score, so it moves down and says by how much it would be late. Without a date
 * nothing here runs: how busy a seller is never changes their place on its own.
 *
 * Pure over the catalogue's {@link DeliveryInputs}: the score is the same for every viewer.
 */

// #region Inputs
/** What a likely delivery date is worked out from, for one service or one seller's profile. */
export interface DeliveryInputs {
	/** The job's length in days, as the seller states it. */
	jobDays: number;
	/** The owner's work in hand and usual speed. */
	record: DeliveryRecord;
}

/** The stated length of a service's job, or a week when it states none. */
export function serviceJobDays(turnaroundDays: number | null | undefined): number {
	return turnaroundDays ?? DEFAULT_JOB_DAYS;
}

/**
 * The job a seller's own profile is dated on: the shortest of their listed services. With none listed they
 * have promised no length at all, so only the work they already hold counts.
 */
export function profileJobDays(serviceDays: readonly number[]): number {
	return serviceDays.length > 0 ? Math.min(...serviceDays) : 0;
}

/** The days the client gave, or `null` when the search names no date. */
export function neededWithinDays(params: Pick<ExploreParams, "filters">): number | null {
	const days = Number(params.filters.delivery?.[0]);
	return Number.isFinite(days) && days > 0 ? days : null;
}
// #endregion

// #region The lens
/** One search's deadline, over the catalogue's delivery inputs. */
export interface DeadlineLens {
	/** The share of its score an item keeps, 0–1: 1 when it would be on time, or has no delivery to date. */
	fit(id: string): number;
	/** The item's likely delivery against the client's date; `undefined` where there is none to predict. */
	forecast(id: string): DeliveryForecast | undefined;
}

/**
 * The {@link DeadlineLens} for `params`, or `null` without a date. The rate is the live `deadline_fit`
 * coefficient, so switching that off in `search.search_weights` leaves the dates and stops the re-ordering.
 */
export function deadlineLens(
	params: Pick<ExploreParams, "filters">,
	deliveryById: ReadonlyMap<string, DeliveryInputs>,
	weights: RankingWeights,
	nowMs: number,
): DeadlineLens | null {
	const within = neededWithinDays(params);
	if (within === null) return null;
	const cache = new Map<string, DeliveryForecast | undefined>();
	const forecast = (id: string): DeliveryForecast | undefined => {
		if (cache.has(id)) return cache.get(id);
		const inputs = deliveryById.get(id);
		const dated = inputs && deliveryForecast(inputs.jobDays, inputs.record, within, nowMs);
		cache.set(id, dated);
		return dated;
	};
	return {
		forecast,
		fit: (id) => deadlineFit(forecast(id)?.lateDays ?? 0, within, weights.deadline_fit),
	};
}

/** `score` after the deadline. A score at or under zero stands: lateness never lifts a penalised seller. */
export function datedScore(score: number, fit: number): number {
	return score > 0 ? score * fit : score;
}

/** `items` carrying their likely delivery dates, in the same order; the catalogue's own items are not changed. */
export function withForecasts<T extends ExploreItem>(
	items: readonly T[],
	lens: DeadlineLens | null,
): T[] {
	if (!lens) return [...items];
	return items.map((item) => {
		const forecast = lens.forecast(item.id);
		return forecast ? { ...item, forecast } : item;
	});
}
// #endregion
