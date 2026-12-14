import { assertEquals, assertStringIncludes } from "@std/assert";
import { removalHeader, removalMessage } from "./removal-copy.ts";
import { test } from "@projective/testing";

test("a mounted file's removal says it stays at its provider and only the reference goes", () => {
	const rows = { assetIds: ["a"], folderIds: [], name: "brief.pdf", unmountFrom: "Google Drive" };
	assertEquals(removalHeader(rows), "Remove brief.pdf from Library?");
	assertStringIncludes(removalMessage(rows), "It stays in Google Drive");
	assertStringIncludes(removalMessage(rows), "only Projective's reference is removed");
	assertStringIncludes(removalMessage(rows), "add it again");
});

test("a stored file or folder keeps the delete wording", () => {
	const file = { assetIds: ["a"], folderIds: [], name: "logo.png" };
	assertEquals(removalHeader(file), "Delete logo.png?");
	assertEquals(
		removalMessage(file),
		"It moves to deleted, and anyone holding a share link loses access.",
	);
	const folder = { assetIds: [], folderIds: ["f"], name: "Briefs" };
	assertStringIncludes(removalMessage(folder), "Everything inside goes with it");
	assertEquals(removalHeader(null), "Delete this?");
});
