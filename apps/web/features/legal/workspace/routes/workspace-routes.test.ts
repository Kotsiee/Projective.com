import { assert, assertEquals, assertFalse } from "@std/assert";
import { test } from "@projective/testing";
import { readFile, stat } from "node:fs/promises";

/**
 * The IP workspace's addresses: the index, the transfer records (LG4, Decision #643) and the audit
 * packs (LG5, Decision #646) are built pages, so no unbuilt 404 handler is left (LG0 undone). A
 * handler runs only after the `(dashboard)` guard has admitted a signed-in adult, so a guest still meets
 * the login redirect and a 13–17 account is still sent home first.
 */

// Read as text: the pages' screens carry the legal style island, whose CSS `deno test` cannot load.
test("the workspace index, its transfer records and its audit packs are built pages", async () => {
	for (
		const [file, screen] of [
			["index.tsx", "WorkspaceScreen.tsx"],
			["transfers.tsx", "TransfersScreen.tsx"],
			["audit-packs.tsx", "AuditPacksScreen.tsx"],
		]
	) {
		const source = await readFile(
			new URL(`../../../../routes/(dashboard)/legal/workspace/${file}`, import.meta.url),
			"utf8",
		);
		assert(source.includes(screen), `${file} re-exports ${screen}`);
		assertFalse(source.includes("unbuiltWorkspaceHandler"), `${file} is no longer the unbuilt 404`);
	}
});

test("a pack's download is its own route under the page, in the (dashboard) group", async () => {
	const source = await readFile(
		new URL(
			"../../../../routes/(dashboard)/legal/workspace/audit-packs/[slug]/download.ts",
			import.meta.url,
		),
		"utf8",
	);
	assert(source.includes("audit-pack-download.ts"));
});

test("no unbuilt workspace handler is left", async () => {
	const gone = await stat(new URL("./workspace-handler.ts", import.meta.url)).then(
		() => false,
		() => true,
	);
	assertEquals(gone, true);
});
