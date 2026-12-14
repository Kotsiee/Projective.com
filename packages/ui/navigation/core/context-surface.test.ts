import { assert, assertEquals, assertFalse } from "@std/assert";
import {
	type ContextIntent,
	isContextMenuKey,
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
