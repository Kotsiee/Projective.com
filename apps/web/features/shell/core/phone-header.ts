import { isActive, NAV_DESTINATIONS } from "./nav-model.ts";

/**
 * phone-header — what the phone's top bar shows for a page (DESIGN_SYSTEM.md §D.3). The bar has two
 * modes, decided from the address on the server like the lane and the bands, so the right one is in the
 * first byte:
 *
 * - **`top`** — a place the bottom bar or its Menu sheet leads to. The brand mark or the page's title,
 *   then Search, Create, Notifications and the account.
 * - **`drill`** — a page inside one of those places: a project, a room, a thread, a team's console, the
 *   checkout. The way back up, the page's name, and the page's own actions in place of the global ones.
 *
 * Desktop and tablet ignore all of it: CSS draws the phone's parts at `--bp-md` and below only.
 */

// #region Model
/** Which header the page gets. */
export type PhoneHeaderMode = "top" | "drill";

/** Where the back arrow leads: the page one level up, never the browser's history. */
export interface PhoneBack {
	href: string;
	/** The arrow's whole accessible name, "Back to projects". */
	label: string;
}

/** One page's phone chrome. */
export interface PhoneHeader {
	mode: PhoneHeaderMode;
	/**
	 * The page's name. `null` draws the brand mark in `top`; in `drill` it means the bar's centre already
	 * says where the reader is (the checkout's step trail).
	 */
	title: string | null;
	/** What the page belongs to, under its name: the project a view is of. */
	context: string | null;
	/** `null` in `top`. */
	back: PhoneBack | null;
	/**
	 * Whether the bottom bar is drawn. It is not where the page's own controls need the foot of the screen:
	 * under a message composer, and through the checkout's three steps before the order.
	 */
	bottomBar: boolean;
}
// #endregion

// #region Top level
/** Pages the chrome opens that are not destinations of the nav model, and what they are called. */
const PAGE_TITLES: readonly { base: string; title: string }[] = [
	{ base: "/settings", title: "Settings" },
	{ base: "/notifications", title: "Notifications" },
	{ base: "/checkout/orders", title: "Orders" },
];

/**
 * The title of a page on its own section, in the words of the control that leads there ("Workspace", not
 * "Projects"), or `null` for Home and for any page with no section: those wear the brand mark.
 */
export function sectionTitle(path: string): string | null {
	const page = PAGE_TITLES.find((p) => isActive(path, p.base));
	if (page) return page.title;
	const place = NAV_DESTINATIONS.find((d) => d.key !== "home" && isActive(path, d.href));
	return place ? place.footerLabel ?? place.label : null;
}

/** The phone header of a top-level page, and of every page no drill-down resolver claims. */
export function topPhoneHeader(path: string): PhoneHeader {
	return { mode: "top", title: sectionTitle(path), context: null, back: null, bottomBar: true };
}
// #endregion

// #region Drill-down
/** What a drill-down page says; the rest of its {@link PhoneHeader} follows. */
export type DrillPhoneHeader =
	& Pick<PhoneHeader, "title">
	& { back: PhoneBack }
	& Partial<Pick<PhoneHeader, "context" | "bottomBar">>;

/** A drill-down page's phone header. */
export function drillPhoneHeader(page: DrillPhoneHeader): PhoneHeader {
	return { context: null, bottomBar: true, ...page, mode: "drill" };
}
// #endregion
