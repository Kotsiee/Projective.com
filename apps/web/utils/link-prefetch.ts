/**
 * link-prefetch — link-intent prefetching for the shell's navigation (the rail, the account menu).
 *
 * Every navigation in this multi-page app is a full server render, so the wait a user feels on a rail
 * click is the next document. When a pointer rests on a link (or the keyboard focuses it) for
 * {@link PREFETCH_INTENT_MS}, two things start:
 *
 * 1. **The document**, through a Speculation Rules `prefetch` (Chromium). Chromium keeps such a
 *    prefetch in memory for THIS page only and serves it to the very next navigation, dropping it when
 *    cookies change (sign-out, a context switch). The rule is withdrawn after
 *    {@link PREFETCH_DOCUMENT_TTL_MS}, so a hover never serves a document older than that. Browsers
 *    without Speculation Rules skip this step; a plain `<link rel="prefetch">` is NOT used, because
 *    Chromium reuses one for minutes regardless of `Cache-Control`, which could paint a stale page.
 *    Only the shell's own destinations ({@link DOCUMENT_PREFETCH_PATHS}) are prefetched as documents:
 *    none has a side effect on GET. Entity pages (a profile, a `/view/…` page) record a view on GET
 *    and live inboxes (`/messages`, `/notifications`) re-read on their own clock, so neither is.
 * 2. **The data** a client-fetched page reads after it loads, through a lazily imported warmer that
 *    fills the client query cache (`query-cache.ts`) under the exact key that page reads first.
 *
 * Nothing runs on Save-Data or a 2G connection, for touch pointers (a tap navigates at once), for
 * another origin, a new tab, a download, or the page already shown.
 */

// #region Constants
/** How long a pointer must rest on (or focus stay in) a link before it counts as intent. */
export const PREFETCH_INTENT_MS = 80;

/** How long a document prefetch may be served before its rule is withdrawn. */
export const PREFETCH_DOCUMENT_TTL_MS = 30_000;

/**
 * The only paths whose documents are prefetched (any query): the shell's destinations, none of which
 * writes anything on GET. Deliberately absent: `/messages` and `/notifications` (live, self-refreshing)
 * and every entity page (a GET records a view).
 */
export const DOCUMENT_PREFETCH_PATHS: ReadonlySet<string> = new Set([
	"/home",
	"/explore",
	"/projects",
	"/calendar",
	"/files",
	"/catalogue",
	"/teams",
	"/businesses",
	"/wallet",
	"/saved",
]);

/** A data warmer: given the link's URL, fill the cache entry that page reads first. */
export type RouteWarmer = (url: URL) => Promise<void>;

/**
 * Data warmers by path, each loaded only when a link to its page is first intended, so the shell
 * bundle carries none of them. Add one beside a page that reads its data on the client.
 */
const WARMERS: Readonly<Record<string, () => Promise<RouteWarmer>>> = {
	"/saved": () => import("@features/saved/core/saved-warm.ts").then((m) => m.warmSaved),
};
// #endregion

// #region Pure decisions
/** The parts of `location` the decisions read (injectable for tests). */
export interface PageLocation {
	href: string;
	origin: string;
	pathname: string;
	search: string;
}

/**
 * The URL a link would navigate to, when it is worth prefetching: same origin, http(s), and not the
 * page already shown (a hash-only change counts as the same page). `null` otherwise.
 */
