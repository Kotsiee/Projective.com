/**
 * Pure geometry for {@link TabScroller} (`components/TabScroller.tsx`). The reached-end and wheel
 * rules are `ScrollRail`'s own (`layout/core/scroll-rail.ts`), so the two rails feel the same.
 */

/** Sub-pixel slack between a fractional tab width and a rounded box. */
export const OVERFLOW_SLACK_PX = 1;

/** The share of the visible tabs one chevron press travels: the last tab seen stays as the anchor. */
export const TAB_PAGE_RATIO = 0.75;

/**
 * Whether the tabs need more room than the scroller has. `room` is the whole scroller's width, the
 * chevrons' room included, so drawing them never feeds back into the answer.
 */
export function tabsOverflow(tabsWidth: number, room: number): boolean {
	return room > 0 && tabsWidth > room + OVERFLOW_SLACK_PX;
}

/** How far one chevron press scrolls, in CSS pixels. */
export function tabPage(viewport: number): number {
	return Math.round(Math.max(0, viewport) * TAB_PAGE_RATIO);
}

/** The `scrollBy` distance that brings a tab wholly into the track, or `0` when it already is. */
export function revealOffset(
	track: { left: number; right: number },
	tab: { left: number; right: number },
): number {
	if (tab.left < track.left) return Math.floor(tab.left - track.left);
	if (tab.right > track.right) {
		// A tab wider than the track shows its leading edge.
		return Math.ceil(Math.min(tab.right - track.right, tab.left - track.left));
	}
	return 0;
}
