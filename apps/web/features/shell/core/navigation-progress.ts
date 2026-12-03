/// <reference lib="dom" />

import { effect } from "@preact/signals";
import { TOP_LOADER_TIMING, type TopLoader } from "@ui/feedback/core/top-loader.ts";
import { internalNavigationOf } from "@web/utils/offline.ts";
import { SessionKeys } from "@web/utils/storage-keys.ts";

/**
 * navigation-progress — what turns a page navigation into the top progress line.
 *
 * Projective is a multi-page app: a link click is a full document navigation, not a router push, so
 * there is no "route change" event to hook. The line is driven by the browser's own Navigation API
 * instead — its `navigate` event fires for every navigation this document performs (a link, a form
 * submission, `location.assign`, `location.reload()`, a programmatic `window.open(…, "_self")`), and
 * NEVER for a click a handler prevented, a `target="_blank"` or modifier-key click (those navigate
 * another browsing context), or a `download` link. {@link tracksNavigation} narrows that to the
 * navigations worth a line. Where the API is missing, a delegated anchor-click listener stands in,
 * judged by the offline guard's own {@link internalNavigationOf}.
 *
 * The old page never sees its navigation finish — it is unloaded — so while the line shows, its last
 * step is written to session storage, and the arriving page's pre-paint script
 * ({@link NAV_PROGRESS_PREPAINT_SCRIPT}) finishes the sweep from there before anything hydrates.
 */

// #region Classification
/** The facts of a Navigation API `navigate` event that decide whether it gets a line. */
export interface NavigateFacts {
	/** `event.destination.url`. */
	url: string;
	/** `event.destination.sameDocument` — a `pushState`/`replaceState` or same-document traversal. */
	sameDocument: boolean;
	/** `event.hashChange` — a fragment jump. */
	hashChange: boolean;
	/** `event.downloadRequest !== null` — an `<a download>`. */
	download: boolean;
	/** `event.navigationType`. */
	navigationType: string;
}

/**
 * Whether a navigation gets the progress line: a same-origin, cross-document page load. A
 * same-document change (an island's own `pushState`, a fragment jump) has no document to wait for
 * — an island that then fetches drives the line itself with `topLoader.track()`. Downloads, `/api/`
 * URLs (files and redirect doors, not pages), other origins, and a push or replace onto the exact
 * address already showing are left alone; a reload is a real round trip and keeps it.
 */
export function tracksNavigation(facts: NavigateFacts, current: string): boolean {
	if (facts.sameDocument || facts.hashChange || facts.download) return false;
	let dest: URL;
	let here: URL;
	try {
		here = new URL(current);
		dest = new URL(facts.url, current);
	} catch {
		return false;
	}
	if (dest.protocol !== "http:" && dest.protocol !== "https:") return false;
	if (dest.origin !== here.origin) return false;
	if (dest.pathname.startsWith("/api/")) return false;
	if (facts.navigationType === "reload") return true;
	return !(dest.pathname === here.pathname && dest.search === here.search);
}
// #endregion

// #region Hand-off
/** The root attribute + custom property the pre-paint script writes, and the stylesheet reads. */
export const NAV_PROGRESS_ATTRIBUTE = "data-top-progress";
export const NAV_PROGRESS_HANDOFF_VALUE = "handoff";
export const NAV_PROGRESS_FROM_PROPERTY = "--top-progress-from";

/** A hand-off older than one safety window is a navigation that never arrived, not this one. */
const HANDOFF_MAX_AGE_MS = TOP_LOADER_TIMING.safetyMs;

/** The stored hand-off: when the outgoing line last stepped (`t`, epoch ms) and to what (`p`, 0–1). */
export interface NavProgressHandoff {
	t: number;
	p: number;
}

/** Serialise the outgoing line's current step. */
export function encodeHandoff(p: number, now: number): string {
	const handoff: NavProgressHandoff = { t: now, p };
	return JSON.stringify(handoff);
}

/**
 * Read a stored hand-off: the fraction to finish the sweep from, or `null` when there is nothing to
 * finish (absent, malformed, stale, or out of range). Mirrors {@link NAV_PROGRESS_PREPAINT_SCRIPT}.
 */
export function decodeHandoff(raw: string | null, now: number): number | null {
	if (!raw) return null;
	try {
		const h = JSON.parse(raw) as Partial<NavProgressHandoff>;
		const p = Number(h.p);
		const t = Number(h.t);
		if (!(now - t >= 0 && now - t < HANDOFF_MAX_AGE_MS)) return null;
		if (!(p > 0 && p < 1)) return null;
		return p;
	} catch {
		return null;
	}
}

/**
 * The arriving page's pre-paint script, inlined into `<head>` by `routes/_app.tsx`. Consumes the
 * hand-off ONCE (so a reload of this page does not sweep again) and, when it is fresh, marks the root
 * so `top-progress.css` finishes the line from where the outgoing page left it. Built from the same
 * constants as {@link decodeHandoff}, so the key and the bounds cannot drift.
 */
export const NAV_PROGRESS_PREPAINT_SCRIPT = (() => {
	const key = JSON.stringify(SessionKeys.NAV_PROGRESS_HANDOFF);
	const attr = JSON.stringify(NAV_PROGRESS_ATTRIBUTE);
	const mark = JSON.stringify(NAV_PROGRESS_HANDOFF_VALUE);
	const prop = JSON.stringify(NAV_PROGRESS_FROM_PROPERTY);
	return `(()=>{try{const k=${key},s=sessionStorage,r=s.getItem(k);if(!r)return;s.removeItem(k);` +
		`const h=JSON.parse(r),p=+h.p,a=Date.now()-+h.t;` +
		`if(!(a>=0&&a<${HANDOFF_MAX_AGE_MS})||!(p>0&&p<1))return;const d=document.documentElement;` +
		`d.setAttribute(${attr},${mark});d.style.setProperty(${prop},String(p));` +
		`}catch(_){/* noop */}})();`;
})();

