/**
 * history-entry — how Explore writes a same-document history entry that Back can return to in place.
 *
 * The client navigation runtime stamps the document's first entry `fClientNav: true` when it boots,
 * and on `popstate` it reloads the page for any entry carrying `true`, because client navigation is
 * off (Decision #52). An island that pushes its own entries on top of that first one therefore
 * turns the reader's last Back into a full reload of the page they never left. The fix is to
 * re-stamp the current entry `false` before pushing, and to push entries that carry `false` too.
 * The runtime returns early for those, and the island's own `popstate` handler answers.
 * `TicketDeepLinkHost` and `useDetailRoute` keep the same contract for `?tkv=` and `?item=`.
 */

// #region Types
/** The part of `History` this module writes through, so a test can pass a fake. */
export interface HistoryWriter {
	readonly state: unknown;
	replaceState(data: unknown, unused: string, url?: string | URL | null): void;
	pushState(data: unknown, unused: string, url?: string | URL | null): void;
}
// #endregion

/** The current entry's state as an object, or an empty one when it holds none or a primitive. */
function currentState(h: HistoryWriter): Record<string, unknown> {
	const state = h.state;
	return state && typeof state === "object" ? { ...(state as Record<string, unknown>) } : {};
}

/**
 * Push `href` as a new entry that Back can return to without a reload. The current entry keeps
 * every key it holds and its URL, with `fClientNav` set to `false`. The new entry carries
 * `fClientNav: false`.
 */
export function pushInPlaceEntry(href: string, h: HistoryWriter = globalThis.history): void {
	h.replaceState({ ...currentState(h), fClientNav: false }, "");
	h.pushState({ fClientNav: false }, "", href);
}