export function prefetchTargetOf(href: string, here: PageLocation): URL | null {
	let url: URL;
	try {
		url = new URL(href, here.href);
	} catch {
		return null;
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") return null;
	if (url.origin !== here.origin) return null;
	if (url.pathname === here.pathname && url.search === here.search) return null;
	return url;
}

/** Whether a path's document may be prefetched: one of {@link DOCUMENT_PREFETCH_PATHS}, exactly. */
export function documentPrefetchable(pathname: string): boolean {
	return DOCUMENT_PREFETCH_PATHS.has(pathname);
}

/** The loader of the data warmer for a path, if its page has one. */
export function warmerFor(pathname: string): (() => Promise<RouteWarmer>) | null {
	return Object.hasOwn(WARMERS, pathname) ? WARMERS[pathname] : null;
}

/** The parts of `navigator.connection` the data-saver check reads. */
export interface ConnectionHint {
	saveData?: boolean;
	effectiveType?: string;
}

/** Whether the connection asks for less data (Save-Data, or 2G). */
export function connectionConstrained(connection: ConnectionHint | undefined): boolean {
	if (!connection) return false;
	return connection.saveData === true || /(^|-)2g$/.test(connection.effectiveType ?? "");
}
// #endregion

// #region Browser side
const prefetchedDocuments = new Map<string, number>();

function inBrowser(): boolean {
	return typeof document !== "undefined" && typeof location !== "undefined";
}

function supportsSpeculationRules(): boolean {
	const supports =
		(globalThis.HTMLScriptElement as { supports?: (type: string) => boolean } | undefined)
			?.supports;
	return typeof supports === "function" && supports("speculationrules");
}

/** Queue one document prefetch through a Speculation Rules script, withdrawn after its TTL. */
function speculate(url: URL): void {
	if (!supportsSpeculationRules()) return;
	const target = url.pathname + url.search;
	const at = prefetchedDocuments.get(target);
	const now = Date.now();
	if (at !== undefined && now - at < PREFETCH_DOCUMENT_TTL_MS) return;
	const script = document.createElement("script");
	script.type = "speculationrules";
	script.textContent = JSON.stringify({ prefetch: [{ source: "list", urls: [target] }] });
	document.head.append(script);
	prefetchedDocuments.set(target, now);
	setTimeout(() => {
		script.remove();
		if (prefetchedDocuments.get(target) === now) prefetchedDocuments.delete(target);
	}, PREFETCH_DOCUMENT_TTL_MS);
}

/**
 * Prefetch what a link to `href` will need: its document (where allowed and supported) and its data
 * (where its page has a warmer). Safe to call repeatedly; a no-op on the server.
 */
export function prefetchRoute(href: string): void {
	if (!inBrowser()) return;
	const connection = (navigator as { connection?: ConnectionHint }).connection;
	if (connectionConstrained(connection)) return;
	const url = prefetchTargetOf(href, location);
	if (!url) return;
	if (documentPrefetchable(url.pathname)) speculate(url);
	const load = warmerFor(url.pathname);
	if (load) void load().then((warm) => warm(url)).catch(() => undefined);
}

/** Options for {@link installLinkIntentPrefetch}. */
export interface LinkIntentOptions {
	/** Only links inside an element matching this selector count (for a root as wide as `body`). */
	within?: string;
}

/** The link a pointer or focus event landed in, if it is one this module may prefetch. */
function intendedLink(
	target: EventTarget | null,
	root: HTMLElement,
	within: string | undefined,
): HTMLAnchorElement | null {
	const a = target instanceof Element ? target.closest<HTMLAnchorElement>("a[href]") : null;
	if (!a || !root.contains(a)) return null;
	if (within && !a.closest(within)) return null;
	if (a.hasAttribute("download")) return null;
	if (a.target && a.target !== "_self") return null;
	return a;
}

/**
 * Prefetch on intent for every link inside `root` (narrowed by `within`), through one delegated
 * listener set (capture phase, so links rendered later — a popover's — are covered too). Returns the
 * uninstaller.
 */
export function installLinkIntentPrefetch(
	root: HTMLElement,
	options: LinkIntentOptions = {},
): () => void {
	const { within } = options;
	let armed: HTMLAnchorElement | null = null;
	let timer: ReturnType<typeof setTimeout> | undefined;

	const disarm = () => {
		if (timer !== undefined) clearTimeout(timer);
		timer = undefined;
		armed = null;
	};
	const arm = (a: HTMLAnchorElement) => {
		if (a === armed) return;
		disarm();
		armed = a;
		timer = setTimeout(() => {
			timer = undefined;
			prefetchRoute(a.href);
		}, PREFETCH_INTENT_MS);
	};
	const leave = (related: EventTarget | null) => {
		if (!armed) return;
		if (related instanceof Node && armed.contains(related)) return;
		disarm();
	};

	const onPointerOver = (e: PointerEvent) => {
		if (e.pointerType === "touch") return;
		const a = intendedLink(e.target, root, within);
		if (a) arm(a);
	};
	const onPointerOut = (e: PointerEvent) => leave(e.relatedTarget);
	const onFocusIn = (e: FocusEvent) => {
		const a = intendedLink(e.target, root, within);
		if (a) arm(a);
	};
	const onFocusOut = (e: FocusEvent) => leave(e.relatedTarget);

	root.addEventListener("pointerover", onPointerOver, true);
	root.addEventListener("pointerout", onPointerOut, true);
	root.addEventListener("focusin", onFocusIn, true);
	root.addEventListener("focusout", onFocusOut, true);
	return () => {
		disarm();
		root.removeEventListener("pointerover", onPointerOver, true);
		root.removeEventListener("pointerout", onPointerOut, true);
		root.removeEventListener("focusin", onFocusIn, true);
		root.removeEventListener("focusout", onFocusOut, true);
	};
}
// #endregion
