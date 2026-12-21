import type { RefObject } from "preact";

// #region Types
/** The card or list item a menu binds its right-click to: a ref, or a getter resolved at bind time. */
export type ContextSurfaceSource = RefObject<HTMLElement | null> | (() => HTMLElement | null);

/** What a `contextmenu` event carries that decides whether the custom menu takes it. */
export interface ContextIntent {
	/** An inner surface already took this event (`event.defaultPrevented`). */
	handled: boolean;
	/** Raised from the keyboard (the ContextMenu key or Shift+F10) rather than a pointer. */
	keyboard: boolean;
	/** Shift was held on a pointer right-click — the reader asked for the browser's own menu. */
	shiftKey: boolean;
	/** The event landed in a text field or contenteditable region. */
	editable: boolean;
	/** The reader has a text selection inside the surface. */
	selecting: boolean;
	/** The event landed on a descendant the surface leaves to the browser (its links and buttons). */
	excluded?: boolean;
}

/** A viewport point in CSS px. */
export interface ContextPoint {
	x: number;
	y: number;
}

/**
 * What a surface leaves to the browser's own menu: a selector for its descendants, or a test given
 * the element under the pointer and the pointer's position (`null` when raised from the keyboard).
 */
export type ContextSurfaceExclude =
	| string
	| ((target: Element, at: ContextPoint | null) => boolean);
// #endregion

/** How long after a ContextMenu / Shift+F10 keydown a `contextmenu` event still counts as keyboard-raised. */
export const KEYBOARD_CONTEXT_WINDOW_MS = 1000;

/**
 * Whether a surface's custom menu should take a `contextmenu` event. The browser keeps the event when
 * an inner surface already handled it, when Shift is held on a pointer right-click, inside editable
 * text (spell-check and paste live there), over a live selection (the reader wants Copy), and on a
 * descendant the surface excludes.
 */
export function shouldOpenContextMenu(intent: ContextIntent): boolean {
	if (intent.handled) return false;
	if (intent.shiftKey && !intent.keyboard) return false;
	if (intent.editable || intent.selecting || intent.excluded) return false;
	return true;
}

/** Whether a keydown is one of the two platform chords that raise a `contextmenu` event. */
export function isContextMenuKey(key: string, shiftKey: boolean): boolean {
	return key === "ContextMenu" || (key === "F10" && shiftKey);
}

/** The surface element a {@link ContextSurfaceSource} currently points at. */
export function resolveSurface(source: ContextSurfaceSource | undefined): HTMLElement | null {
	if (!source) return null;
	return typeof source === "function" ? source() : source.current;
}

/** Whether `surface` leaves a right-click on `target` to the browser. */
export function isExcluded(
	exclude: ContextSurfaceExclude | undefined,
	surface: Element,
	target: Element | null,
	at: ContextPoint | null,
): boolean {
	if (!exclude || !target) return false;
	if (typeof exclude === "function") return exclude(target, at);
	const kept = target.closest(exclude);
	return !!kept && kept !== surface && surface.contains(kept);
}

// #region Background
/** How many menus claim each surface element. */
const claims = new WeakMap<Element, number>();

/** Record that a menu owns `surface`'s right-click; returns the release. */
export function claimSurface(surface: Element): () => void {
	claims.set(surface, (claims.get(surface) ?? 0) + 1);
	let held = true;
	return () => {
		if (!held) return;
		held = false;
		claims.set(surface, (claims.get(surface) ?? 1) - 1);
	};
}

/** Whether `target` sits in a claimed surface inside `region` (the region's own claim aside). */
export function inClaimedSurface(target: Element, region: Element): boolean {
	for (let el: Element | null = target; el && el !== region; el = el.parentElement) {
		if ((claims.get(el) ?? 0) > 0) return true;
	}
	return false;
}

/**
 * Everything an empty-area menu leaves alone: controls, links, media the browser can save, and open
 * overlays drawn in place. `data-no-canvas-menu` opts any other element out.
 */
export const FOREGROUND = [
	"a[href]",
	"area",
	"button",
	"input",
	"textarea",
	"select",
	"label",
	"summary",
	"img",
	"video",
	"audio",
	"canvas",
	"iframe",
	"embed",
	"object",
	"dialog",
	"[contenteditable]:not([contenteditable='false'])",
	"[draggable='true']",
	...[
		"button",
		"checkbox",
		"combobox",
		"dialog",
		"link",
		"menu",
		"menuitem",
		"option",
		"radio",
		"slider",
		"spinbutton",
		"switch",
		"tab",
		"textbox",
		"treeitem",
	].map((role) => `[role='${role}']`),
	"[data-no-canvas-menu]",
].join(", ");

/** A box as `Range.getClientRects` reports it. */
export interface TextRect {
	left: number;
	right: number;
	top: number;
	bottom: number;
}

/** The slack around a line of text, px: across the gap to the next line, and past its ends. */
const TEXT_SLOP = { x: 4, y: 6 } as const;

/** Whether `at` lands on one of a text's line boxes, or in the narrow gap around them. */
export function hitsText(rects: Iterable<TextRect>, at: ContextPoint): boolean {
	for (const r of rects) {
		if (r.right <= r.left || r.bottom <= r.top) continue;
		if (
			at.x >= r.left - TEXT_SLOP.x && at.x <= r.right + TEXT_SLOP.x &&
			at.y >= r.top - TEXT_SLOP.y && at.y <= r.bottom + TEXT_SLOP.y
		) return true;
	}
	return false;
}

/**
 * Whether the pointer is on words the reader could select in `target`. Text is hit as its parent
 * element, so the element's own text nodes are the only ones to measure; the blank rest of a
 * paragraph's box is still background.
 */
export function overSelectableText(target: Element, at: ContextPoint): boolean {
	if (getComputedStyle(target).userSelect === "none") return false;
	for (const node of target.childNodes) {
		if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) continue;
		const range = document.createRange();
		range.selectNodeContents(node);
		if (hitsText(range.getClientRects(), at)) return true;
	}
	return false;
}

/**
 * Whether a right-click on `target` lands on `region`'s empty background: not on or in a
 * {@link FOREGROUND} element, not in an item that has a menu of its own, and not on selectable text.
 */
export function isBackground(region: Element, target: Element, at: ContextPoint | null): boolean {
	const foreground = target.closest(FOREGROUND);
	if (foreground && foreground !== region && region.contains(foreground)) return false;
	if (inClaimedSurface(target, region)) return false;
	return at === null || !overSelectableText(target, at);
}
// #endregion
