import {
	maskSensitiveText,
	SCREEN_SHARE_ACTIVE,
	SCREEN_SHARE_AMOUNT_LABEL,
	SCREEN_SHARE_ATTRIBUTE,
	SCREEN_SHARE_HIDDEN_LABEL,
	SCREEN_SHARE_MASK,
} from "@projective/ui/utils/screen-share";
import { LocalKeys, readStored, removeStored, writeStored } from "@web/utils/storage-keys.ts";
import {
	SCREEN_SHARE_COOKIE,
	SCREEN_SHARE_COOKIE_ON,
	screenShareCookie,
} from "@web/utils/screen-share-context.ts";
import {
	displayCurrency,
	displayLocale,
	fxTable,
	reprojectServerMoney,
} from "@web/features/shell/core/currency-state.ts";

/**
 * screen-share-state — the app-side half of screen sharing mode (Decision #297): the carriers
 * (`<html>` attribute, cookie, `localStorage`), and the hydrated layer's sweep of server-rendered
 * `[data-money]` / `[data-obscure]` nodes into an in-memory `WeakMap`. The store lives in
 * `@projective/ui/utils/screen-share`; `ScreenShareBridge` is the one owner that applies a change.
 */

// #region Requests
export {
	SCREEN_SHARE_EVENT,
	type ScreenShareRequest,
	setScreenShareMode,
} from "@web/features/shell/core/screen-share-request.ts";
// #endregion

// #region Carriers
/** The polite announcements, in the order on → off. */
export const SCREEN_SHARE_ANNOUNCEMENT = {
	on: "Screen sharing mode on",
	off: "Screen sharing mode off",
} as const;

function cookieOn(): boolean {
	const want = `${SCREEN_SHARE_COOKIE}=${SCREEN_SHARE_COOKIE_ON}`;
	return document.cookie.split(";").some((part) => part.trim() === want);
}

/**
 * Whether this device is in screen sharing mode: the attribute (SSR or the restorer), the
 * `localStorage` copy or the cookie. Any one is enough, because each can only remove output.
 */
export function readDeviceScreenShare(): boolean {
	return document.documentElement.getAttribute(SCREEN_SHARE_ATTRIBUTE) === SCREEN_SHARE_ACTIVE ||
		readStored("local", LocalKeys.SCREEN_SHARE) === SCREEN_SHARE_COOKIE_ON ||
		cookieOn();
}

/** Write the attribute. */
export function writeScreenShareAttribute(active: boolean): void {
	const root = document.documentElement;
	if (active) root.setAttribute(SCREEN_SHARE_ATTRIBUTE, SCREEN_SHARE_ACTIVE);
	else root.removeAttribute(SCREEN_SHARE_ATTRIBUTE);
}

/** Write the cookie, then the `localStorage` copy, whose `storage` event flips every other tab. */
export function persistScreenShare(active: boolean): void {
	document.cookie = screenShareCookie(active, location.protocol === "https:");
	if (active) writeStored("local", LocalKeys.SCREEN_SHARE, SCREEN_SHARE_COOKIE_ON);
	else removeStored("local", LocalKeys.SCREEN_SHARE);
}
// #endregion

// #region The sweep
interface SweptNode {
	/** `null` when the tier keeps its children (blur). */
	children: Node[] | null;
	attributes: Array<[string, string]>;
	/** The class list before the sweep, when the sweep changed it. */
	className: string | null;
}

const swept = new WeakMap<Element, SweptNode>();

const OBSCURE_SELECTOR = "[data-obscure]:not([data-obscure-live]):not([data-obscure-masked])";
const MONEY_SELECTOR = "[data-money]:not([data-money-live]):not([data-money-masked])";
const SCRUBBED_ATTRIBUTES = new Set([
	"title",
	"aria-label",
	"aria-description",
	"aria-valuetext",
	"aria-valuenow",
]);
const KEPT_DATA = new Set(["data-money", "data-money-currency", "data-money-size"]);

function isScrubbed(name: string): boolean {
	if (SCRUBBED_ATTRIBUTES.has(name)) return true;
	if (!name.startsWith("data-")) return false;
	return !KEPT_DATA.has(name) && name !== "data-money-hide-origin" &&
		!name.startsWith("data-obscure");
}

