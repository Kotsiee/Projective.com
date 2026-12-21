import { assert, assertEquals, assertFalse } from "@std/assert";
import {
	claimSurface,
	type ContextIntent,
	FOREGROUND,
	hitsText,
	inClaimedSurface,
	isBackground,
	isContextMenuKey,
	isExcluded,
	resolveSurface,
	shouldOpenContextMenu,
} from "./context-surface.ts";
import { test } from "@projective/testing";

const plain: ContextIntent = {
	handled: false,
	keyboard: false,
	shiftKey: false,
	editable: false,
	selecting: false,
};

test("shouldOpenContextMenu takes a plain right-click", () => {
	assert(shouldOpenContextMenu(plain));
});

test("shouldOpenContextMenu yields to an inner surface that already took the event", () => {
	assertFalse(shouldOpenContextMenu({ ...plain, handled: true }));
});

test("shouldOpenContextMenu leaves Shift+right-click to the browser", () => {
	assertFalse(shouldOpenContextMenu({ ...plain, shiftKey: true }));
});

test("shouldOpenContextMenu still takes Shift+F10, which carries shiftKey", () => {
	assert(shouldOpenContextMenu({ ...plain, shiftKey: true, keyboard: true }));
});

test("shouldOpenContextMenu leaves a descendant the surface excludes to the browser", () => {
	assertFalse(shouldOpenContextMenu({ ...plain, excluded: true }));
	assert(shouldOpenContextMenu({ ...plain, excluded: false }));
});

test("shouldOpenContextMenu leaves editable text and live selections alone", () => {
	assertFalse(shouldOpenContextMenu({ ...plain, editable: true }));
	assertFalse(shouldOpenContextMenu({ ...plain, selecting: true }));
});

test("isContextMenuKey recognises the ContextMenu key and Shift+F10 only", () => {
	assert(isContextMenuKey("ContextMenu", false));
	assert(isContextMenuKey("F10", true));
	assertFalse(isContextMenuKey("F10", false));
	assertFalse(isContextMenuKey("Enter", true));
});

test("resolveSurface reads a ref or calls a getter", () => {
	assertEquals(resolveSurface(undefined), null);
	assertEquals(resolveSurface({ current: null }), null);
	assertEquals(resolveSurface(() => null), null);
});

// #region Exclusion and background
/** An element `matches` a selector list by the names it was given, in a chain up through `parent`. */
function el(names: string[], parent: Element | null = null): Element {
	const self = {
		parentElement: parent,
		childNodes: [],
		closest(selector: string): Element | null {
			const wanted = selector.split(", ");
			for (let at: Element | null = this as unknown as Element; at; at = at.parentElement) {
				if ((at as unknown as { names: string[] }).names.some((n) => wanted.includes(n))) return at;
			}
			return null;
		},
		contains(other: Element): boolean {
			for (let at: Element | null = other; at; at = at.parentElement) {
				if (at === (this as unknown as Element)) return true;
			}
			return false;
		},
		names,
	};
	return self as unknown as Element;
}

test("isExcluded — a selector counts descendants only, never the surface or what holds it", () => {
	const outer = el(["button"]);
	const surface = el(["button"], outer);
	assertFalse(isExcluded("button", surface, el([], surface), null));
	const control = el(["button"], surface);
	assert(isExcluded("button", surface, el([], control), null));
});

test("isExcluded — a test is handed the target and where the pointer was", () => {
	const surface = el([]);
	const target = el([], surface);
	const seen: unknown[] = [];
	const exclude = (t: Element, at: unknown) => (seen.push(t, at), true);
	assert(isExcluded(exclude, surface, target, { x: 1, y: 2 }));
	assertEquals(seen, [target, { x: 1, y: 2 }]);
});

test("isBackground — the region's blank space, and not a control or a link in it", () => {
	const region = el(["main"]);
	assert(isBackground(region, region, null));
	assert(isBackground(region, el(["div"], region), null));
	for (const kind of ["button", "a[href]", "input", "textarea", "img", "[role='treeitem']"]) {
		assert(FOREGROUND.split(", ").includes(kind), kind);
		assertFalse(isBackground(region, el(["span"], el([kind], region)), null), kind);
	}
});

test("isBackground — a region inside a labelled or draggable ancestor is still background", () => {
	const region = el(["main"], el(["[role='dialog']"]));
	assert(isBackground(region, el(["div"], region), null));
});

test("an item with a menu of its own is not background, until its menu lets go", () => {
	const region = el(["main"]);
	const card = el(["article"], region);
	const padding = el(["div"], card);
	const first = claimSurface(card);
	const second = claimSurface(card);
	assertFalse(isBackground(region, padding, null));
	first();
	first();
	assert(inClaimedSurface(padding, region), "a release counts once, and the second menu holds it");
	second();
	assert(isBackground(region, padding, null));
});

test("the region's own claim does not hide its background", () => {
	const region = el(["main"]);
	const release = claimSurface(region);
	assert(isBackground(region, el(["div"], region), null));
	release();
});

test("hitsText — on the words or in the gap between lines, not in the blank beside them", () => {
	const lines = [
		{ left: 10, right: 200, top: 10, bottom: 26 },
		{ left: 10, right: 90, top: 34, bottom: 50 },
	];
	assert(hitsText(lines, { x: 100, y: 18 }));
	assert(hitsText(lines, { x: 60, y: 30 }));
	assertFalse(hitsText(lines, { x: 150, y: 44 }), "past the end of the short last line");
	assertFalse(hitsText(lines, { x: 100, y: 80 }));
	assertFalse(hitsText([{ left: 10, right: 10, top: 10, bottom: 26 }], { x: 10, y: 12 }));
});
// #endregion
