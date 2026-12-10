import { createContext } from "preact";
import { HOME_TAB_PATH, type HomeTab } from "@projective/types/home";
import { partialNavChannel } from "@web/utils/partial-swap.ts";
import { TAB_LABEL } from "./home-view.ts";

/**
 * home-nav — `/home`'s in-place tab navigation (Decision #704, on #699's rules): the name of its one
 * Fresh Partial, the addresses it swaps, the per-request island key, and its channel on the shared swap
 * engine (`@web/utils/partial-swap.ts`): `pj:home-nav` on arrival, `pj:home-nav-start` as a swap starts.
 *
 * The band and the page tabs sit outside the partial: the band is the same on every tab (one header
 * read per request, whatever the tab), and the tabs dock under the top bar for the whole scroll. A swap
 * never re-renders them, so the tabs learn which tab arrived from a `HomeNavSync` island inside the
 * body, keyed per request, that announces itself on mount — the first paint and every swap alike — and
 * point at the destination the moment the swap host announces where a swap is going.
 */

// #region Partial
/** The tab body's partial: Overview's, Activity's or Analytics' view. The only one on the page. */
export const HOME_BODY_PARTIAL = "home-body";
// #endregion

// #region Addresses
const TAB_OF_PATH: ReadonlyMap<string, HomeTab> = new Map(
	(Object.entries(HOME_TAB_PATH) as [HomeTab, string][]).map(([tab, path]) => [path, tab]),
);

/** The tab a pathname shows (`/home`, `/home/activity`, `/home/analytics`), or `null` off Home's tabs. */
export function homeTabOf(pathname: string): HomeTab | null {
	const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
	return TAB_OF_PATH.get(path) ?? null;
}

/** The name a tab is announced by when it arrives. */
export function homeTabLabel(tab: HomeTab): string {
	return TAB_LABEL[tab];
}
// #endregion

// #region Island keys
/** A fresh key for one render of a `/home` page; every island inside its body carries it. */
export function homeStamp(): string {
	return crypto.randomUUID();
}

/**
 * The request's stamp, provided by `HomeBody` around the swapped body. Fresh reconciles a swapped
 * partial's islands by position, so every island inside it carries a key built from the stamp
 * (Decision #51): a new stamp forces a clean mount, never a re-used island holding the last tab's
 * signals. `null` outside a body (a test rendering one view alone).
 */
export const HomeStampContext = createContext<string | null>(null);

/**
 * Where each tab's own links lead (a range, a filter, the next page): `/home`'s addresses, or a team's
 * or business's console tabs when it draws the same views (Decision #713).
 */
export const HomeTabPathContext = createContext<Readonly<Record<HomeTab, string>>>(HOME_TAB_PATH);

/**
 * The key of one island inside the body: the stamp and the island's part, so no two siblings share a
 * key. `undefined` without a stamp.
 */
export function homeIslandKey(stamp: string | null, part: string): string | undefined {
	return stamp ? `${stamp}:${part}` : undefined;
}
// #endregion

// #region Channel
/** What a tab body rendered. */
export interface HomeNavDetail {
	tab: HomeTab;
	/** The name the arrival is announced by. */
	label: string;
}

/** Where a swap is going, so the tabs can point there before it lands. */
export interface HomeNavTarget {
	tab: HomeTab;
}

const homeNav = partialNavChannel<HomeNavDetail, HomeNavTarget>("home");

/** The arrival event's name. */
export const HOME_NAV_EVENT = homeNav.arrivalEvent;
/** The start event's name. */
export const HOME_NAV_START_EVENT = homeNav.startEvent;

/** Tell the page's persistent parts which tab its body now shows. */
export function announceHomeNav(detail: HomeNavDetail): void {
	homeNav.announceArrival(detail);
}

/** Listen for {@link announceHomeNav}; returns the unsubscribe. */
export function onHomeNav(listener: (detail: HomeNavDetail) => void): () => void {
	return homeNav.onArrival(listener);
}

/** Tell the page's persistent parts where a swap that just started is going. */
export function announceHomeNavStart(target: HomeNavTarget): void {
	homeNav.announceStart(target);
}

/** Listen for {@link announceHomeNavStart}; returns the unsubscribe. */
export function onHomeNavStart(listener: (target: HomeNavTarget) => void): () => void {
	return homeNav.onStart(listener);
}
// #endregion
