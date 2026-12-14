import { assertEquals } from "@std/assert";
import {
	dragAttrs,
	dragOf,
	DROP_ATTR,
	dropAttrs,
	folderOfDrop,
	isIdleDrop,
	payloadOf,
} from "./files-dnd.ts";
import { test } from "@projective/testing";

test("a drag id round-trips, whatever the id holds", () => {
	const id = Object.values(dragAttrs("asset", "google_drive:F1"))[0];
	assertEquals(dragOf(id), { kind: "asset", id: "google_drive:F1" });
	assertEquals(dragOf("folder:abc"), { kind: "folder", id: "abc" });
});

test("the library root is a destination, not a missing folder", () => {
	assertEquals(folderOfDrop(dropAttrs(null)[DROP_ATTR]), null);
	assertEquals(folderOfDrop(dropAttrs("abc")[DROP_ATTR]), "abc");
});

test("a drag from a selected file carries the selection, minus what the viewer cannot move", () => {
	const manageable = { assetIds: ["a", "b"], folderIds: [] };
	assertEquals(payloadOf({ kind: "asset", id: "a" }, ["a", "b", "locked"], manageable), {
		assetIds: ["a", "b"],
		folderIds: [],
	});
});

test("a drag from a selected item carries the selected folders with the files", () => {
	const manageable = { assetIds: ["a"], folderIds: ["f"] };
	const carried = { assetIds: ["a"], folderIds: ["f"] };
	assertEquals(payloadOf({ kind: "asset", id: "a" }, ["f", "a"], manageable), carried);
	assertEquals(payloadOf({ kind: "folder", id: "f" }, ["f", "a"], manageable), carried);
});

test("a drag from an unselected file carries only itself", () => {
	const manageable = { assetIds: ["a", "b"], folderIds: [] };
	assertEquals(payloadOf({ kind: "asset", id: "b" }, ["a"], manageable).assetIds, ["b"]);
});

test("an unselected folder travels alone, whatever is selected", () => {
	const manageable = { assetIds: ["a"], folderIds: ["f"] };
	assertEquals(payloadOf({ kind: "folder", id: "f" }, ["a"], manageable), {
		assetIds: [],
		folderIds: ["f"],
	});
});

test("dropping on where the rows already are, or a folder on itself, does nothing", () => {
	const files = { assetIds: ["a"], folderIds: [] };
	const folder = { assetIds: [], folderIds: ["f"] };
	assertEquals(isIdleDrop(files, "here", "here"), true);
	assertEquals(isIdleDrop(files, null, null), true);
	assertEquals(isIdleDrop(folder, "f", "here"), true);
	assertEquals(isIdleDrop(files, "there", "here"), false);
	assertEquals(isIdleDrop(files, null, "here"), false);
});
