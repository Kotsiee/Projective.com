/**
 * What a press on a hint's anchor does on a phone (DESIGN_SYSTEM.md §B.10.3), where nothing hovers and a
 * floating box beside a thumb is under it. There a hint is a small sheet from the foot of the screen, and
 * how it opens depends on what is pressed:
 *
 * - words, a badge, a figure: the hint is the only thing a press can mean, so a **tap** opens it;
 * - a button that is refusing (`disabled`, `aria-disabled`) and has a reason: a **tap**, because the reason
 *   is the answer to it;
 * - a button that works: the tap is the button's, so the label waits for a press that is **held**;
 * - a link or a field: **neither**. Holding one is the browser's own gesture.
 *
 * DOM-only and free of any stylesheet, so the rules can be tested as they are.
 */
import { PHONE_QUERY } from "../../navigation/core/shell-tier.ts";

// #region The press
/** How a hint opens from where it was pressed; `none` leaves the press to what is there. */
export type HintPress = "tap" | "hold" | "none";

/** How long a press is held before it asks for the label (ms): past the browser's own long press, so a
	control with a menu of its own is known by then. */
export const HINT_HOLD_MS = 600;
/** How far a held finger may drift and still be holding (px). */
export const HINT_HOLD_SLOP = 10;

/** Something a press already means something to. */
const CONTROL = [
	"a[href]",
	"button",
	"input",
	"select",
	"textarea",
	"label",
	"summary",
	"[contenteditable='true']",
	"[role='button']",
	"[role='link']",
	"[role='tab']",
	"[role^='menuitem']",
	"[role='option']",
	"[role='checkbox']",
	"[role='radio']",
	"[role='switch']",
	"[role='slider']",
	"[role='treeitem']",
	"[role='row']",
].join(",");

/** The controls whose held press the browser or the row itself already uses. */
const OWN_HOLD =
	"a[href],input,select,textarea,label,[contenteditable='true'],[role='link'],[role='slider'],[role='treeitem'],[role='row']";

/** A control that is there and refusing. */
const REFUSED = ":disabled,[aria-disabled='true']";

/**
 * How the hint on `anchor` opens from a press on `target`.
 *
 * `explains` is whether the hint says more than the control's own name does. A refused control without that
 * has no reason to give, and a sheet that answered every extra tap on a spent "Next" with the word "Next"
 * would be in the way.
 */
export function hintPress(target: Element, anchor: Element, explains: boolean): HintPress {
	const control = target.closest(CONTROL) ??
		// A refused button is often `pointer-events: none`, which gives its press to the anchor.
		(target === anchor ? anchor.querySelector(CONTROL) : null);
	if (!control) return "tap";
	if (control.matches(REFUSED)) return explains ? "tap" : "none";
	return control.matches(OWN_HOLD) ? "none" : "hold";
}

/** Whether the page is drawn as a phone's. Asked at the press, never held: a window can be resized. */
export function onPhone(): boolean {
	return globalThis.matchMedia?.(PHONE_QUERY).matches ?? false;
}
// #endregion

// #region The words
/** A sheet's title, when it has one; without it the hint's own words are the whole sheet. */
const TITLE_MAX = 80;

const flat = (text: string) => text.replace(/\s+/g, " ").trim();
const key = (text: string) => flat(text).toLocaleLowerCase();

/** What the thing a hint hangs on is called: the control's own name, else the words in the anchor. */
export function hintName(anchor: Element): string {
	const named = anchor.querySelector(CONTROL) ?? anchor.firstElementChild;
	return flat(
		named?.getAttribute("aria-label") || anchor.textContent ||
			anchor.querySelector("[aria-label]")?.getAttribute("aria-label") || "",
	);
}

/** Whether `content` tells the reader anything `name` does not already. */
export function hintExplains(content: unknown, name: string): boolean {
	return typeof content !== "string" || !key(name).includes(key(content));
}

/**
 * The title over a hint in its sheet, or `null` for none. A label that only repeats or lengthens the
 * control's name is the sheet's one line, never the same words twice; anything else is titled by what it
 * is about, since a sheet at the foot of the screen no longer points at it.
 */
export function hintTitle(content: unknown, name: string): string | null {
	const title = name.length > 0 && name.length <= TITLE_MAX ? flat(name) : null;
	if (typeof content !== "string") return title ?? "More information";
	if (!title || !hintExplains(content, name) || key(content).startsWith(key(title))) return null;
	return title;
}
// #endregion
