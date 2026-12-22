/// <reference lib="dom" />
/**
 * The client navigation runtime of the page and island layer (Decision #761). It takes the clicks
 * and history traversals the five Partials surfaces (Decisions #699, #704, #707) navigate with, and
 * swaps their partials in place; `apps/web/utils/partial-swap.ts` runs everything around a swap.
 * The boot module starts it before any island mounts.
 *
 * - **Click.** A primary click with no modifier, not already prevented, on a same-origin `<a>` whose
 *   nearest `[f-client-nav]` (the anchor itself included) is not `"false"`, whose `href` is not a
 *   fragment and whose `target` is empty or `_self` ({@link navigationTarget}). It is prevented and
 *   the address pushed onto history before the first await; a click on the address already shown is
 *   fetched again without a push. Scroll goes to the top once the answer is applied.
 * - **History.** Every entry it writes is a {@link NavEntryState}, `fClientNav: true`, the flag the
 *   swap engine and the catalogue's stores read. Before a push, the current entry records its
 *   scroll. A page that boots with no entry state gets one.
 * - **Traversal.** A `popstate` onto an entry whose state says `fClientNav` is fetched and applied in
 *   place, and its scroll restored, unless the document's first `[f-client-nav]` element reads
 *   `"false"` or there is none: then the page reloads. This is how a surface holds its swaps (the
 *   Wallet while a money dialog is open).
 * - **Fetch.** The address with `?fresh-partial=true`, following redirects. A same-origin redirect
 *   becomes the entry's address; resource timing reports the fetch, which is how the swap engine
 *   knows the answer has arrived.
 * - **Apply.** The answer's title and head ({@link mergeHead}), its islands imported, then each
 *   partial range it carries swapped into the partial of that name on screen (a `PartialHost`,
 *   `revive.ts`, wherever it sits: its own root or an island's slot). The new content is read back
 *   into vnodes, so Preact diffs it against what is on screen: an island with the same key keeps its
 *   instance, and one whose key changed mounts anew.
 * - **Full load.** An answer that is not HTML, comes from another build, applies to no partial on
 *   screen, or fails in any way reloads the address the click pushed. One
 *   exception: a redirect to a page without those partials is followed as a new entry.
 * - **Superseded.** A navigation that starts while another is in flight wins; the earlier answer is
 *   dropped.
 * - **Refresh.** {@link refreshPartials} reads the page shown again and swaps the partials it is asked
 *   for, for a change made over the page: no history entry, no scroll and never a full load.
 * - **Links.** No `aria-current` is stamped after a swap, as none is on the server (Decision #760
 *   (b)): a component that marks its current link does so itself.
 *
 * There is no `f-partial` on links, forms or buttons, no append or prepend mode and no
 * `f-view-transition`: the app uses none of them.
 */

import type { ComponentType } from "preact";
import { parse } from "./serialize.ts";
import { BUILD_ID } from "./build-id.ts";
import {
	CLIENT_NAV_ATTR,
	PARTIAL_ID_HEADER,
	PARTIAL_SEARCH_PARAM,
	PARTIAL_STATE_PREFIX,
} from "./markers.ts";
import {
	discover,
	domToVNodes,
	PARSER,
	partialHost,
	type PropsEntry,
	type Reader,
} from "./revive.ts";

// #region Click rule

/** The facts of a click that decide whether the runtime takes it. */
export interface NavClickFacts {
	/** The anchor's resolved `href` (`anchor.href`); empty when it has none. */
	href: string;
	/** The anchor's `href` attribute as written: a leading `#` is a fragment jump. */
	rawHref: string | null;
	/** The anchor's `target` attribute, empty when unset. */
	target: string;
	/** The mouse button (`0` is the primary one). */
	button: number;
	/** Whether ctrl, meta, shift or alt was held. */
	modified: boolean;
	/** Whether a handler already prevented the default. */
	defaultPrevented: boolean;
	/** The nearest `f-client-nav` value on the anchor or an ancestor; `null` when there is none. */
	clientNav: string | null;
}

/**
 * Where the runtime navigates for a click with these facts, or `null` when it leaves the click to
 * the browser. `current` is the document's address.
 */
export function navigationTarget(facts: NavClickFacts, current: string): URL | null {
	if (facts.clientNav === null || facts.clientNav === "false") return null;
	if (facts.defaultPrevented || facts.button !== 0 || facts.modified) return null;
	if (facts.target !== "" && facts.target !== "_self") return null;
	if (facts.href === "" || facts.rawHref?.startsWith("#")) return null;
	let here: URL;
	let dest: URL;
	try {
		here = new URL(current);
		dest = new URL(facts.href, current);
	} catch {
		return null;
	}
	return dest.origin === here.origin ? dest : null;
}

