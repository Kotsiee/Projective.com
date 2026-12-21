import type { MenuItem } from "@ui/types/mod.ts";
import { composeMenu, linkOpenItem } from "@ui/navigation/core/link-actions.ts";
import { menuActions } from "@ui/navigation/core/menu-actions.ts";
import { canvasActions, canvasMenu } from "@ui/navigation/core/canvas-actions.ts";
import type { ListingAction } from "./console-actions.ts";
import { SORT_OPTIONS, statusMeta } from "./catalogue-model.ts";
import { toggleStatus } from "./lane-model.ts";
import {
	type CatalogueSort,
	type ConsoleUrlState,
	DEFAULT_CONSOLE_STATUSES,
	isDefaultStatuses,
	ListingStatus,
	type ListingSummary,
} from "../types/catalogue-types.ts";

/**
 * listing-menu — the one menu a listing has, on its console card, its table row and its lane row, and
 * the menu of the console's empty space.
 */

// #region Item
/** What a listing's menu runs. */
export interface ListingMenuActions {
	/** The host's `request`, so Archive and Delete confirm before anything runs. */
	run: (action: ListingAction, listing: ListingSummary) => void;
	/** Told whether Copy link reached the clipboard. */
	copied?: (ok: boolean) => void;
}

/**
 * A listing's rows. `href` is its workspace, the address the card opens. A listing's own page is its
 * editor, so Open and Edit share that address. A published listing pauses, an archived one goes back
 * to draft, and Delete is offered only when the server allows it (no buyer has engaged with it).
 */
export function listingMenu(
	listing: ListingSummary,
	act: ListingMenuActions,
	href: string,
): MenuItem[] {
	const run = (action: ListingAction) => () => act.run(action, listing);
	const live = listing.status === "published";
	const archived = listing.status === "archived";

	const step: MenuItem = live
		? { key: "pause", label: "Pause", icon: "pause", command: run("pause") }
		: archived
		? { key: "restore", label: "Restore to draft", icon: "history", command: run("restore") }
		: { key: "publish", label: "Publish", icon: "upload", command: run("publish") };

	return composeMenu(
		[
			linkOpenItem({ href, label: "Open", copy: false }),
			...(live
				? [{ key: "preview", label: "View public page", icon: "eye", command: run("preview") }]
				: []),
		],
		[
			menuActions.edit({ href }),
			menuActions.duplicate({ onSelect: run("duplicate") }),
			step,
		],
		[menuActions.copyLink({ href, onCopied: act.copied })],
		[
			...(archived ? [] : [menuActions.archive({ onSelect: run("archive") })]),
			...(listing.deletable ? [menuActions.delete({ onSelect: run("delete") })] : []),
		],
	);
}

/**
 * The rows of a listing this page cannot write: another seat's catalogue, whose writes name the seat
 * from the page's own address. It opens, and its link copies.
 */
export function listingLinkMenu(href: string, copied?: (ok: boolean) => void): MenuItem[] {
	return composeMenu(
		[linkOpenItem({ href, label: "Open", copy: false })],
		[menuActions.copyLink({ href, onCopied: copied })],
	);
}
// #endregion

// #region Empty area
/** What the console's empty-area menu reads and runs. */
export interface ListingsMenuInput {
	state: ConsoleUrlState;
	set: (patch: Partial<ConsoleUrlState>) => void;
	create: () => void;
	/** The middle lane's own row, when the page has a lane. */
	lane: MenuItem[];
}

/** The rows a right-click on the listings' empty space opens. */
export function listingsMenu({ state, set, create, lane }: ListingsMenuInput): MenuItem[] {
	return canvasMenu({
		create: [{ key: "new-listing", label: "New listing", icon: "plus", command: create }],
		sort: canvasActions.sortBy<CatalogueSort>({
			options: SORT_OPTIONS.map(({ label, value }) => ({ label, value: value as CatalogueSort })),
			value: state.sort,
			onSort: (sort) => set({ sort }),
			direction: state.dir,
			onDirection: (dir) => set({ dir }),
		}),
		filter: canvasActions.filter<ListingStatus>({
			options: ListingStatus.options.map((value) => ({ value, label: statusMeta(value).label })),
			active: state.status,
			onToggle: (status) => set({ status: toggleStatus(state.status, status) }),
			onReset: isDefaultStatuses(state.status)
				? undefined
				: () => set({ status: [...DEFAULT_CONSOLE_STATUSES] }),
		}),
		view: lane,
	});
}
// #endregion
