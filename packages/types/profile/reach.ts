import { z } from "zod";

/**
 * The owner's own profile reach (Decision #680): who looked at the signed-in person's profile over a
 * recent window, as aggregates only, from `org.get_my_profile_reach` (00001040).
 *
 * `org.recent_views` keeps one row per viewer and profile (the first view, the latest, a count), so
 * these two figures are what it answers exactly. It holds no per-day history, and this read invents
 * none.
 */

// #region Reach
/** The fewest distinct viewers a window reports figures for; below it the window is floored. */
export const PROFILE_REACH_FLOOR = 3;

/** The longest window the read answers, in days. */
export const PROFILE_REACH_MAX_DAYS = 30;

/** One row of `org.get_my_profile_reach`, column for column. */
export const ProfileReachRowSchema = z.object({
	window_days: z.number().int().min(1).max(PROFILE_REACH_MAX_DAYS),
	floored: z.boolean(),
	viewers: z.number().int().min(PROFILE_REACH_FLOOR).nullable(),
	returning_viewers: z.number().int().min(0).nullable(),
});
export type ProfileReachRow = z.infer<typeof ProfileReachRowSchema>;

/**
 * The caller's own profile reach over the last {@link windowDays} days.
 *
 * - `viewers`: the distinct signed-in people whose latest view falls inside the window.
 * - `returning`: how many of them had also viewed before the window opened.
 * - Both figures are `null` while `floored` (fewer than {@link PROFILE_REACH_FLOOR} viewers).
 * - The owner's own views, a minor's views, and views a viewer cleared are never counted.
 */
export const ProfileReachSchema = z.object({
	windowDays: z.number().int().min(1).max(PROFILE_REACH_MAX_DAYS),
	floored: z.boolean(),
	viewers: z.number().int().min(PROFILE_REACH_FLOOR).nullable(),
	returning: z.number().int().min(0).nullable(),
});
export type ProfileReach = z.infer<typeof ProfileReachSchema>;
// #endregion