/** The anchor a click landed on and its facts, or `null` off an anchor. */
function clickFacts(event: MouseEvent): NavClickFacts | null {
	const origin = event.target;
	if (!(origin instanceof Element)) return null;
	const anchor = origin.closest("a");
	if (!(anchor instanceof HTMLAnchorElement)) return null;
	const scope = anchor.closest(`[${CLIENT_NAV_ATTR}]`);
	return {
		href: anchor.href,
		rawHref: anchor.getAttribute("href"),
		target: anchor.getAttribute("target") ?? "",
		button: event.button,
		modified: event.ctrlKey || event.metaKey || event.shiftKey || event.altKey,
		defaultPrevented: event.defaultPrevented,
		clientNav: scope === null ? null : scope.getAttribute(CLIENT_NAV_ATTR),
	};
}

// #endregion

// #region History

/**
 * A history entry the runtime wrote. `fClientNav` marks it as one a traversal swaps in place; the
 * swap engine (`isClientNavState`) and the catalogue's stores read it.
 */
export interface NavEntryState {
	fClientNav: true;
	/**
	 * A count of the runtime's pushes. A pushed entry carries the count from before its
	 * push, so it reads the same as the entry it was pushed from.
	 */
	index: number;
	/** The scroll the entry was left at. */
	scrollX: number;
	scrollY: number;
}

let index = 0;

function entryState(scrollX: number, scrollY: number): NavEntryState {
	return { fClientNav: true, index, scrollX, scrollY };
}

/** Pushes `next` unless it is the address already shown; the current entry keeps its scroll. */
function pushEntry(next: URL): void {
	if (next.href === location.href) return;
	history.replaceState(entryState(globalThis.scrollX, globalThis.scrollY), "", location.href);
	const pushed = entryState(0, 0);
	index++;
	history.pushState(pushed, "", next.href);
}

// #endregion

// #region Head

/**
 * Merges a fetched page's `<head>` into the document's, so a swap leaves the
 * head what a full load of the address would mostly have written:
 *
 * - a `<meta>` by its `name`, `property` or `http-equiv`: an existing one takes the new `content`,
 *   a new one is appended; `charset` is left alone;
 * - a stylesheet not linked yet is appended, including one the answer links at the end of its
 *   `<body>` (an island's sheet met after `<head>` was written); other links are left alone;
 * - a data script (any `type` that does not run: JSON-LD and the like) replaces the one with its
 *   type and id, or is appended unless one with its type and text is there; a script that would run
 *   never is;
 * - an inline `<style>` without an id is appended unless one with the same text is there.
 *
 * The title is set by the caller.
 */
export function mergeHead(into: Document, from: Document): void {
	for (const node of Array.from(from.head.children)) {
		switch (node.localName) {
			case "meta":
				mergeMeta(into, node as HTMLMetaElement);
				break;
			case "link":
				mergeStylesheet(into, node as HTMLLinkElement);
				break;
			case "script":
				mergeDataScript(into, node as HTMLScriptElement);
				break;
			case "style":
				mergeStyle(into, node as HTMLStyleElement);
				break;
		}
	}
	for (const node of Array.from(from.body.children)) {
		if (node.localName === "link") mergeStylesheet(into, node as HTMLLinkElement);
	}
}

/** The attribute a `<meta>` is matched by, and its value; `null` for one that is not matched. */
function metaIdentity(meta: Element): [string, string] | null {
	for (const attribute of ["name", "property", "http-equiv"]) {
		const value = meta.getAttribute(attribute);
		if (value) return [attribute, value];
	}
	return null;
}

function mergeMeta(into: Document, meta: HTMLMetaElement): void {
	if (meta.hasAttribute("charset")) return;
	const identity = metaIdentity(meta);
	if (identity === null) return;
	const [attribute, value] = identity;
	const existing = Array.from(into.head.querySelectorAll("meta")).find((m) =>
		m.getAttribute(attribute) === value
	);
	if (existing === undefined) into.head.appendChild(into.importNode(meta, true));
	else if (existing.content !== meta.content) existing.content = meta.content;
}

