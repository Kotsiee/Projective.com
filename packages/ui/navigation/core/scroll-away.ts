/**
 * scroll-away — when the phone's top bar leaves and when it comes back (DESIGN_SYSTEM.md §D.3). Reading
 * down a page puts the bar away; the first move back up brings it in, wherever the reader is.
 *
 * It is two states, not a position followed frame by frame: the page's own scrolling stays the
 * browser's, script writes one attribute at each turn, and the stylesheet carries the bar and every band
 * pinned under it to their new places together. A turn half-way through is a transition reversed.
 */

import { PHONE_QUERY } from "./shell-tier.ts";

// #region Model
/** Where the page is at one scroll event. */
export interface ScrollSample {
	/** How far the page is scrolled. A rubber-band reports less than none or more than all of it. */
	y: number;
	/** The page's whole height. */
	pageHeight: number;
	/** The height of the part in view. */
	viewHeight: number;
}

/** What the bar does, and what the next sample is read against. */
export interface ScrollAwayState {
	/** Whether the bar is out of sight. */
	away: boolean;
	/** The last position, inside the page's ends. */
	y: number;
	pageHeight: number;
	/** The furthest point reached the way the reader last settled: highest while shown, lowest while away. */
	turn: number;
}

/** How far down the reader goes before the bar leaves, so a nudge does not take it. */
export const LEAVE_AFTER_PX = 24;

/** How far up brings it back: no more than the shake of a resting thumb. */
export const RETURN_AFTER_PX = 4;

/** Where the page is, inside its own ends: the bounce past either is not a change of direction. */
function settled({ y, pageHeight, viewHeight }: ScrollSample): number {
	return Math.min(Math.max(y, 0), Math.max(pageHeight - viewHeight, 0));
}

/** The bar in sight, with the page where `sample` finds it. */
export function barInSight(sample: ScrollSample): ScrollAwayState {
	const y = settled(sample);
	return { away: false, y, pageHeight: sample.pageHeight, turn: y };
}

/**
 * The state after one scroll event.
 *
 * - Content that lands above the reader moves the page by exactly what it added. They did not scroll, so
 *   nothing changes.
 * - A move longer than the screen is a jump (a restored position, an anchor, back to the top): the bar is
 *   in sight at the end of it, since the reader has just arrived somewhere.
 * - `held` keeps the bar while something in it is in use. It is asked only when the bar would leave.
 */
export function nextScrollAway(
	state: ScrollAwayState,
	sample: ScrollSample,
	barHeight: number,
	held: () => boolean = () => false,
): ScrollAwayState {
	const y = settled(sample);
	const moved = y - state.y;
	const grown = sample.pageHeight - state.pageHeight;
	const at = { y, pageHeight: sample.pageHeight };

	if (grown !== 0 && Math.abs(moved - grown) <= 1) {
		return { ...at, away: state.away, turn: state.turn + moved };
	}
	if (y === 0 || Math.abs(moved) > sample.viewHeight) return barInSight(sample);

	if (state.away) {
		const turn = Math.max(state.turn, y);
		return turn - y > RETURN_AFTER_PX ? barInSight(sample) : { ...at, away: true, turn };
	}
	const turn = Math.min(state.turn, y);
	const leaves = y - turn > LEAVE_AFTER_PX && y > barHeight && !held();
	return leaves ? { ...at, away: true, turn: y } : { ...at, away: false, turn };
}
// #endregion

// #region Page
/** On the shell while its bar is out of sight. */
export const TOPBAR_AWAY_ATTRIBUTE = "data-topbar-away";

/** In use: a control of the bar's has the keyboard, or something it opened is still open. */
const IN_USE = ':focus-visible, [aria-expanded="true"]';

/**
 * Let the page's top bar scroll away, if the page asked for it (`ShellPhoneBar.scrollAway`) and only on a
 * phone. Returns the undo.
 *
 * The keyboard brings the bar back in one step, so a focused control is never off the screen (WCAG
 * 2.4.11). A browser scrolls to a control before it says it has focused it, and for one in a bar that is
 * away that means back up the page to where the bar began. So a Tab that could land there puts the bar in
 * its place first: any Tab going back, and one going forward from outside the page's own content. Nothing is read while the page is pinched larger: a finger panning about a magnified
 * page is not reading down it.
 */
export function bindScrollAwayBar(): () => void {
	const shell = document.querySelector<HTMLElement>(".ui-app-shell");
	const bar = shell?.querySelector<HTMLElement>(":scope > .ui-shell-topbar[data-scroll-away]");
	if (!shell || !bar) return () => {};

	const phone = globalThis.matchMedia(PHONE_QUERY);
	const sample = (): ScrollSample => ({
		y: globalThis.scrollY,
		pageHeight: document.documentElement.scrollHeight,
		viewHeight: globalThis.innerHeight,
	});
	const held = (): boolean => bar.querySelector(IN_USE) !== null;

	let state = barInSight(sample());
	let barHeight = bar.offsetHeight;

	const settle = (next: ScrollAwayState): void => {
		if (next.away !== state.away) shell.toggleAttribute(TOPBAR_AWAY_ATTRIBUTE, next.away);
		state = next;
	};
	const onScroll = (): void => {
		if (!phone.matches || (globalThis.visualViewport?.scale ?? 1) > 1.01) return;
		settle(nextScrollAway(state, sample(), barHeight, held));
	};
	const show = (): void => settle(barInSight(sample()));
	const place = (): void => {
		show();
		for (const move of bar.getAnimations()) move.finish();
	};
	const onKey = (e: KeyboardEvent): void => {
		if (e.key !== "Tab" || !state.away) return;
		if (e.shiftKey || !document.activeElement?.closest(".ui-app-shell__content")) place();
	};
	const onWidth = (): void => {
		barHeight = bar.offsetHeight;
		show();
	};

	globalThis.addEventListener("scroll", onScroll, { passive: true });
	document.addEventListener("keydown", onKey, true);
	bar.addEventListener("focusin", place);
	phone.addEventListener("change", onWidth);
	return () => {
		globalThis.removeEventListener("scroll", onScroll);
		document.removeEventListener("keydown", onKey, true);
		bar.removeEventListener("focusin", place);
		phone.removeEventListener("change", onWidth);
		shell.removeAttribute(TOPBAR_AWAY_ATTRIBUTE);
	};
}
// #endregion
