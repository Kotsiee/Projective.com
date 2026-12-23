import { assertEquals } from "@std/assert";
import {
	ancestorsOf,
	bestRow,
	checkStates,
	indexTree,
	selectionSummary,
	toggleChecked,
	type TreeNode,
	treeRows,
} from "./tree-select-model.ts";
import { test } from "@projective/testing";

const leaf = (key: string, detail?: string): TreeNode => ({ key, label: key, detail });
const TREE: TreeNode[] = [
	{
		key: "image",
		label: "Images",
		children: [
			{ key: "image/raster", label: "Raster images", children: [leaf(".png"), leaf(".jpg")] },
			{
				key: "image/vector",
				label: "Vector",
				children: [leaf(".fig", "Figma Design File"), leaf(".svg")],
			},
		],
	},
	{ key: "doc", label: "Documents", children: [leaf(".pdf", "Adobe PDF"), leaf(".docx")] },
	leaf("link"),
];
const NODE = indexTree(TREE).nodes;
const keys = (rows: ReturnType<typeof treeRows>) => rows.map((r) => r.node.key);
const toggle = (value: string[], key: string) => toggleChecked(TREE, value, NODE.get(key)!);

// #region Rows
test("everything starts closed, and a branch opens only its own children", () => {
	assertEquals(keys(treeRows(TREE, new Set())), ["image", "doc", "link"]);
	const rows = treeRows(TREE, new Set(["image"]));
	assertEquals(keys(rows), ["image", "image/raster", "image/vector", "doc", "link"]);
	assertEquals(rows.map((r) => r.level), [1, 2, 2, 1, 1]);
	assertEquals(rows[2].parent, "image");
	assertEquals([rows[2].position, rows[2].siblings], [2, 2]);
	assertEquals(rows.map((r) => r.expanded), [true, false, false, false, false]);
});

test("a search finds an extension by name or by what it is, inside its branches", () => {
	for (const query of [".fig", "fig", "*.fig", "FIGMA"]) {
		assertEquals(keys(treeRows(TREE, new Set(), query)), ["image", "image/vector", ".fig"], query);
	}
	assertEquals(keys(treeRows(TREE, new Set(), "nothing")), []);
});

test("a branch that matches stays closed until it is opened, and then shows all of it", () => {
	assertEquals(keys(treeRows(TREE, new Set(), "documents")), ["doc"]);
	assertEquals(keys(treeRows(TREE, new Set(), "documents", new Set(["doc"]))), [
		"doc",
		".pdf",
		".docx",
	]);
});

test("a branch a search opened can be closed again", () => {
	assertEquals(keys(treeRows(TREE, new Set(), ".fig", new Set(["image/vector"]))), [
		"image",
		"image/vector",
	]);
});

test("Enter on a search lands on the match, never on the branch around it", () => {
	const best = (query: string) => {
		const rows = treeRows(TREE, new Set(), query);
		return rows[bestRow(rows, query)]?.node.key;
	};
	assertEquals(best("pdf"), ".pdf");
	assertEquals(best(".sv"), ".svg");
	assertEquals(best("figma"), ".fig");
	assertEquals(best("Vector"), "image/vector");
	assertEquals(best("nothing"), undefined);
});

test("ancestors run from the nearest branch up", () => {
	assertEquals(ancestorsOf(indexTree(TREE), ".fig"), ["image/vector", "image"]);
	assertEquals(ancestorsOf(indexTree(TREE), "link"), []);
	assertEquals(ancestorsOf(indexTree(TREE), "unknown"), []);
});
// #endregion

// #region Ticking
test("ticking is stored as the shortest list that says it", () => {
	assertEquals(toggle([], ".fig"), [".fig"]);
	assertEquals(toggle([".fig"], ".svg"), ["image/vector"]);
	assertEquals(toggle(["image/vector"], "image/raster"), ["image"]);
	assertEquals(toggle(["link"], "image"), ["image", "link"], "tree order, not click order");
});

test("unticking one part spells out what is left", () => {
	assertEquals(toggle(["image"], ".fig"), ["image/raster", ".svg"]);
	assertEquals(toggle(["image"], "image"), []);
	assertEquals(toggle([".fig"], ".fig"), []);
});

test("a partly ticked branch is mixed, and clicking it ticks the rest", () => {
	const states = checkStates(TREE, [".fig"]);
	assertEquals(states.get("image"), "mixed");
	assertEquals(states.get("image/vector"), "mixed");
	assertEquals(states.get("image/raster"), "false");
	assertEquals(states.get(".fig"), "true");
	assertEquals(toggle([".fig"], "image"), ["image"]);
});

test("a ticked branch ticks everything in it, and so do all of its children", () => {
	assertEquals(checkStates(TREE, ["image"]).get(".svg"), "true");
	assertEquals(checkStates(TREE, [".pdf", ".docx"]).get("doc"), "true");
});

test("a key the tree does not have survives a click", () => {
	assertEquals(toggle([".prproj", ".pdf"], "link"), [".pdf", "link", ".prproj"]);
});

test("a group is never a value itself", () => {
	const tree: TreeNode[] = [
		{ key: "own", label: "Your own", group: true, children: [leaf(".abc"), leaf(".xyz")] },
		...TREE,
	];
	const own = tree[0];
	assertEquals(toggleChecked(tree, [], own), [".abc", ".xyz"]);
	assertEquals(checkStates(tree, [".abc", ".xyz"]).get("own"), "true");
	assertEquals(toggleChecked(tree, [".abc", ".xyz"], own), []);
});

test("a disabled node keeps its box whatever happens around it", () => {
	const tree: TreeNode[] = [
		{ key: "a", label: "A", children: [leaf("a1"), { ...leaf("a2"), disabled: true }] },
	];
	assertEquals(toggleChecked(tree, [], tree[0]), ["a1"]);
	assertEquals(toggleChecked(tree, ["a1"], tree[0]), []);
});
// #endregion

test("a selection reads as names while there are few of them", () => {
	assertEquals(selectionSummary([]), "");
	assertEquals(selectionSummary(["Images", ".fig", ".pdf"]), "Images, .fig, .pdf");
	assertEquals(selectionSummary(["Images", ".fig", ".pdf", ".svg"]), "Images, .fig and 2 more");
});
