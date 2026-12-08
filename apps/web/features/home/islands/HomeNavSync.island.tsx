import type { JSX } from "preact";
import { useEffect } from "preact/hooks";
import type { HomeTab } from "@projective/types/home";
import { announceHomeNav } from "../core/home-nav.ts";

/**
 * HomeNavSync — a `/home` tab body's report to the page's persistent parts (Decision #704, on #699's
 * rules). It lives inside the `home-body` partial, keyed per request, so it mounts once on the first
 * paint and again after every swap; on mount it announces the tab its body rendered. The page tabs
 * follow that (they sit outside the partial and would otherwise keep the tab they were first drawn
 * with), and the swap host ends the swap on it.
 *
 * It draws nothing visible, but it renders a hidden element: an island that returns `null` has no node
 * to hydrate against, and never mounts.
 */

export interface HomeNavSyncProps {
	tab: HomeTab;
	/** The name the arrival is announced by. */
	label: string;
}

export default function HomeNavSync(props: HomeNavSyncProps): JSX.Element {
	useEffect(() => {
		announceHomeNav({ tab: props.tab, label: props.label });
	}, []);
	return <span hidden aria-hidden="true" data-home-nav={props.tab} />;
}
