import type { ComponentChildren, JSX } from "preact";
// Aliased: the bare name would shadow TypeScript's `Partial<T>`.
import { Partial as SwapPartial } from "@projective/render/runtime";
import {
	LISTING_BODY_PARTIAL,
	type ListingFrame,
	type ListingPage,
	listingPageLabel,
} from "../core/listing-nav.ts";
import ListingSwap from "../islands/ListingSwap.island.tsx";
import ListingNavSync from "../islands/ListingNavSync.island.tsx";

/**
 * ListingBody — the frame every listing editor body renders in (Decision #704): the workspace
 * (`/catalogue/[id]`) and its Edit sub-pages (`/plan`, `/questions`), personal and team alike, so a swap
 * between any two of them finds the same partial in the same place.
 *
 * - `.cat-swap-frame` draws no box (`display: contents`): the body lays out exactly as it did unframed.
 * - `ListingSwap` sits first, OUTSIDE the partial, so it persists across swaps and holds the skeleton
 *   while one is in flight.
 * - The `catalogue-listing-body` partial holds the body and its `ListingNavSync`. The runtime
 *   reconciles a swapped partial's islands by position, so every island inside it carries the
 *   request's `stamp` as its key (Decision #51): a new stamp forces a clean mount, never an island
 *   holding the last page's signals. The page keys its own island with the bare stamp; the sync
 *   takes the stamp with a suffix, because two siblings may never share a key.
 *
 * The lane, the header band, the footer rig and the panel are the frame's and never swap: they are
 * the same listing's on every page here, and read its live copy from the workspace store.
 */

/** A fresh key for one render of a listing editor page; the islands inside its body carry it. */
export function listingStamp(): string {
	return crypto.randomUUID();
}

/** Props for {@link ListingBody}. */
export interface ListingBodyProps {
	/** This render's {@link listingStamp}. */
	stamp: string;
	/** The page the body shows. */
	page: ListingPage;
	/** The frame this request renders: the listing, its catalogue and its panel. */
	frame: ListingFrame;
	/** The page's own island, keyed with {@link ListingBodyProps.stamp}. */
	children: ComponentChildren;
}

export function ListingBody(props: ListingBodyProps): JSX.Element {
	return (
		<div class="cat-swap-frame">
			<ListingSwap frame={props.frame} />
			<SwapPartial name={LISTING_BODY_PARTIAL}>
				<ListingNavSync
					key={`${props.stamp}:nav`}
					page={props.page}
					label={listingPageLabel(props.page)}
				/>
				{props.children}
			</SwapPartial>
		</div>
	);
}