function writeHandoff(p: number): void {
	try {
		const raw = encodeHandoff(p, Date.now());
		globalThis.sessionStorage.setItem(SessionKeys.NAV_PROGRESS_HANDOFF, raw);
	} catch {
		// Storage refused (quota, a locked-down profile): the next page simply arrives without a sweep.
	}
}

function clearHandoff(): void {
	try {
		globalThis.sessionStorage.removeItem(SessionKeys.NAV_PROGRESS_HANDOFF);
	} catch {
		// As above.
	}
}

/** Take the arrival mark off the root, so the idle bar never replays the sweep. */
function clearHandoffMark(): void {
	const root = document.documentElement;
	if (!root.hasAttribute(NAV_PROGRESS_ATTRIBUTE)) return;
	root.removeAttribute(NAV_PROGRESS_ATTRIBUTE);
	root.style.removeProperty(NAV_PROGRESS_FROM_PROPERTY);
}
// #endregion

// #region Bridge
/** The slice of the Navigation API the bridge uses (typed locally; lib.dom versions vary). */
interface NavigateEventLike extends Event {
	readonly destination: { readonly url: string; readonly sameDocument: boolean };
	readonly hashChange: boolean;
	readonly downloadRequest: string | null;
	readonly navigationType: string;
}

interface NavigationLike {
	addEventListener(type: "navigate", listener: (event: NavigateEventLike) => void): void;
	removeEventListener(type: "navigate", listener: (event: NavigateEventLike) => void): void;
}

/**
 * Wire page navigations to `loader`. Returns its own uninstaller. Installed once, by the
 * `NavigationProgressBridge` island in the root document.
 *
 * - A tracked navigation opens ONE navigation job; a second navigation before the first lands ends
 *   and reopens it in the same task, which the controller reads as one continuous line.
 * - `popstate` (Back/Forward between this document's own entries) ends the navigation job: a
 *   pending page load it superseded will not arrive.
 * - A page restored from the back/forward cache resets the line: it froze mid-trickle when it was
 *   left, and nothing is loading now.
 */
export function installNavigationProgress(loader: TopLoader): () => void {
	if (typeof document === "undefined") return () => {};

	let endNavigation: (() => void) | null = null;
	const begin = () => {
		const previous = endNavigation;
		endNavigation = loader.start();
		previous?.();
	};
	const end = () => {
		endNavigation?.();
		endNavigation = null;
	};

	// The line steps → the hand-off follows it; the line rests → nothing to hand off. A line leaving
	// idle also retires an arrival sweep still marked on the root, so the idle bar cannot replay it.
	const stopHandoff = effect(() => {
		const phase = loader.phase.value;
		const value = loader.value.value;
		if (phase !== "idle") clearHandoffMark();
		if (phase === "loading") writeHandoff(value);
		else clearHandoff();
	});
	// The arrival sweep is pure CSS and finishes on its own; take the mark down once it has.
	const sweep = setTimeout(
		clearHandoffMark,
		TOP_LOADER_TIMING.finishMs + TOP_LOADER_TIMING.fadeMs + TOP_LOADER_TIMING.revealDelayMs,
	);

	const nav = (globalThis as { navigation?: NavigationLike }).navigation;
	let detach: () => void;
	if (nav && typeof nav.addEventListener === "function") {
		const onNavigate = (event: NavigateEventLike) => {
			const facts: NavigateFacts = {
				url: event.destination.url,
				sameDocument: event.destination.sameDocument,
				hashChange: event.hashChange,
				download: event.downloadRequest !== null,
				navigationType: event.navigationType,
			};
			if (!tracksNavigation(facts, location.href)) return;
			// Another `navigate` listener may still cancel it; decide once dispatch is over.
			queueMicrotask(() => {
				if (!event.defaultPrevented) begin();
			});
		};
		nav.addEventListener("navigate", onNavigate);
		detach = () => nav.removeEventListener("navigate", onNavigate);
	} else {
		// No Navigation API: catch internal anchor clicks. Bubble phase on WINDOW, after every
		// document-level handler (the offline guard included), so a prevented click is already marked.
		const onClick = (event: MouseEvent) => {
			const origin = event.target;
			if (!(origin instanceof Element)) return;
			const anchor = origin.closest("a[href]");
			const href = anchor?.getAttribute("href");
			if (!anchor || href == null) return;
			const dest = internalNavigationOf({
				href,
				target: anchor.getAttribute("target") ?? "",
				download: anchor.hasAttribute("download"),
				button: event.button,
				modified: event.ctrlKey || event.metaKey || event.shiftKey || event.altKey,
				defaultPrevented: event.defaultPrevented,
				optedOut: false,
			}, location.href);
			if (dest) begin();
		};
		globalThis.addEventListener("click", onClick);
		detach = () => globalThis.removeEventListener("click", onClick);
	}

	const onPageShow = (event: PageTransitionEvent) => {
		if (!event.persisted) return;
		endNavigation = null;
		loader.reset();
	};
	globalThis.addEventListener("popstate", end);
	globalThis.addEventListener("pageshow", onPageShow);

	return () => {
		detach();
		globalThis.removeEventListener("popstate", end);
		globalThis.removeEventListener("pageshow", onPageShow);
		clearTimeout(sweep);
		stopHandoff();
		end();
	};
}
// #endregion
