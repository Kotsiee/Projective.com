import type { JSX } from "preact";
import { useEffect } from "preact/hooks";
import { listingNav, type ListingPage } from "../core/listing-nav.ts";

/**
 * ListingNavSync — a listing editor body's report to the frame (Decision #704). It lives inside the
 * `catalogue-listing-body` partial, keyed per request, so it mounts once on the first paint and again
 * after every swap; on mount it announces the page its body rendered, and the swap host ends the swap
 * on it.
 *
 * It draws nothing visible, but it renders a hidden element: an island that returns `null` has no node
 * to hydrate against, and never mounts.
 */

/** Props for {@link ListingNavSync}. */
export interface ListingNavSyncProps {
	/** The page the body shows. */
	page: ListingPage;
	/** The name the arrival is announced by. */
	label: string;
}

export default function ListingNavSync(props: ListingNavSyncProps): JSX.Element {
	useEffect(() => {
		listingNav.announceArrival({ page: props.page, label: props.label });
	}, []);
	return <span hidden aria-hidden="true" data-listing-page={props.page} />;
}
