/**
 * viewport-segments — the parts a fold or a hinge splits the viewport into (DESIGN_SYSTEM.md §D.16).
 *
 * One reader for everything in script that must keep off a crease: the anchored panels (`useFloating`),
 * the lane that stands open in a pane (`useFoldPane`) and the app's posture detector. The stylesheets ask
 * the same question with the same two media queries, so script and CSS divide at the same moment.
 *
 * Only Chromium reports segments. Every function here reads a missing API as "one undivided screen".
 */

// #region Queries
/** Two panes side by side: the fold runs down the screen. The stylesheets' own query. */
export const SIDE_BY_SIDE_QUERY = "(horizontal-viewport-segments: 2)";

/** One pane above the other: the fold runs across the screen. The stylesheets' own query. */
export const STACKED_QUERY = "(vertical-viewport-segments: 2)";
// #endregion

// #region Geometry
/** One undivided part of the viewport, in CSS pixels from its top left corner. */
export interface SegmentRect {
	left: number;
	top: number;
	right: number;
	bottom: number;
}

/** Which way the fold runs on the screen as it is held now. */
export type FoldAxis = "none" | "vertical" | "horizontal";

/** The part of `globalThis` that is read, every piece of it optional. */
export interface SegmentScope {
	viewport?: { segments?: ArrayLike<SegmentRect> | null } | null;
}

/**
 * The viewport's segments, first to last in reading order of a left-to-right page: left before right, top
 * before bottom. Empty where the browser does not report them, which is not the same as one segment: a
 * browser that says "one" has said there is no fold to avoid.
 */
export function viewportSegments(
	scope: SegmentScope = globalThis as SegmentScope,
): readonly SegmentRect[] {
	const segments = scope.viewport?.segments;
	return segments ? Array.from(segments) : [];
}

/**
 * The way the fold runs between two segments. `none` for one segment, and for three or more: no layout
 * here is drawn for a screen in three parts, and the stylesheets' queries do not match one either.
 */
export function foldAxisOf(segments: readonly SegmentRect[]): FoldAxis {
	if (segments.length !== 2) return "none";
	const [first, second] = segments;
	return second.left >= first.right ? "vertical" : "horizontal";
}

/**
 * The segment `box` is in, by its centre, or `null` on an undivided screen. A box whose centre is in the
 * hinge itself belongs to the nearer segment.
 */
export function segmentAround(
	segments: readonly SegmentRect[],
	box: SegmentRect,
): SegmentRect | null {
	if (foldAxisOf(segments) === "none") return null;
	const x = (box.left + box.right) / 2;
	const y = (box.top + box.bottom) / 2;
	const away = (s: SegmentRect): number =>
		Math.max(s.left - x, x - s.right, 0) + Math.max(s.top - y, y - s.bottom, 0);
	const [first, second] = segments;
	return away(second) < away(first) ? second : first;
}

/**
 * Where a `size` box placed at `at` goes to be wholly in one segment, `margin` clear of its edges: the
 * segment `beside` is in, which is the thing the box belongs to, or its own when it belongs to nothing.
 * On an undivided screen it stays where it is.
 */
export function keepOffFold(
	at: { x: number; y: number },
	size: { width: number; height: number },
	margin: number,
	beside: SegmentRect = {
		left: at.x,
		top: at.y,
		right: at.x + size.width,
		bottom: at.y + size.height,
	},
	segments: readonly SegmentRect[] = viewportSegments(),
): { x: number; y: number } {
	const pane = segmentAround(segments, beside);
	if (!pane) return at;
	const within = (from: number, length: number, start: number, end: number): number =>
		Math.max(start + margin, Math.min(from, end - margin - length));
	return {
		x: within(at.x, size.width, pane.left, pane.right),
		y: within(at.y, size.height, pane.top, pane.bottom),
	};
}
// #endregion
