import { type ReadonlySignal, useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { SIDE_BY_SIDE_QUERY, STACKED_QUERY } from "@ui/core/viewport-segments.ts";
import { PHONE_QUERY } from "@ui/navigation/core/shell-tier.ts";

/** A lane that opens, which has the pane wherever one is drawn. */
const LANE = '.ui-middle-nav__lane .ui-splitter[data-lane-mode="resizable"]';

function reads(): boolean {
	if (typeof matchMedia !== "function") return false;
	const on = (query: string) => matchMedia(query).matches;
	return (on(SIDE_BY_SIDE_QUERY) || on(STACKED_QUERY)) &&
		(on(PHONE_QUERY) || document.querySelector(LANE) === null);
}

/**
 * Whether the global rail has one of a folded screen's two panes to itself (DESIGN_SYSTEM.md §D.16), kept
 * live as the device is folded and turned. That is any page whose lane does not take it: one with no lane,
 * one whose lane is only its icon rail, and every page on a phone, which draws no lane.
 */
export function useRailPane(): ReadonlySignal<boolean> {
	const pane = useSignal(reads());
	useEffect(() => {
		const read = () => (pane.value = reads());
		const queries = [PHONE_QUERY, SIDE_BY_SIDE_QUERY, STACKED_QUERY].map((q) => matchMedia(q));
		read();
		for (const query of queries) query.addEventListener("change", read);
		return () => {
			for (const query of queries) query.removeEventListener("change", read);
		};
	}, []);
	return pane;
}
