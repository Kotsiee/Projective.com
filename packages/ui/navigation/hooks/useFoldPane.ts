import { type ReadonlySignal, useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { SIDE_BY_SIDE_QUERY, STACKED_QUERY } from "../../core/viewport-segments.ts";
import { PHONE_QUERY } from "../core/shell-tier.ts";

/** Whether a fold gives the lane a pane of its own: two segments, at a width that draws a lane at all. */
function reads(): boolean {
	return typeof matchMedia === "function" && !matchMedia(PHONE_QUERY).matches &&
		(matchMedia(SIDE_BY_SIDE_QUERY).matches || matchMedia(STACKED_QUERY).matches);
}

/**
 * Whether the lane has one of a folded screen's two panes to itself (DESIGN_SYSTEM.md §D.16), kept live as
 * the device is folded and turned. There it stands open and fills the pane, so it is neither the desktop's
 * dragged column nor the tablet's drawer (`useTabletShell`).
 *
 * The queries are asked one by one and never joined with `not`: a browser that does not know a feature reads
 * `not` of it as no match either, and the whole query would fail there.
 */
export function useFoldPane(): ReadonlySignal<boolean> {
	const paned = useSignal(reads());
	useEffect(() => {
		const read = () => (paned.value = reads());
		const queries = [PHONE_QUERY, SIDE_BY_SIDE_QUERY, STACKED_QUERY].map((q) => matchMedia(q));
		read();
		for (const query of queries) query.addEventListener("change", read);
		return () => {
			for (const query of queries) query.removeEventListener("change", read);
		};
	}, []);
	return paned;
}
