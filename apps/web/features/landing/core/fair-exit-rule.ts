/**
 * fair-exit-rule — the Fair Exit rule as the landing states it (Decision #338 ruling P1, Decision #594),
 * in one place, so the payments demo, the Payment protection section and the FAQ can never restate a
 * different tier set again (RED L-19). Kept dependency-free so the demo chunk ships no schema; the
 * parity test (`fair-exit-rule.test.ts`) pins every value to `@projective/types/projects` and to the
 * seeded contest window.
 *
 *   - The server derives a FLOOR for the work — the least it has earned, from the time passed and the
 *     work sent in — at 0, 50 or 100 % (`projects.fn_fair_exit_floor`).
 *   - The client's pick only raises it, from 0, 25, 50, 75 or 100 %; the work settles at the higher.
 *   - The money then waits out a contest window (`fair_exit_contest_hours`, 48) before it settles, so
 *     the team can contest the tier; the client's refund arrives when it closes.
 */

/** The tiers a Fair Exit settles at, in percent (`FAIR_EXIT_TIERS`, `@projective/types/projects`). */
export const FAIR_EXIT_TIERS = [0, 25, 50, 75, 100] as const;

/** One of {@link FAIR_EXIT_TIERS}. */
export type FairExitTier = typeof FAIR_EXIT_TIERS[number];

/** The floors the server derives, in percent (`FairExitFloorTier`, `@projective/types/projects`). */
export const FAIR_EXIT_FLOOR_TIERS = [0, 50, 100] as const;

/** One of {@link FAIR_EXIT_FLOOR_TIERS}. */
export type FairExitFloorTier = typeof FAIR_EXIT_FLOOR_TIERS[number];

/** The contest window's length in hours (the seeded `fair_exit_contest_hours`). */
export const CONTEST_WINDOW_HOURS = 48;

/** Whether `value` is one of the {@link FAIR_EXIT_TIERS}. */
export function isFairExitTier(value: unknown): value is FairExitTier {
	return FAIR_EXIT_TIERS.includes(value as FairExitTier);
}

/** The tiers a client may pick over a floor: those at or above it. */
export function tiersFrom(floor: FairExitFloorTier): FairExitTier[] {
	return FAIR_EXIT_TIERS.filter((tier) => tier >= floor);
}

/** Tiers as the copy writes them: "0%, 25%, 50%, 75% or 100%". */
export function tierList(tiers: readonly number[] = FAIR_EXIT_TIERS): string {
	const words = tiers.map((tier) => `${tier}%`);
	if (words.length <= 1) return words.join("");
	return `${words.slice(0, -1).join(", ")} or ${words[words.length - 1]}`;
}

/** "the 48-hour contest window". */
export function contestWindowPhrase(hours: number = CONTEST_WINDOW_HOURS): string {
	return `the ${hours}-hour contest window`;
}
