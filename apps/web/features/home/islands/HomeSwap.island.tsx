import type { JSX } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { useSignal } from "@preact/signals";
import type { HomeTab } from "@projective/types/home";
import { startPartialSwap } from "@web/utils/partial-swap.ts";
import { announceHomeNavStart, homeTabLabel, homeTabOf, onHomeNav } from "../core/home-nav.ts";
import { HomeTabSkeleton } from "../components/HomeTabSkeleton.tsx";

// #region Stylesheet carrier
import "../styles/home-swap.css";
// #endregion

/**
 * HomeSwap — `/home`'s swap host (Decision #704, on #699's rules). It sits first in `.home-frame`,
 * OUTSIDE the `home-body` partial, so it persists across every swap. The client navigation runtime
 * does the swap itself and the shared engine (`startPartialSwap`) runs everything around it:
 * starting only on a click the runtime took or a `popstate` onto its entry, `aria-busy` and the
 * progress line, the skeleton gate with the answered-skip, the full-load fallback, the off-Home and
 * offline decline, and focus to the arriving heading. This island gives it Home's parts:
 *
 * - **Owns** the three tab addresses (`/home`, `/home/activity`, `/home/analytics`) and nothing else.
 * - **Start.** A polite status says which tab is loading, and `pj:home-nav-start` tells the page tabs
 *   where the swap is going, so they point there at once.
 * - **Skeleton.** Past the gate, the old body leaves the flow (`data-swap="skeleton"` on the frame) and
 *   the destination tab's placeholder takes its place.
 * - **End.** The new body's `HomeNavSync` announces itself on mount; the engine settles and the status
 *   names the arrival.
 */

export interface HomeSwapProps {
	/** Whether the home is a seller's: which regions the Overview's and Analytics' placeholders draw. */
	seller: boolean;
	/** Whether the home is a person's own: their Analytics has one more figure. */
	person: boolean;
}

export default function HomeSwap(props: HomeSwapProps): JSX.Element {
	const rootRef = useRef<HTMLDivElement>(null);
	/** The tab the placeholder draws while it shows; `null` when the old body or the answer is on screen. */
	const skeleton = useSignal<HomeTab | null>(null);
	const said = useSignal("");

	useEffect(() => {
		const frame = rootRef.current?.parentElement ?? null;

		const swap = startPartialSwap({
			frame,
			owns: (url) => homeTabOf(url.pathname) !== null,
			onStart: (dest) => {
				const tab = homeTabOf(dest.pathname);
				if (!tab) return;
				said.value = `Loading ${homeTabLabel(tab)}`;
				announceHomeNavStart({ tab });
			},
			onSkeleton: (dest) => {
				skeleton.value = homeTabOf(dest.pathname);
			},
			onSettle: () => {
				skeleton.value = null;
			},
			heading: () => frame?.querySelector<HTMLElement>(":scope > :not(.home-swap) h2") ?? null,
		});

		const offNav = onHomeNav((detail) => {
			if (swap.arrive()) said.value = detail.label;
		});

		return () => {
			offNav();
			swap.dispose();
		};
	}, []);

	const tab = skeleton.value;
	return (
		<div ref={rootRef} class="home-swap">
			<p class="ui-visually-hidden" role="status" aria-live="polite">{said.value}</p>
			{tab === null
				? null
				: <HomeTabSkeleton tab={tab} seller={props.seller} person={props.person} />}
		</div>
	);
}
