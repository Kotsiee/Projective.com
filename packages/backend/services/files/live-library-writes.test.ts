import { assertEquals } from "@std/assert";
import { removalMessage, unmountedIds } from "./live-library-writes.ts";
import { test } from "@projective/testing";

// #region unmountedIds
test("unmountedIds: reads the door's bare ids and drops anything else (#568 ruling 2)", () => {
	assertEquals(unmountedIds(["a", "b"]), ["a", "b"]);
	assertEquals(unmountedIds([{ unmount_items: "a" }, { other: "b" }, null, 7]), ["a"]);
	assertEquals(unmountedIds(null), []);
	assertEquals(unmountedIds({ unmount_items: "a" }), []);
});
// #endregion

// #region removalMessage
test("removalMessage: taking only mounts out says they left the library (#568 (c))", () => {
	assertEquals(removalMessage(1, 1, false), "Removed 1 file from the library.");
	assertEquals(removalMessage(2, 2, false), "Removed 2 files from the library.");
});

test("removalMessage: any stored file, link or folder in the sweep makes it a delete", () => {
	assertEquals(removalMessage(1, 0, false), "Deleted 1 file.");
	assertEquals(removalMessage(3, 1, false), "Deleted 3 files.");
	assertEquals(removalMessage(2, 2, true), "Deleted 2 items.");
	assertEquals(removalMessage(1, 0, true), "Deleted 1 item.");
});
// #endregion
