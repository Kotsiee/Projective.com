import { assertEquals } from "@std/assert";
import { fmtSize } from "@server/services/files/asset-row.ts";
import type { AssetFolder, AssetItem, AssetTreeNode } from "../types/file-types.ts";
import {
	accessNoteOf,
	addTargetsOf,
	canAddFolderAt,
	libraryRootLabel,
	moveTargetsOf,
	type PlaceFacts,
	placeKindOf,
	placeStats,
	sizeLabelOf,
	summariseSelection,
} from "./folder-inspector.ts";

function file(id: string, sizeBytes: number, extra: Partial<AssetItem> = {}): AssetItem {
	return {
		id,
		sizeBytes,
		source: "supabase",
		status: "uploaded",
		canManage: true,
		...extra,
	} as AssetItem;
}

function folder(id: string, sizeBytes: number, canManage = true): AssetFolder {
	return { id, sizeBytes, canManage } as AssetFolder;
}

function node(
	segment: string,
	folderId: string | null,
	children: AssetTreeNode[] = [],
	extra: Partial<AssetTreeNode> = {},
): AssetTreeNode {
	return {
		segment,
		kind: "folder",
		nodeKind: "folder",
		label: segment,
		folderId,
		fileCount: 0,
		children,
		...extra,
	} as AssetTreeNode;
}

const PLACE: PlaceFacts = {
	scope: "workspace",
	path: [],
	owner: "Atelier Nova",
	name: "Atelier Nova",
	readOnly: false,
};

Deno.test("sizeLabelOf reads the way the server labels a size", () => {
	for (
		const n of [
			0,
			1,
			1023,
			1024,
			2048,
			10 * 1024,
			1024 ** 2 - 1,
			1024 ** 2,
			15 * 1024 ** 2,
			1024 ** 3,
			3.3 * 1024 ** 3,
		]
	) {
		assertEquals(sizeLabelOf(n), fmtSize(Math.floor(n)), `${n} bytes`);
	}
	assertEquals(sizeLabelOf(-5), "0 B");
	assertEquals(sizeLabelOf(Number.NaN), "0 B");
});

Deno.test("placeKindOf tells the library from the console drive's mounts", () => {
	assertEquals(placeKindOf("workspace", []), "library");
	assertEquals(placeKindOf("workspace", ["briefs"]), "library");
	assertEquals(placeKindOf("workspace", ["mnt-projects"]), "projects");
	assertEquals(placeKindOf("workspace", ["mnt-projects", "mnt-prj-abc"]), "project");
	assertEquals(placeKindOf("workspace", ["mnt-shared"]), "shared");
	assertEquals(placeKindOf("workspace", ["mnt-shared", "x"]), "other");
	assertEquals(placeKindOf("hub", ["mnt-shared"]), "library");
	assertEquals(placeKindOf("project", []), "other");
});

Deno.test("accessNoteOf says who may do what, per place", () => {
	assertEquals(
		accessNoteOf(PLACE),
		"All active members of Atelier Nova can view & upload. Only a file's uploader can rename, move or delete it.",
	);
	assertEquals(
		accessNoteOf({ ...PLACE, readOnly: true }),
		"Atelier Nova is archived. Its members can still view these files; nothing new can be added.",
	);
	assertEquals(
		accessNoteOf({ ...PLACE, path: ["mnt-projects", "mnt-prj-abc"], name: "Brand refresh" }),
		"Read in place from Brand refresh: you see the files you can open in the project, and its members manage them there.",
	);
	assertEquals(
		accessNoteOf({ ...PLACE, path: ["mnt-shared"] })?.startsWith("Files shared with Atelier Nova"),
		true,
	);
	assertEquals(
		accessNoteOf({ ...PLACE, path: ["mnt-projects"] })?.startsWith("Every project Atelier Nova"),
		true,
	);
	assertEquals(accessNoteOf({ ...PLACE, scope: "project" }), null);
	assertEquals(accessNoteOf({ ...PLACE, path: ["mnt-shared", "x"] }), null);
});

Deno.test("canAddFolderAt allows only a writable library", () => {
	assertEquals(canAddFolderAt(PLACE), true);
	assertEquals(canAddFolderAt({ ...PLACE, path: ["briefs"] }), true);
	assertEquals(canAddFolderAt({ ...PLACE, readOnly: true }), false);
	assertEquals(canAddFolderAt({ ...PLACE, path: ["mnt-projects"] }), false);
	assertEquals(canAddFolderAt({ ...PLACE, path: ["mnt-shared"] }), false);
	assertEquals(canAddFolderAt({ ...PLACE, scope: "project" }), false);
});

