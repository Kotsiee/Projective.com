import type { JSX } from "preact";
import { useEffect } from "preact/hooks";
import { topLoader, TopNavigationProgress } from "@projective/ui/feedback";
import { installNavigationProgress } from "../core/navigation-progress.ts";

/**
 * NavigationProgressBridge — the one hydration root that draws the top progress line and connects
 * it to page navigations.
 *
 * Mounted once, globally, from `routes/_app.tsx` beside the other bridges, so a guest on Explore, a
 * `SiteHeader` mega-menu link and a signed-in workspace route all get the same line. It renders the
 * shared `topLoader` (so any island's `topLoader.track(…)` draws HERE) and installs the
 * Navigation-API listener that starts a job for every same-origin page load (see
 * `core/navigation-progress.ts`). Its root is always in the DOM — idle it is invisible and
 * `aria-hidden` — because the arriving page's pre-paint hand-off animates this element before
 * hydration.
 */
export default function NavigationProgressBridge(): JSX.Element {
	useEffect(() => installNavigationProgress(topLoader), []);
	return <TopNavigationProgress loader={topLoader} />;
}