function span(className: string, text: string, hidden: boolean): HTMLSpanElement {
	const el = document.createElement("span");
	el.className = className;
	el.textContent = text;
	if (hidden) el.setAttribute("aria-hidden", "true");
	return el;
}

function stash(el: Element, withChildren: boolean, className: string | null = null): void {
	const attributes: Array<[string, string]> = [];
	for (const attr of Array.from(el.attributes)) {
		if (isScrubbed(attr.name)) attributes.push([attr.name, attr.value]);
	}
	for (const [name] of attributes) el.removeAttribute(name);
	swept.set(el, {
		children: withChildren ? Array.from(el.childNodes) : null,
		attributes,
		className,
	});
}

function maskMoney(el: HTMLElement): void {
	const amount = el.querySelector(".ui-money__amount");
	const masked = span("ui-money__amount ui-money__num", "", true);
	for (const part of Array.from(amount?.children ?? [])) {
		if (part.classList.contains("ui-money__major")) {
			masked.append(span("ui-obscure__mask", SCREEN_SHARE_MASK, false));
		} else if (
			part.classList.contains("ui-money__sign") || part.classList.contains("ui-money__symbol")
		) {
			masked.append(part.cloneNode(true));
		}
	}
	if (!masked.querySelector(".ui-obscure__mask")) {
		masked.append(span("ui-obscure__mask", SCREEN_SHARE_MASK, false));
	}
	stash(el, true, el.getAttribute("class"));
	el.classList.add("ui-obscure", "ui-obscure--mask");
	el.replaceChildren(masked, span("ui-visually-hidden", SCREEN_SHARE_AMOUNT_LABEL, false));
	el.setAttribute("data-money-masked", "");
}

function obscure(el: HTMLElement): void {
	const tier = el.getAttribute("data-obscure");
	stash(el, tier !== "blur");
	if (tier === "mask") {
		el.replaceChildren(
			span("ui-obscure__mask", SCREEN_SHARE_MASK, true),
			span("ui-visually-hidden", SCREEN_SHARE_HIDDEN_LABEL, false),
		);
	} else if (tier === "solid") {
		el.replaceChildren(
			span("ui-obscure__placeholder", "", true),
			span("ui-visually-hidden", SCREEN_SHARE_HIDDEN_LABEL, false),
		);
	} else if (tier !== "blur") {
		el.replaceChildren();
	}
	el.setAttribute("data-obscure-masked", "");
}

/**
 * Scrub every server-rendered sensitive node the server did not already mask: its text and its
 * figure-bearing attributes move into the `WeakMap`, and the tier's placeholder takes their place.
 * Island-owned nodes (`data-money-live` / `data-obscure-live`) re-render from the store instead.
 * Obscure nodes go first, so a figure inside one leaves the document intact rather than masked.
 */
export function sweepServerNodes(): void {
	for (const el of document.querySelectorAll<HTMLElement>(OBSCURE_SELECTOR)) obscure(el);
	for (const el of document.querySelectorAll<HTMLElement>(MONEY_SELECTOR)) maskMoney(el);
}

function restore(el: Element, marker: string): boolean {
	const entry = swept.get(el);
	if (!entry) return false;
	if (entry.children) el.replaceChildren(...entry.children);
	for (const [name, value] of entry.attributes) el.setAttribute(name, value);
	if (entry.className !== null) el.setAttribute("class", entry.className);
	el.removeAttribute(marker);
	swept.delete(el);
	return true;
}

/**
 * Put every swept node back from the `WeakMap`, and count the masked nodes that cannot come back:
 * a figure masked from the first byte never reached the client, so it stays masked until the next
 * navigation. Re-projects the restored figures when the currency changed while they were hidden.
 */
export function restoreServerNodes(): number {
	let kept = 0;
	for (const el of document.querySelectorAll("[data-obscure-masked]:not([data-obscure-live])")) {
		if (restore(el, "data-obscure-masked")) continue;
		if (el.getAttribute("data-obscure") === "blur") el.removeAttribute("data-obscure-masked");
		else kept++;
	}
	for (const el of document.querySelectorAll("[data-money-masked]:not([data-money-live])")) {
		if (!restore(el, "data-money-masked")) kept++;
	}
	if (displayCurrency.value !== document.documentElement.dataset.currency) {
		reprojectServerMoney(displayCurrency.value, displayLocale.value, fxTable.value);
	}
	return kept;
}
// #endregion