function mergeStylesheet(into: Document, link: HTMLLinkElement): void {
	if (link.rel !== "stylesheet") return;
	const linked = Array.from(into.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'))
		.some((existing) => existing.href === link.href);
	if (!linked) into.head.appendChild(into.importNode(link, true));
}

/** Script types a browser runs; any other `type` is data. */
const RUNNABLE_SCRIPT = new Set(["", "module", "text/javascript", "importmap"]);

function mergeDataScript(into: Document, script: HTMLScriptElement): void {
	const type = script.type;
	if (RUNNABLE_SCRIPT.has(type)) return;
	const existing = Array.from(into.head.querySelectorAll("script")).find((s) =>
		s.type === type && (script.id ? s.id === script.id : s.textContent === script.textContent)
	);
	if (existing === undefined) into.head.appendChild(into.importNode(script, true));
	else if (existing.textContent !== script.textContent) existing.textContent = script.textContent;
}

function mergeStyle(into: Document, style: HTMLStyleElement): void {
	if (style.id !== "") return;
	const present = Array.from(into.head.querySelectorAll("style")).some((s) =>
		s.textContent === style.textContent
	);
	if (!present) into.head.appendChild(into.importNode(style, true));
}

// #endregion

// #region Answer

/** A partial answer's state script, as the server writes it in place of the boot script. */
export interface PartialState {
	/** The build that answered; a page from another build is loaded in full. */
	build: string;
	/** The answer's root islands: name, the chunk to import and its export. */
	islands: { name: string; file: string; exportName: string }[];
	/** The answer's props table, serialised. */
	props: string;
}

/** The content type a partial answer must have. */
const HTML = "text/html; charset=utf-8";

/** The state script the answer's `X-Partial-Id` names, or `null` when it has none. */
export function partialStateOf(doc: Document, id: string | null): PartialState | null {
	if (id === null) return null;
	const script = doc.getElementById(`${PARTIAL_STATE_PREFIX}${id}`);
	if (script === null || !script.textContent) return null;
	return JSON.parse(script.textContent) as PartialState;
}

// #endregion

// #region Runtime

/** Island name → component, for every island this page has booted or imported. */
const registry = new Map<string, ComponentType>();
let started = false;
/** The number of the latest navigation; an earlier one whose number this is not drops its answer. */
let latest = 0;

/**
 * Starts the runtime once per page with the islands the page booted with; a later call only adds
 * islands. The boot module calls it before it mounts anything, so the runtime's listeners run before
 * any island's.
 */
export function startNavigation(islands: Readonly<Record<string, ComponentType>>): void {
	for (const [name, component] of Object.entries(islands)) registry.set(name, component);
	if (started) return;
	started = true;
	const state = history.state as Partial<NavEntryState> | null;
	index = typeof state?.index === "number" ? state.index : 0;
	if (!history.state) {
		history.replaceState(entryState(globalThis.scrollX, globalThis.scrollY), "");
	}
	document.addEventListener("click", onClick);
	globalThis.addEventListener("popstate", onPopState);
}

function onClick(event: MouseEvent): void {
	const facts = clickFacts(event);
	if (facts === null) return;
	const target = navigationTarget(facts, location.href);
	if (target === null) return;
	event.preventDefault();
	pushEntry(target);
	void navigate(target, 0, 0);
}

function onPopState(event: PopStateEvent): void {
	const state = event.state as Partial<NavEntryState> | null;
	if (state === null) {
		if (history.scrollRestoration) history.scrollRestoration = "auto";
		return;
	}
	if (!state.fClientNav) return;
	index = typeof state.index === "number" ? state.index : index + 1;
	const setting = document.querySelector(`[${CLIENT_NAV_ATTR}]`);
	if (setting === null || setting.getAttribute(CLIENT_NAV_ATTR) === "false") {
		location.reload();
		return;
	}
	if (history.scrollRestoration) history.scrollRestoration = "manual";
	void navigate(new URL(location.href), state.scrollX ?? 0, state.scrollY ?? 0);
}

/**
 * Loads the page in full: the address shown, reloaded, or the one a redirect named, followed as a new
 * entry.
 */
function fullLoad(redirect: URL | null): void {
	if (redirect === null || redirect.href === location.href) location.reload();
	else location.assign(redirect.href);
}

/** Imports each island of the answer this page has not met yet. */
async function importIslands(state: PartialState | null): Promise<void> {
	if (state === null) return;
	await Promise.all(
		state.islands.filter((island) => !registry.has(island.name)).map(async (island) => {
			const module = await import(/* @vite-ignore */ island.file) as Record<string, unknown>;
			registry.set(island.name, module[island.exportName] as ComponentType);
		}),
	);
}

/**
 * Applies a parsed answer; returns how many partials on screen it swapped. `only` leaves every other
 * partial as it is.
 */
function apply(doc: Document, state: PartialState | null, only?: ReadonlySet<string>): number {
	if (doc.title) document.title = doc.title;
	mergeHead(document, doc);
	const found = discover(doc.body);
	const reader: Reader = {
		registry: Object.fromEntries(registry),
		props: state === null ? [] : parse<PropsEntry[]>(state.props, PARSER),
		slots: found.slots,
		doc,
	};
	let applied = 0;
	for (const partial of found.partials) {
		if (partial.end === null) continue;
		if (only !== undefined && !only.has(partial.name)) continue;
		const host = partialHost(partial.name);
		if (host === undefined) {
			console.warn(`Partial "${partial.name}" not found. Skipping...`);
			continue;
		}
		host.swap(domToVNodes(partial.start.nextSibling, partial.end, reader));
		applied++;
	}
	return applied;
}

/** A partial request's answer, read and checked. */
interface PartialAnswer {
	doc: Document;
	state: PartialState | null;
	/** Where it came from: the address asked for, or the same-origin one a redirect named. */
	address: URL;
	redirected: boolean;
}

/** Fetches `target` as a partial request. Throws unless the answer is this build's HTML. */
async function fetchPartials(target: URL, init?: RequestInit): Promise<PartialAnswer> {
	let address = target;
	const request = new URL(target);
	request.searchParams.set(PARTIAL_SEARCH_PARAM, "true");
	const res = await fetch(request, { redirect: "follow", ...init });
	if (res.redirected) {
		const moved = new URL(res.url);
		if (moved.origin === target.origin) {
			moved.searchParams.delete(PARTIAL_SEARCH_PARAM);
			address = moved;
		}
	}
	if (res.headers.get("Content-Type") !== HTML) {
		throw new Error(`Unable to process partial response from ${res.url}.`);
	}
	const doc = new DOMParser().parseFromString(await res.text(), "text/html");
	const state = partialStateOf(doc, res.headers.get(PARTIAL_ID_HEADER));
	if (state !== null && state.build !== BUILD_ID) {
		throw new Error("The partial response comes from another build.");
	}
	return { doc, state, address, redirected: res.redirected };
}

/**
 * Fetches `target` as a partial request and applies the answer, then scrolls to `(x, y)`. Anything
 * that goes wrong reloads the page, and a redirect to a page without the partials is followed; a
 * navigation started meanwhile drops this one.
 */
async function navigate(target: URL, x: number, y: number): Promise<void> {
	const run = ++latest;
	try {
		const { doc, state, address, redirected } = await fetchPartials(target);
		await importIslands(state);
		if (run !== latest) return;
		if (apply(doc, state) === 0) {
			fullLoad(redirected ? address : null);
			return;
		}
		if (address.href !== location.href) history.replaceState(history.state, "", address.href);
		globalThis.scrollTo({ left: x, top: y, behavior: "instant" });
	} catch (error) {
		if (run !== latest) return;
		console.error(error);
		fullLoad(null);
	}
}

/** The number of the latest refresh; an earlier one drops its answer. */
let latestRefresh = 0;

/**
 * Reads the page shown again and swaps the partials named, for a change made over the page: a modal
 * that created something the page lists. The address, the history and the scroll stay as they are, and
 * islands whose key did not change keep their instance and take the new props.
 *
 * Resolves `false`, with the page untouched, when none of them is on screen, when the read fails, when
 * it lands somewhere else, or when a navigation or a newer refresh has replaced it. It never loads the
 * page in full: what is on screen is behind, not broken.
 */
export async function refreshPartials(names: readonly string[]): Promise<boolean> {
	const wanted = new Set(names.filter((name) => partialHost(name) !== undefined));
	if (wanted.size === 0) return false;
	const run = ++latestRefresh;
	const navigation = latest;
	const shown = location.href;
	const stale = () =>
		run !== latestRefresh || navigation !== latest || location.pathname !== new URL(shown).pathname;
	try {
		const { doc, state, address } = await fetchPartials(new URL(shown), { cache: "no-store" });
		if (stale() || address.pathname !== new URL(shown).pathname) return false;
		await importIslands(state);
		if (stale()) return false;
		return apply(doc, state, wanted) > 0;
	} catch {
		return false;
	}
}

// #endregion
