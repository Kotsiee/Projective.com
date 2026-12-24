/**
 * focus-clear — on a phone, what the keyboard reaches is never left under a pinned bar
 * (DESIGN_SYSTEM.md §D.3, WCAG 2.4.11). A browser scrolls a focused control only as far as the edge of
 * the screen, which is where the top bar, a page's own band and the bottom bar are. The phone's shell is
 * also what a desktop draws when it is zoomed to 400%, so a keyboard is at home here.
 *
 * The page is moved after the fact, by what covers the control. Room kept in advance (`scroll-padding`)
 * would count for the pinned bars' own controls too, and a browser asked to bring one of those out from
 * under it scrolls the page to where the bar began.
 */
import { PHONE_QUERY } from "./shell-tier.ts";

// #region Geometry
/** The top and bottom edges of a box on the screen. */
export interface Edges {
	top: number;
	bottom: number;
}

/** The air left between a focused control and the bar it was moved out from under. */
export const FOCUS_GAP_PX = 8;

/**
 * How far to scroll so `target` is clear of `cover`: up from under a bar pinned at the top of the screen,
 * down from under one at its foot. A target taller than half the screen is a region, not a control, and
 * the browser's own answer stands.
 */
export function scrollToClear(target: Edges, cover: Edges, viewHeight: number): number {
	if (target.bottom - target.top > viewHeight / 2) return 0;
	const over = (cover.top + cover.bottom) / 2 < viewHeight / 2;
	return over
		? Math.min(target.top - cover.bottom - FOCUS_GAP_PX, 0)
		: Math.max(target.bottom - cover.top + FOCUS_GAP_PX, 0);
}
// #endregion

// #region Page
/** Each move can bring the top bar back or meet a second band, so the control is looked at again. */
const LOOKS = 4;

/** The pinned part `el` is in, if any. */
function pinnedPart(el: Element | null): Element | null {
	for (let at = el; at; at = at.parentElement) {
		if (at.matches(".ui-bottom-nav") || getComputedStyle(at).position === "sticky") return at;
	}
	return null;
}

/** The pinned part drawn over either end of `target`. */
function coverOf(target: Element): Element | null {
	const { left, right, top, bottom } = target.getBoundingClientRect();
	const x = (left + right) / 2;
	for (const y of [top + 1, bottom - 1]) {
		const hit = document.elementFromPoint(x, y);
		if (!hit || target.contains(hit) || hit.contains(target)) continue;
		const pinned = pinnedPart(hit);
		if (pinned && !pinned.contains(target)) return pinned;
	}
	return null;
}

/** Keep what the keyboard focuses in the page clear of the pinned bars. Returns the undo. */
export function bindFocusClear(): () => void {
	const shell = document.querySelector<HTMLElement>(".ui-app-shell");
	if (!shell) return () => {};
	const phone = globalThis.matchMedia(PHONE_QUERY);
	let frame = 0;

	const look = (target: Element, left: number): void => {
		if (left === 0 || document.activeElement !== target) return;
		// A bar on its way is judged where it is going, not where this frame finds it.
		for (const move of shell.getAnimations({ subtree: true })) {
			if ((move as CSSTransition).transitionProperty === "top") move.finish();
		}
		const cover = coverOf(target);
		if (!cover) return;
		const by = scrollToClear(
			target.getBoundingClientRect(),
			cover.getBoundingClientRect(),
			globalThis.innerHeight,
		);
		if (by === 0) return;
		globalThis.scrollBy({ top: by, behavior: "instant" });
		frame = requestAnimationFrame(() => look(target, left - 1));
	};
	const onFocus = (e: FocusEvent): void => {
		const target = e.target as Element;
		if (!phone.matches || !target.matches(":focus-visible") || pinnedPart(target)) return;
		cancelAnimationFrame(frame);
		frame = requestAnimationFrame(() => look(target, LOOKS));
	};

	shell.addEventListener("focusin", onFocus);
	return () => {
		cancelAnimationFrame(frame);
		shell.removeEventListener("focusin", onFocus);
	};
}
// #endregion
