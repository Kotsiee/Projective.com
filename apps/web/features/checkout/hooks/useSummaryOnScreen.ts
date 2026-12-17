import type { RefObject } from "preact";
import { useEffect } from "preact/hooks";
import { summaryOnScreen } from "../core/basket-state.ts";

/**
 * useSummaryOnScreen — the basket body's scroll probe: publishes whether the summary card's Total and
 * its Proceed to Checkout are wholly visible, so the footer band can yield its own copies of the two
 * (Decision #747, amending #434 (B)).
 *
 * Below 58rem the card falls beneath the lines, and the band's Total and ghost Checkout are what keep
 * a figure and a route on screen while the reader is in the lines. Once the reader reaches the card,
 * the band repeated both; now each yields while its twin is on screen: moved, never duplicated. The
 * CSS scopes the yield to that width (`basket-bands.css`), so the sticky-column layout above it,
 * where #434 (B) already hides the band's Total and keeps its ghost Checkout, is unchanged.
 *
 * **The visible strip is measured off the two bands, never assumed.** Its top is the header band's
 * bottom edge (`.cko-band`) and its bottom is the footer band's top edge (`.cko-rig`); a shell that
 * moves either band moves the strip with it. With no footer band rendered there is nothing to yield,
 * so the probe reports neither fact.
 *
 * **No hysteresis is needed, unlike `useMigratingHeader`.** The band's Total yields by `visibility`
 * and keeps its box, and the Checkout pill is shorter than that box, so a yield changes no band
 * height: the strip does not move when the state flips, and the edge cannot chatter.
 *
 * **Focus is never dropped.** While the band's Checkout holds keyboard focus the probe will not yield
 * it: hiding a focused control sends focus to the document, and the reader who tabbed to it would
 * lose their place.
 *
 * **A scroll listener, not an IntersectionObserver**, for the reason `useMigratingHeader` records:
 * the product runs the mechanism this repo can verify. It listens in the capture phase so a scrolling
 * frame element counts as much as the window, and a `ResizeObserver` on the body re-measures when a
 * line is removed or a notice appears, which moves the card without any scroll.
 */
export function useSummaryOnScreen(
	root: RefObject<HTMLElement | null>,
	figures: RefObject<HTMLElement | null>,
	commit: RefObject<HTMLElement | null>,
): void {
	useEffect(() => {
		const measure = (): void => {
			const rig = document.querySelector<HTMLElement>(".cko-rig");
			if (!rig || rig.getClientRects().length === 0) {
				publish(false, false);
				return;
			}
			const band = document.querySelector<HTMLElement>(".cko-band");
			const ceiling = band && band.getClientRects().length > 0
				? band.getBoundingClientRect().bottom
				: 0;
			const floor = rig.getBoundingClientRect().top;

			const total = within(figures.current, ceiling, floor);
			const focused = document.activeElement?.closest(".cko-rig__cta") ?? null;
			const cta = focused ? summaryOnScreen.peek().commit : within(commit.current, ceiling, floor);
			publish(total, cta);
		};

		measure();
		document.addEventListener("scroll", measure, { passive: true, capture: true });
		globalThis.addEventListener("resize", measure);
		const resize = typeof ResizeObserver === "undefined"
			? null
			: new ResizeObserver(() => measure());
		if (resize && root.current) resize.observe(root.current);
		return () => {
			document.removeEventListener("scroll", measure, { capture: true });
			globalThis.removeEventListener("resize", measure);
			resize?.disconnect();
			publish(false, false);
		};
	}, []);
}

/** Whether an element is rendered and lies wholly between the two band edges. */
function within(node: HTMLElement | null, ceiling: number, floor: number): boolean {
	if (!node || node.getClientRects().length === 0) return false;
	const box = node.getBoundingClientRect();
	return box.top >= ceiling && box.bottom <= floor;
}

/** Write the pair only when it changed, so a scroll that moves nothing re-renders nothing. */
function publish(total: boolean, commit: boolean): void {
	const prev = summaryOnScreen.peek();
	if (prev.total === total && prev.commit === commit) return;
	summaryOnScreen.value = { total, commit };
}
