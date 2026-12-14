/// <reference lib="dom" />

/**
 * client-nav — the app's one seam onto Fresh's client navigation (Partials, Decision #699).
 *
 * Fresh 2.3's client runtime listens for clicks on `document`: a left click, with no modifier, on a
 * same-origin `<a>` whose nearest `f-client-nav` ancestor (the anchor itself included) is not
 * `"false"`, is prevented, pushed onto history, and answered by fetching the address with
 * `?fresh-partial=true` and swapping every named `<Partial>` the response carries. A response with no
 * partials REJECTS (only a redirect falls back to a full load), so a surface may put `f-client-nav` on a
 * container only when every link inside it reaches a page that renders the same partials.
 *
 * {@link clientNavDestination} restates that rule as a pure function, so a surface can tell — in the
 * capture phase, before Fresh's own listener runs — which clicks Fresh is about to take.
 * {@link clientNavigate} is the programmatic door: Fresh has no navigate API, so it clicks a transient
 * anchor that carries the attribute, which takes exactly the path a real link takes (and, where the
 * runtime is not booted, is an ordinary navigation).
 *
 * Under `PAGE_RENDERER=own` the runtime is our own (`@projective/render/navigation`, Decision #761).
 * It keeps every name this module reads (the attribute, the query parameter, the history flag) and
 * takes the same clicks (`client-nav.test.ts` holds the two rules equal), so nothing here changes.
 */

// #region Attribute
/** The attribute Fresh reads to decide whether a link inside it navigates by swapping partials. */
export const CLIENT_NAV_ATTR = "f-client-nav";

/** The query parameter Fresh's runtime adds to the address it fetches for a partial navigation. */
export const PARTIAL_SEARCH_PARAM = "fresh-partial";

/**
 * Whether a request URL (a resource timing entry's `name`) is one of Fresh's partial fetches. A host
 * watching resource timing learns from it that a swap's answer has fully arrived; Fresh then imports
 * the answer's islands and renders it, with no event in between.
 */
export function isPartialFetch(url: string): boolean {
	try {
		return new URL(url).searchParams.get(PARTIAL_SEARCH_PARAM) === "true";
	} catch {
		return false;
	}
}
// #endregion

// #region Classification
/** The facts of a click that decide whether Fresh's runtime takes it as a partial navigation. */
export interface ClientNavClickFacts {
	/** The anchor's resolved `href` (`anchor.href`); empty when it has none. */
	href: string;
	/** The anchor's `href` attribute as written — a leading `#` is a fragment jump Fresh leaves alone. */
	rawHref: string | null;
	/** The anchor's `target` attribute, empty when unset. */
	target: string;
	/** Mouse button (`0` = primary). */
	button: number;
	/** Any of ctrl/meta/shift/alt held. */
	modified: boolean;
	/** Whether a handler already prevented the default. */
	defaultPrevented: boolean;
	/** The nearest `f-client-nav` value on the anchor or an ancestor; `null` when there is none. */
	clientNav: string | null;
}

/**
 * The destination when Fresh's client runtime will take this click as a partial navigation, else
 * `null` — the same tests its document click listener makes. `current` is the document's own URL.
 */
export function clientNavDestination(facts: ClientNavClickFacts, current: string): URL | null {
	if (facts.clientNav === null || facts.clientNav === "false") return null;
	if (facts.defaultPrevented) return null;
	if (facts.button !== 0 || facts.modified) return null;
	if (facts.target && facts.target !== "_self") return null;
	if (!facts.href || facts.rawHref?.startsWith("#")) return null;
	let dest: URL;
	let here: URL;
	try {
		here = new URL(current);
		dest = new URL(facts.href, current);
	} catch {
		return null;
	}
	if (dest.origin !== here.origin) return null;
	return dest;
}

/** The anchor a click landed on and its {@link ClientNavClickFacts}, or `null` off an anchor. */
export function clientNavClickOf(
	event: MouseEvent,
): { anchor: HTMLAnchorElement; facts: ClientNavClickFacts } | null {
	const origin = event.target;
	if (!(origin instanceof Element)) return null;
	const anchor = origin.closest("a");
	if (!(anchor instanceof HTMLAnchorElement)) return null;
	const scope = anchor.closest(`[${CLIENT_NAV_ATTR}]`);
	return {
		anchor,
		facts: {
			href: anchor.href,
			rawHref: anchor.getAttribute("href"),
			target: anchor.getAttribute("target") ?? "",
			button: event.button,
			modified: event.ctrlKey || event.metaKey || event.shiftKey || event.altKey,
			defaultPrevented: event.defaultPrevented,
			clientNav: scope ? scope.getAttribute(CLIENT_NAV_ATTR) : null,
		},
	};
}
// #endregion

// #region Opt-out
/**
 * Make Fresh pass over the click now being dispatched, so the browser (or another listener, such as
 * the offline guard) owns it: the anchor is marked `f-client-nav="false"` for the rest of this event
 * and restored on the next task. Call it from a capture-phase listener, before Fresh's own runs.
 */
export function declineClientNav(anchor: HTMLAnchorElement): void {
	const before = anchor.getAttribute(CLIENT_NAV_ATTR);
	anchor.setAttribute(CLIENT_NAV_ATTR, "false");
	setTimeout(() => {
		if (before === null) anchor.removeAttribute(CLIENT_NAV_ATTR);
		else anchor.setAttribute(CLIENT_NAV_ATTR, before);
	}, 0);
}
// #endregion

// #region Navigate
/**
 * Navigate to `href` exactly as a link carrying `f-client-nav` would: Fresh swaps the partials when
 * its runtime is booted, and the browser loads the page when it is not. Use it only for a destination
 * that renders the partials of the page it is called from.
 */
export function clientNavigate(href: string): void {
	if (typeof document === "undefined") return;
	const anchor = document.createElement("a");
	anchor.href = href;
	anchor.hidden = true;
	anchor.setAttribute(CLIENT_NAV_ATTR, "true");
	document.body.appendChild(anchor);
	try {
		anchor.click();
	} finally {
		// Fresh reads the anchor synchronously, before its first await, so it can go at once.
		anchor.remove();
	}
}
// #endregion
