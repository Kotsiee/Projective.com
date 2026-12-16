import type { JSX } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { useSignal } from "@preact/signals";
import { startPartialSwap } from "@web/utils/partial-swap.ts";
import {
	type ListingFrame,
	listingNav,
	type ListingPage,
	listingPageLabel,
	listingPageOf,
	listingSwapOwns,
} from "../core/listing-nav.ts";
import { draft } from "../core/workspace-store.ts";
import {
	ListingEditSkeleton,
	ListingPlanSkeleton,
	ListingQuestionsSkeleton,
} from "../components/ListingSkeleton.tsx";

// #region Stylesheet carrier
// The placeholders draw in every body's own classes, so each body's stylesheet travels with the host
// that may draw it before the body has ever loaded on this page.
import "../styles/workspace.css";
import "../styles/edit-sections.css";
import "../styles/section-nav.css";
import "../styles/subpage.css";
import "../styles/question-builder.css";
import "../styles/offer.css";
import "../styles/session-plan.css";
import "../styles/listing-swap.css";
// #endregion

/**
 * ListingSwap — the listing editor's swap host (Decision #704). It sits first in `.cat-swap-frame`,
 * OUTSIDE the `catalogue-listing-body` partial, so it persists across every swap. The client
 * navigation runtime does the swap itself and the shared engine (`startPartialSwap`) runs
 * everything around it: starting only on a click the runtime took or a `popstate` onto its entry,
 * `aria-busy` and the progress line, the skeleton gate with the answered-skip, the full-load
 * fallback, the decline of any address this frame does not own and of every click while offline,
 * and focus to the arriving heading. This island gives it the editor's parts:
 *
 * - **Ownership.** {@link listingSwapOwns}: the same listing's workspace Edit tab and sub-pages in the
 *   same catalogue, in a frame that carries the live card. Another listing, the other catalogue, the
 *   simulation, another tab and anything off the editor are full navigations.
 * - **Start.** A polite status says what is loading, and `pj:catalogue-listing-nav-start` says where.
 *   The frame's own navigation needs no pointing ahead: the lane's active listing and the header's
 *   Edit tab are the same on every page a swap reaches.
 * - **Skeleton.** Past the gate, the old body leaves the flow (`data-swap="skeleton"` on the frame) and
 *   the destination's placeholder takes its place, drawn from the listing's live copy and seen from
 *   its top.
 * - **End.** The new body's `ListingNavSync` announces itself on mount; the engine settles and the
 *   status names the arrival.
 *
 * Unsaved edits need nothing here (#704 (d)): the swap never leaves the listing, the workspace store
 * that holds the draft and its pending save is the page's and outlives the body, and the arriving body
 * takes the store's copy over its own read (`hydrateWorkspace`).
 */

/** Props for {@link ListingSwap}. */
export interface ListingSwapProps {
	/** The frame this page was rendered in: its listing, its catalogue and its panel. */
	frame: ListingFrame;
}

export default function ListingSwap(props: ListingSwapProps): JSX.Element {
	const rootRef = useRef<HTMLDivElement>(null);
	/** What the placeholder draws while it shows; `null` when the old body or the answer is on screen. */
	const skeleton = useSignal<ListingPage | null>(null);
	const said = useSignal("");

	useEffect(() => {
		const frame = rootRef.current?.parentElement ?? null;
		const pageOf = (dest: URL): ListingPage => listingPageOf(dest.pathname)?.page ?? "workspace";

		const swap = startPartialSwap({
			frame,
			owns: (url) => listingSwapOwns(url, props.frame),
			onStart: (dest) => {
				const page = pageOf(dest);
				said.value = `Loading ${listingPageLabel(page)}`;
				listingNav.announceStart({ page });
			},
			onSkeleton: (dest) => {
				skeleton.value = pageOf(dest);
				// The departing body's scroll offset would otherwise hide the placeholder's head, or the whole
				// placeholder when that body ran longer. The runtime puts a click's arrival at the
				// top anyway, and a traversal's arrival back at its saved offset.
				globalThis.scrollTo({ top: 0, left: 0, behavior: "instant" });
			},
			onSettle: () => {
				skeleton.value = null;
			},
			heading: () => frame?.querySelector<HTMLElement>(":scope > :not(.cat-swap) h2") ?? null,
		});

		const offNav = listingNav.onArrival((detail) => {
			if (swap.arrive()) said.value = detail.label;
		});

		return () => {
			offNav();
			swap.dispose();
		};
	}, []);

	const page = skeleton.value;
	const listing = page === null ? null : draft.peek();
	return (
		<div ref={rootRef} class="cat-swap">
			<p class="ui-visually-hidden" role="status" aria-live="polite">{said.value}</p>
			{page === null
				? null
				: page === "plan"
				? <ListingPlanSkeleton listing={listing} />
				: page === "questions"
				? <ListingQuestionsSkeleton listing={listing} />
				: <ListingEditSkeleton listing={listing} />}
		</div>
	);
}