Deno.test("summariseSelection adds up files and folders, and keeps the viewer's own rows apart", () => {
	const items = [
		file("a", 1024),
		file("b", 2048, { canManage: false }),
		file("l", 0, { source: "link" }),
		file("d", 50, { source: "google_drive" } as Partial<AssetItem>),
		file("q", 10, { status: "quarantined" }),
		file("z", 99),
	];
	const folders = [folder("f1", 4096), folder("f2", 100, false)];
	const s = summariseSelection(["a", "b", "l", "d", "q", "f1", "f2", "gone"], items, folders);
	assertEquals(s.count, 7);
	assertEquals(s.bytes, 1024 + 2048 + 0 + 50 + 10 + 4096 + 100);
	assertEquals(s.sizeLabel, fmtSize(s.bytes));
	assertEquals(s.downloadable.map((f) => f.id), ["a", "b"]);
	assertEquals(s.manageable, { assetIds: ["a", "l", "d", "q"], folderIds: ["f1"] });
	assertEquals(s.manageableCount, 5);
});

Deno.test("placeStats withholds a size it cannot vouch for", () => {
	const stats = placeStats([file("a", 1024)], [folder("f", 1024)], { complete: true });
	assertEquals(stats, { count: 2, sizeLabel: "2.0 KB" });
	assertEquals(placeStats([file("a", 1024)], [], { complete: false }), {
		count: 1,
		sizeLabel: null,
	});
});

Deno.test("moveTargetsOf offers library folders, never the selection, its insides or a mount", () => {
	const tree: AssetTreeNode[] = [
		node("root", null, [
			node("briefs", "f-briefs", [node("old", "f-old")]),
			node("assets", "f-assets", [node("logos", "f-logos")]),
		], { nodeKind: "root" }),
		node("mnt-projects", null, [node("mnt-prj-a", "mnt-prj-a", [], { readOnly: true })], {
			nodeKind: "projects",
		}),
		node("mnt-shared", null, [], { nodeKind: "shared" }),
	];
	assertEquals(
		moveTargetsOf(tree, {
			rootLabel: "Atelier Nova",
			currentFolderId: "f-assets",
			movingFolderIds: ["f-briefs"],
		}),
		[
			{ folderId: null, label: "Atelier Nova", depth: 0 },
			{ folderId: "f-logos", label: "logos", depth: 2 },
		],
	);
	assertEquals(
		moveTargetsOf(tree, { rootLabel: "Atelier Nova", currentFolderId: null, movingFolderIds: [] })
			.map((t) => t.folderId),
		["f-briefs", "f-old", "f-assets", "f-logos"],
	);
});

Deno.test("addTargetsOf starts at the root and offers every library folder, never a mount (#568 (b))", () => {
	const tree: AssetTreeNode[] = [
		node("root", null, [
			node("briefs", "f-briefs", [node("old", "f-old")]),
			node("assets", "f-assets"),
		], { nodeKind: "root", label: "Library" }),
		node("drive", null, [node("drv-a", "drv-a", [], { readOnly: true })], { nodeKind: "drive" }),
	];
	assertEquals(addTargetsOf(tree, "Library"), [
		{ folderId: null, label: "Library", depth: 0 },
		{ folderId: "f-briefs", label: "briefs", depth: 1 },
		{ folderId: "f-old", label: "old", depth: 2 },
		{ folderId: "f-assets", label: "assets", depth: 1 },
	]);
	// A library with no folders offers its root alone, so the hub adds straight to it.
	assertEquals(addTargetsOf([node("root", null, [], { nodeKind: "root" })], "Library"), [
		{ folderId: null, label: "Library", depth: 0 },
	]);
});

Deno.test("libraryRootLabel reads the root node's own label, else Library", () => {
	assertEquals(
		libraryRootLabel([node("root", null, [], { nodeKind: "root", label: "Atelier Nova" })]),
		"Atelier Nova",
	);
	assertEquals(
		libraryRootLabel([node("root", null, [], { nodeKind: "root", label: "" })]),
		"Library",
	);
	assertEquals(libraryRootLabel([]), "Library");
});