// #region The text scrub
/**
 * Where the scrub never reaches: code, fields and editors (what the person is typing stays theirs),
 * message text (readable by rule, §Screen Sharing — boundaries), nodes the sweep above owns, and the
 * dev overlay.
 */
const TEXT_EXEMPT = [
	"script",
	"style",
	"template",
	"noscript",
	"textarea",
	"select",
	"[contenteditable]:not([contenteditable='false'])",
	".ui-rte",
	".msg-bubble__body",
	".msg-conv__body",
	".msg-ctx__body",
	"[data-money]",
	"[data-obscure]",
	"[data-dev-overlay]",
].join(", ");
/** The attributes a figure or an address can hide in. */
const TEXT_ATTRIBUTES = ["title", "aria-label", "aria-description", "aria-valuetext", "alt"];

/** What a scrubbed text node or attribute held, and what the scrub wrote in its place. */
interface Scrubbed {
	original: string;
	masked: string;
}

const scrubbedText = new Map<Text, Scrubbed>();
const scrubbedAttributes = new Map<Element, Map<string, Scrubbed>>();

/**
 * Mask every money figure and replace every email address and phone number in the page's plain text
 * and accessible names — the sentences a server component rendered before the mode was on ("…request
 * for US$16,000.00"), which carry no `[data-money]` / `[data-obscure]` marker for the sweep to find.
 * The originals are held in memory for {@link restoreServerText}. Run after {@link sweepServerNodes},
 * whose nodes it skips. It is the hydrated layer's safety net, never a surface's treatment: a
 * surface still renders its own tier from the first byte (DESIGN_SYSTEM.md §B.14 merge gate).
 */
export function scrubServerText(
	root: Element = document.body,
	mask: (text: string) => string = maskSensitiveText,
): void {
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
		if (scrubbedText.has(node) || node.parentElement?.closest(TEXT_EXEMPT)) continue;
		const masked = mask(node.data);
		if (masked === node.data) continue;
		scrubbedText.set(node, { original: node.data, masked });
		node.data = masked;
	}
	const selector = TEXT_ATTRIBUTES.map((name) => `[${name}]`).join(", ");
	for (const el of root.querySelectorAll(selector)) {
		if (el.closest(TEXT_EXEMPT)) continue;
		for (const name of TEXT_ATTRIBUTES) {
			const value = el.getAttribute(name);
			if (value === null) continue;
			const masked = mask(value);
			if (masked === value) continue;
			const held = scrubbedAttributes.get(el) ?? new Map<string, Scrubbed>();
			if (!held.has(name)) held.set(name, { original: value, masked });
			scrubbedAttributes.set(el, held);
			el.setAttribute(name, masked);
		}
	}
}

/**
 * Put back what {@link scrubServerText} took, where nothing has rewritten it since (an island that
 * re-rendered owns its text again). Returns how many visible text runs still show the mask: figures
 * masked from the first byte, which never reached the client.
 */
export function restoreServerText(root: Element = document.body): number {
	for (const [node, entry] of scrubbedText) {
		if (node.data === entry.masked) node.data = entry.original;
	}
	scrubbedText.clear();
	for (const [el, held] of scrubbedAttributes) {
		for (const [name, entry] of held) {
			if (el.getAttribute(name) === entry.masked) el.setAttribute(name, entry.original);
		}
	}
	scrubbedAttributes.clear();
	let kept = 0;
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
	for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
		if (node.data.includes(SCREEN_SHARE_MASK) && !node.parentElement?.closest(TEXT_EXEMPT)) kept++;
	}
	return kept;
}
// #endregion

// #region The chord
/**
 * Whether Ctrl/⌘ + Shift + S is switched off on this device (Settings → Keyboard shortcuts,
 * `<html data-shortcuts-off>`). Read here rather than through the shortcut registry, which this
 * always-mounted bridge would otherwise carry into every page's first script.
 */
export function screenShareChordOff(): boolean {
	return (document.documentElement.dataset.shortcutsOff ?? "").split(" ").includes("screen-share");
}
// #endregion
