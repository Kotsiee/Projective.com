import { partialNavChannel } from "@web/utils/partial-swap.ts";
import {
	isListingSlug,
	type ListingSubPage,
	listingSubPageOf,
	parseCataloguePath,
	parseWorkspaceUrl,
} from "../types/catalogue-types.ts";
import { type WorkspacePanel, workspacePanelOf } from "./workspace-model.ts";

/**
 * listing-nav — a catalogue listing's in-place navigation (Decision #704): the name of its one
 * Fresh Partial, the addresses it swaps, and its channel on the shared swap engine
 * (`@web/utils/partial-swap.ts`).
 *
 * The listing editor is one listing's workspace (`/catalogue/[id]`) and its Edit sub-pages (`/plan`,
 * `/questions`, Decision #525), each also under `/teams/[teamHandle]/catalogue` (Decision #312). They
 * share their whole frame: the lane (the same listing active), the header band (the listing's live
 * title, status and tabs, read from the workspace store), the footer rig and the panel (the live card).
 * So only the page body swaps, in one partial, and the frame stays mounted.
 *
 * A swap is the editor's only when the frame it lands in is the one the destination renders: the same
 * listing in the same catalogue, and the live card in the panel on both sides (the Edit tab and the
 * sub-pages; Preview, Analytics and a buyer's drawer resolve another panel on the server, so they stay
 * full navigations). The buyer simulation (`/simulate`) runs in bare chrome inside the Preview tab's
 * frame, never in this one, so it is never swapped to.
 */

// #region Partial
/** The listing editor's one partial: the page body of the workspace and of each sub-page. */
export const LISTING_BODY_PARTIAL = "catalogue-listing-body";
// #endregion

// #region Addresses
/** One of a listing editor's pages: the workspace, or an Edit sub-page. */
export type ListingPage = "workspace" | ListingSubPage;

/** Where a listing editor address points: the listing, its catalogue, and the page. */
export interface ListingPageAddress {
	slug: string;
	/** The team handle of a `/teams/:handle/catalogue` address; absent on `/catalogue`. */
	team?: string;
	page: ListingPage;
}

/**
 * The listing editor page a pathname addresses, or `null` for any other path (the console, the buyer
 * simulation, anything off the catalogue).
 */
export function listingPageOf(pathname: string): ListingPageAddress | null {
	const path = parseCataloguePath(pathname);
	if (!path || path.rest.length !== 1 || !isListingSlug(path.rest[0])) {
		const sub = listingSubPageOf(pathname);
		return sub ? { ...sub } : null;
	}
	return path.team
		? { slug: path.rest[0], team: path.team, page: "workspace" }
		: { slug: path.rest[0], page: "workspace" };
}

/** The panel the server resolves for a listing editor address, by the panel slot's own rule. */
export function listingPanelOf(url: URL): WorkspacePanel {
	return workspacePanelOf(parseWorkspaceUrl(url));
}

/** The frame a swap host was rendered in: its listing, its catalogue and its panel. */
export interface ListingFrame {
	slug: string;
	team?: string;
	/** The panel the frame carries (`inspector` on the Edit tab and the sub-pages). */
	panel: WorkspacePanel;
}

/**
 * Whether a swap to `dest` lands in `frame` unchanged: the same listing in the same catalogue, a
 * workspace or sub-page address, and the live card in the panel on both sides. Anything else is a full
 * navigation.
 */
export function listingSwapOwns(dest: URL, frame: ListingFrame): boolean {
	if (frame.panel !== "inspector") return false;
	const at = listingPageOf(dest.pathname);
	if (!at || at.slug !== frame.slug || at.team !== frame.team) return false;
	return listingPanelOf(dest) === "inspector";
}

/** The name a page is announced by when a swap starts toward it and when it arrives. */
export function listingPageLabel(page: ListingPage): string {
	return page === "plan" ? "Session plan" : page === "questions" ? "Buyer questions" : "Listing";
}
// #endregion

// #region Channel
/** What a listing editor body rendered. */
export interface ListingNavDetail {
	page: ListingPage;
	/** The name the arrival is announced by. */
	label: string;
}

/** Where a swap that just started is going. */
export interface ListingNavTarget {
	page: ListingPage;
}

/**
 * The editor's channel on the shared swap engine: arrival is `pj:catalogue-listing-nav` (a body's
 * `ListingNavSync`, on mount), start is `pj:catalogue-listing-nav-start` (the swap host, as a swap
 * starts).
 */
export const listingNav = partialNavChannel<ListingNavDetail, ListingNavTarget>(
	"catalogue-listing",
);
// #endregion
