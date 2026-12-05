/**
 * tab-scroll — where the page lands after a profile TAB switch (Decision #689).
 *
 * The section tabs switch IN PLACE: every section's panel is server-rendered, and the tab bar
 * shows the one asked for and moves the address along with `pushState`, so nothing above the bar
 * reloads, flickers or moves (a full document load per tab, Decision #52's anchors, threw the reader
 * back to the hero and had to restore their place across documents). What is left to decide is the
 * scroll position, by one rule:
 *
 *  - **The bar is in flow** (the reader is still above or at its natural top) → stay exactly where
 *    they are. Only the content beneath the bar changed; nothing they are looking at moved.
 *  - **The bar is pinned** (the reader is inside the old section) → land at the top of the new one,
 *    the bar pinned and the section's first row directly beneath it. A position inside the OLD
 *    section means nothing in the new one, and keeping it would drop the reader mid-way through a
 *    list they never started (or, on a shorter section, clamp to a bottom they never chose).
 *
 * Pure over numbers, so it is testable at a fixed geometry; the island supplies the DOM.
 */

/** The page's geometry at the moment of the switch, measured AFTER the new panel is shown. */
export interface TabSwitchGeometry {
	/** The current scroll position. */
	scrollY: number;
	/** The tab bar's natural document offset (its sentinel's). */
	barTop: number;
	/** The line the bar pins at, from the viewport's top. */
	pinned: number;
	/** The document's scroll range with the new panel in place. */
	maxScroll: number;
}

/** The scroll position to land at after a switch, or `null` to stay where the reader is. */
export function tabSwitchLanding(g: TabSwitchGeometry): number | null {
	const sectionTop = Math.max(0, g.barTop - g.pinned);
	// Half a pixel of slack: a bar sitting exactly on its line is in flow, not pinned.
	if (g.scrollY <= sectionTop + 0.5) return null;
	return Math.min(sectionTop, Math.max(0, g.maxScroll));
}
