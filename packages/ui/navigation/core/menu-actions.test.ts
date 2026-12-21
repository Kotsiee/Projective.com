import { assert, assertEquals, assertFalse } from "@std/assert";
import { test } from "@projective/testing";
import { menuActions } from "./menu-actions.ts";
import { linkActionItems, linkOpenItem } from "./link-actions.ts";

const noop = () => {};

test("menuActions — the link verbs are the very rows the card menus use", () => {
	const [open, tab, copy] = linkActionItems({
		href: "/x",
		title: "X",
		include: ["open", "open-new-tab", "copy-link"],
	});
	const same = (a: object, b: object) =>
		assertEquals({ ...a, command: undefined }, { ...b, command: undefined });
	same(menuActions.open({ href: "/x" }), open);
	same(menuActions.openInNewTab({ href: "/x" }), tab);
	same(menuActions.copyLink({ href: "/x" }), copy);
	const split = linkOpenItem({ href: "/x", copy: false }).items ?? [];
	same(menuActions.openInNewWindow({ href: "/x" }), split[2]);
});

test("menuActions — open and new tab are anchors, a new window is a command", () => {
	assertEquals(menuActions.open({ href: "/x" }).url, "/x");
	assertEquals(menuActions.openInNewTab({ href: "/x" }).target, "_blank");
	const win = menuActions.openInNewWindow({ href: "/x" });
	assertEquals(win.url, undefined);
	assert(win.command);
});

test("menuActions — edit goes to a page or runs in place", () => {
	const linked = menuActions.edit({ href: "/x/edit" });
	assertEquals([linked.url, linked.command], ["/x/edit", undefined]);
	let ran = 0;
	const inPlace = menuActions.edit({ onSelect: () => ran++, label: "Edit rule" });
	inPlace.command?.({ item: inPlace, originalEvent: new Event("click") });
	assertEquals([inPlace.url, inPlace.label, ran], [undefined, "Edit rule", 1]);
});

test("menuActions — only delete is destructive", () => {
	assert(menuActions.delete({ onSelect: noop }).danger);
	assertFalse(!!menuActions.archive({ onSelect: noop }).danger);
	assertFalse(!!menuActions.duplicate({ onSelect: noop }).danger);
});

test("menuActions — a refused verb carries its reason and a bound shortcut its hint", () => {
	const row = menuActions.delete({
		onSelect: noop,
		shortcut: "Del",
		disabled: true,
		disabledReason: "Only the owner can delete this",
	});
	assertEquals(
		[row.shortcut, row.disabled, row.disabledReason],
		["Del", true, "Only the owner can delete this"],
	);
	assertEquals(menuActions.delete({ onSelect: noop }).shortcut, undefined);
});
