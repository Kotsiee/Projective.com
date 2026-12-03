/**
 * How the Entity View media stage frames one picture (`DESIGN_SYSTEM.md` §D.8.0).
 *
 * The stage is a bounded 16:10 box and the asset is arbitrary uploaded work, so no single fit is right
 * for every picture:
 *
 * - `cover` fills the box edge to edge. Only a LANDSCAPE picture whose own ratio sits near the box's
 *   may take it, because then the crop is a thin band off two edges rather than a cut through the
 *   subject. Inside {@link COVER_RATIO_MIN}–{@link COVER_RATIO_MAX} against a 1.6 box, the most a
 *   picture can lose is about a fifth of one axis, split between its two edges.
 * - `contain` letterboxes the picture inside an inset against the stage ground. A square mark, a
 *   portrait poster, a tall infographic or a very wide banner keeps every edge and every headline,
 *   which is the one thing this surface must not trim: the buyer is looking at it to decide.
 *
 * An unmeasured picture is `contain` — the answer that can never crop.
 */

// #region Bounds
/** The narrowest picture (width ÷ height) the stage fills edge to edge. */
export const COVER_RATIO_MIN = 1.35;
/** The widest picture (width ÷ height) the stage fills edge to edge. */
export const COVER_RATIO_MAX = 1.95;
// #endregion

// #region Fit
/** The two ways the stage frames a picture. */
export type StageFit = "cover" | "contain";

/**
 * The fit for a picture of these natural dimensions.
 *
 * Non-finite or non-positive dimensions — an image that has not decoded, an SVG with no intrinsic
 * size, a broken source — answer `contain`, because guessing `cover` for an unknown shape is the only
 * way this function could crop something it has not seen.
 */
export function stageFitFor(naturalWidth: number, naturalHeight: number): StageFit {
	if (!(naturalWidth > 0) || !(naturalHeight > 0)) return "contain";
	if (!Number.isFinite(naturalWidth) || !Number.isFinite(naturalHeight)) return "contain";
	const ratio = naturalWidth / naturalHeight;
	return ratio >= COVER_RATIO_MIN && ratio <= COVER_RATIO_MAX ? "cover" : "contain";
}
// #endregion
