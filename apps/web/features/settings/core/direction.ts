import { type LayoutDirection, resolveLayoutDirection } from "@projective/types/org";

/**
 * direction — which `<html dir>` the account's own direction paints, and when it must not.
 *
 * The account's direction reaches the client from the access token's presentation claim (Decision
 * #341, ruling E1 Q9) through Settings → Language. In development the Dev Context Switcher's
 * direction axis simulates a layout and writes `dir` itself; while that override is on it wins over
 * the account's direction, so opening Settings never flips a simulated right-to-left page back. Pure:
 * the caller passes the seam it read (`readDevSeam()`, `null` when no override is on).
 */

// #region Resolution
/**
 * The direction axis of an active Dev Context Switcher override, as `readDevSeam()` reports it
 * (`DevLayoutDirection`, the same three values as {@link LayoutDirection}).
 */
export interface DirectionSeam {
	layoutDirection: LayoutDirection;
}

/**
 * The direction to paint for the account's `dir` + `locale`, or `null` when the dev seam owns the
 * document's direction and the account's must leave it alone. `auto` resolves by the locale's script.
 */
export function paintedDirection(
	dir: LayoutDirection,
	locale: string,
	seam: DirectionSeam | null,
): "ltr" | "rtl" | null {
	return seam ? null : resolveLayoutDirection(dir, locale);
}
// #endregion
