import { assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import type { MenuItem } from "@ui/types/mod.ts";
import {
	fileMenu,
	type FileMenuActions,
	type FilesAreaInput,
	filesAreaMenu,
	type TreeRowActions,
	treeRowMenu,
} from "./file-menu.ts";
import { DRIVES_KEY, type LaneNode, LIBRARY_KEY, PROJECTS_KEY } from "./files-tree.ts";

const noop = () => {};
const keys = (rows: readonly MenuItem[]) => rows.map((r) => r.separator ? "—" : r.key ?? r.label);
const BASE: FileMenuActions = { open: noop, openIcon: "eye", tabHref: null, copyHref: null };

test("a row nobody handed a verb for is not drawn", () => {
	assertEquals(keys(fileMenu(BASE)), ["open"]);
});

test("a file its viewer manages offers the whole set, in one order", () => {
	const rows = fileMenu({
		...BASE,
		tabHref: "/files/inspect/ast-1",
		rename: noop,
		move: noop,
		duplicate: noop,
		download: noop,
		copyHref: "/files/inspect/ast-1",
		share: { key: "share", label: "Share" },
		report: noop,
		remove: noop,
	});
	assertEquals(rows.map((r) => r.separator ? "—" : r.label), [
		"Open",
		"Open in new tab",
		"—",
		"Rename",
		"Move to…",
		"Duplicate",
		"Download",
		"—",
		"Copy link",
		"Share",
		"Report file",
		"—",
		"Archive / Delete",
	]);
	assertEquals(rows.at(-1)?.danger, true);
});

test("Open in new tab is a link, so a middle-click opens it too", () => {
	const tab = fileMenu({ ...BASE, tabHref: "/files/a" }).find((r) => r.label === "Open in new tab");
	assertEquals(tab?.url, "/files/a");
	assertEquals(tab?.target, "_blank");
});

const TREE_ACT: TreeRowActions = {
	open: noop,
	hrefOf: (row) => `/files/${(row.path ?? []).join("/")}`,
	copied: noop,
	connectDrive: noop,
	write: {
		newFolder: noop,
		rename: noop,
		move: noop,
		duplicate: noop,
		colour: () => ({ key: "folder-color", label: "Folder colour" }),
		remove: noop,
		disconnectDrive: noop,
	},
};
const row = (over: Partial<LaneNode>): LaneNode => ({
	key: "Brand",
	label: "Brand",
	path: ["Brand"],
	folderId: "f1",
	connectionId: null,
	readOnly: false,
	...over,
} as LaneNode);
const place = (over: Partial<LaneNode>) => row({ folderId: null, readOnly: true, ...over });

test("a folder in the tree has its card's menu, and New folder for inside it", () => {
	const names = treeRowMenu(row({}), TREE_ACT).map((r) => r.separator ? "—" : r.label);
	assertEquals(names, [
		"Open",
		"Open in new tab",
		"—",
		"New folder",
		"Rename",
		"Move to…",
		"Duplicate",
		"—",
		"Folder colour",
		"—",
		"Copy link",
		"—",
		"Archive / Delete",
	]);
});

test("a read-only place opens and copies its link; a heading has no link", () => {
	assertEquals(keys(treeRowMenu(place({}), TREE_ACT)), [
		"open",
		"link-open-new-tab",
		"—",
		"link-copy",
	]);
	assertEquals(treeRowMenu(place({ key: PROJECTS_KEY, path: null }), TREE_ACT), []);
	assertEquals(keys(treeRowMenu(place({ key: DRIVES_KEY, path: null }), TREE_ACT)), [
		"connect-drive",
	]);
	assertEquals(keys(treeRowMenu(place({ connectionId: "c1" }), TREE_ACT)).slice(-2), [
		"connect-drive",
		"disconnect-drive",
	]);
});

test("the library's root takes a new folder and nothing else, and none once it is archived", () => {
	const root = (readOnly: boolean) =>
		keys(treeRowMenu(place({ key: LIBRARY_KEY, path: [], readOnly }), TREE_ACT));
	assertEquals(root(false), ["open", "link-open-new-tab", "—", "new-folder", "—", "link-copy"]);
	assertEquals(root(true).includes("new-folder"), false);
});

test("a page with no library body offers no write it could not run", () => {
	const rows = keys(treeRowMenu(row({}), { ...TREE_ACT, write: undefined }));
	assertEquals(rows, ["open", "link-open-new-tab", "—", "link-copy"]);
});

test("the empty space ticks the order and the layout on screen", () => {
	const seen: string[] = [];
	const input: FilesAreaInput = {
		create: [],
		history: [{ key: "back", label: "Back" }],
		sort: "date",
		direction: "desc",
		onSort: (k) => seen.push(`sort:${k}`),
		onDirection: (d) => seen.push(`dir:${d}`),
		layout: "list",
		onLayout: (l) => seen.push(`layout:${l}`),
		lane: [{ key: "toggle-lane", label: "Collapse lane" }],
	};
	const rows = filesAreaMenu(input);
	assertEquals(keys(rows), ["back", "—", "sort", "—", "choice:View", "toggle-lane"]);
	const ticked = (key: string) =>
		rows.find((r) => r.key === key)?.items?.filter((r) => r.checked).map((r) => r.label);
	assertEquals(ticked("sort"), ["Date added", "Descending"]);
	assertEquals(ticked("choice:View"), ["List"]);
	for (
		const [parent, label] of [["sort", "Size"], ["sort", "Ascending"], ["choice:View", "Grid"]]
	) {
		const row = rows.find((r) => r.key === parent)?.items?.find((r) => r.label === label);
		row?.command?.({ originalEvent: new Event("click"), item: row });
	}
	assertEquals(seen, ["sort:size", "dir:asc", "layout:grid"]);
});
