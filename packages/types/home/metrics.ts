/**
 * `home` metrics — the few figures the command center derives itself, each from facts another read
 * already answered. Pure and clock-explicit, so the server decides them once and the client paints.
 */

// #region Join window
/**
 * When a meeting room's join opens and whether `now` is inside it: from `leadMinutes` before the
 * start (`session_join_lead_minutes`) until the end, the rule `scheduling.room_join` enforces. The
 * room re-checks on joining; this only decides whether to offer the button.
 */
export function joinWindowAt(
	startMs: number,
	endMs: number,
	leadMinutes: number,
	now: number,
): { opensAt: number; isWithin: boolean } {
	const opensAt = startMs - Math.max(0, leadMinutes) * 60_000;
	return { opensAt, isWithin: now >= opensAt && now < endMs };
}
// #endregion

// #region Bench re-hire
/** A bench entry's one fact this needs: how many engagements the business has had with them. */
export interface BenchEngagements {
	engagements: number;
}

/**
 * A business's bench in three figures: how many it has hired, how many it hired again (two or more
 * engagements), and that share as a whole percentage. An empty bench reads 0% rather than dividing
 * by nothing.
 */
export function benchRehire(
	entries: readonly BenchEngagements[],
): { size: number; rehired: number; rehireRatePct: number } {
	const size = entries.length;
	const rehired = entries.filter((e) => e.engagements >= 2).length;
	return { size, rehired, rehireRatePct: size === 0 ? 0 : Math.round((rehired / size) * 100) };
}
// #endregion

// #region Completeness
/** The share of `done` out of `total` as a whole percentage, `null` when there is nothing to count. */
export function percentDone(done: number, total: number): number | null {
	if (total <= 0) return null;
	return Math.max(0, Math.min(100, Math.round((done / total) * 100)));
}
// #endregion
