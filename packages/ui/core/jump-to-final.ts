/**
 * The degradation gate on its own, so a component that only asks "does this move?" does not load the
 * spring engine. `core/motion.ts` re-exports it.
 *
 * @module
 */

/**
 * True when motion must arrive at its final state with ZERO frames elapsed.
 *
 * Two independent triggers, checked in this order and for different reasons:
 * 1. `document.hidden` — rAF, CSS transitions and CSS `@keyframes` are all frozen in a hidden or
 *    background tab, so a value that needed a frame would never arrive at all.
 * 2. Reduced motion, from either channel (§A.5): the OS `prefers-reduced-motion: reduce` query, or
 *    the in-app Settings → Appearance → Reduce motion switch, which writes
 *    `:root[data-motion="reduced"]` (CSS honours it in `styles/index.css`). Neither a media query nor
 *    an attribute selector can reach a JS integrator, so both are honoured here or not at all.
 *
 * Optional-chained `matchMedia?.` so a non-DOM environment falls through to `false`, and the caller
 * then still has a synchronous path because `createSpring` (`core/motion.ts`) degrades when
 * `requestAnimationFrame` is absent.
 *
 * It is the spring twin of `calendar/hooks/useCalendarViewport.ts`'s `scrollBehaviorFor`, which
 * gates programmatic SCROLL on the same two conditions in the same order — deliberately, so the two
 * halves of "does this move" can never answer differently.
 */
export function prefersJumpToFinal(): boolean {
	if (typeof document !== "undefined") {
		if (document.hidden) return true;
		if (document.documentElement?.dataset?.motion === "reduced") return true;
	}
	return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;
}
