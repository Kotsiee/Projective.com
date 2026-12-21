import { assertEquals } from "@std/assert";
import type { AssetTreeNode } from "../types/file-types.ts";
import {
	DRIVES_KEY,
	filterRows,
	flatRows,
	laneTree,
	lazyPrefixes,
	LIBRARY_KEY,
	openChain,
	parentFolderId,
	PROJECTS_KEY,
	PURCHASES_KEY,
	selectedRow,
} from "./files-tree.ts";
import { test } from "@projective/testing";

const CONNECTION = "c0a8012e-0000-4000-8000-000000000001";

function node(over: Partial<AssetTreeNode> & { segment: string }): AssetTreeNode {
	return {
		kind: "dir",
		nodeKind: "folder",
		label: over.segment,
		sublabel: null,
		folderId: over.segment,
		readOnly: false,
		fileCount: 0,
		children: [],
		...over,
	};
}

const TREE: AssetTreeNode[] = [
	node({
		segment: "root",
		kind: "stage",
		nodeKind: "root",
		label: "Library",
		folderId: null,
		fileCount: 3,
		children: [node({
			segment: "f1",
			label: "Brand",
			children: [node({ segment: "f2", label: "Logos", fileCount: 2 })],
		})],
	}),
	node({
		segment: "mnt-prj-a",
		nodeKind: "project",
		label: "Rebrand",
		readOnly: true,
		fileCount: 4,
	}),
	node({ segment: CONNECTION, nodeKind: "drive", label: "Google", readOnly: true }),
];

test("the roots hold their own populations, whatever exists, and Purchases holds none", () => {
	const [library, projects, drives, purchases] = laneTree(TREE, {});
	assertEquals([library.key, projects.key, drives.key, purchases.key], [
		LIBRARY_KEY,
		PROJECTS_KEY,
		DRIVES_KEY,
		PURCHASES_KEY,
	]);
	assertEquals(library.children.map((row) => row.label), ["Brand"]);
	assertEquals(projects.children.map((row) => row.label), ["Rebrand"]);
	assertEquals(drives.children.map((row) => row.path), [["drives", CONNECTION]]);
	assertEquals(laneTree([], {}).map((row) => row.children.length), [0, 0, 0, 0]);
});

test("a flat lane lists every place once, without the headings that open nothing", () => {
	const rows = laneTree(TREE, {});
	const flat = flatRows(rows);
	assertEquals(flat.some(({ row }) => row.key === PROJECTS_KEY || row.key === DRIVES_KEY), false);
	assertEquals(new Set(flat.map(({ row }) => row.key)).size, flat.length);
	assertEquals(flat[0].row.key, LIBRARY_KEY);
	assertEquals(flat.at(-1)?.row.key, PURCHASES_KEY);

	const nested = flat.find(({ row }) => row.label === "Logos");
	assertEquals(nested?.parent, "Brand");
	assertEquals(flat.find(({ row }) => row.label === "Brand")?.parent, null);
});

test("a closed lane keeps the top level of each root", () => {
	const top = flatRows(laneTree(TREE, {}), "top");
	assertEquals(top.map(({ row }) => row.label), [
		"Library",
		"Brand",
		"Rebrand",
		"Google",
		"Purchases",
	]);
});

test("a mounted row is lazy until its children arrive, and an empty answer ends that", () => {
	const lazy = laneTree(TREE, {})[2].children[0];
	assertEquals([lazy.lazy, lazy.fileCount], [true, null]);

	const key = `drives/${CONNECTION}`;
	const empty = laneTree(TREE, { [key]: [] })[2].children[0];
	assertEquals(empty.lazy, false);

	const folder = node({
		segment: "G1",
		nodeKind: "mount",
		label: "Decks",
		readOnly: true,
		folderId: null,
	});
	const opened = laneTree(TREE, { [key]: [folder] })[2].children[0];
	assertEquals(opened.children.map((row) => row.path), [["drives", CONNECTION, "G1"]]);
});

test("a library folder is never lazy and keeps its real count of nothing", () => {
	const brand = laneTree(TREE, {})[0].children[0];
	assertEquals([brand.lazy, brand.fileCount], [false, 0]);
});

test("a location selects its row, however the address spells a folder", () => {
	assertEquals(selectedRow(TREE, []), LIBRARY_KEY);
	assertEquals(selectedRow(TREE, ["f1", "f2"]), "f1/f2");
	assertEquals(selectedRow(TREE, ["Brand", "Logos"]), "f1/f2");
	assertEquals(selectedRow(TREE, ["drives", CONNECTION, "G1"]), `drives/${CONNECTION}/G1`);
	assertEquals(selectedRow(TREE, ["mnt-prj-a", "stage"]), "mnt-prj-a/stage");
	assertEquals(selectedRow(TREE, ["gone"]), LIBRARY_KEY);
});

test("a deep link opens its ancestors and reads each lazy level on the way", () => {
	assertEquals(openChain(["f1", "f2"]), ["f1"]);
	assertEquals(openChain(["drives", CONNECTION, "G1", "G2"]), [
		`drives/${CONNECTION}`,
		`drives/${CONNECTION}/G1`,
	]);
	assertEquals(lazyPrefixes(["drives", CONNECTION, "G1"]), [
		["drives", CONNECTION],
		["drives", CONNECTION, "G1"],
	]);
	assertEquals(lazyPrefixes(["mnt-prj-a", "stage", "unit"]), [["mnt-prj-a"]]);
	assertEquals(lazyPrefixes(["f1", "f2"]), []);
});

test("a filter keeps every ancestor of a match", () => {
	const rows = filterRows(laneTree(TREE, {}), "logos");
	assertEquals(rows.map((row) => row.label), ["Library"]);
	assertEquals(rows[0].children[0].children.map((row) => row.label), ["Logos"]);
});

test("a folder knows the folder it sits in, and the library's own folders sit at its root", () => {
	const rows = laneTree(TREE, {});
	const brand = rows[0].children[0];
	assertEquals(parentFolderId(rows, brand), null);
	assertEquals(parentFolderId(rows, brand.children[0]), brand.folderId);
});
