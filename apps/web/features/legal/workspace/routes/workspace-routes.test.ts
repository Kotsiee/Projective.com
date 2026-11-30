import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { HttpError } from "fresh";
import { handler as auditPacks } from "@web/routes/(dashboard)/legal/workspace/audit-packs.tsx";

/**
 * The IP workspace's addresses: audit packs answer 404 until LG5 builds them (LG0); the index and the
 * transfer records are LG4's pages, no longer the unbuilt handler. A handler runs only after the
 * `(dashboard)` guard has admitted a signed-in adult, so a guest still meets the login redirect and a
 * 13–17 account is still sent home first.
 */

type Handler = (ctx: unknown) => unknown;

Deno.test("GET /legal/workspace/audit-packs is a 404 for a signed-in adult", async () => {
	const url = new URL("https://projective.test/legal/workspace/audit-packs");
	const ctx = { req: new Request(url), url, params: {}, state: {} };
	const err = await assertRejects(
		async () => await (auditPacks as unknown as Record<string, Handler>).GET(ctx),
		HttpError,
	);
	assertEquals(err.status, 404);
});

// Read as text: the two pages' screens carry the legal style island, whose CSS `deno test` cannot load.
Deno.test("the workspace index and its transfer records are built pages (LG4)", async () => {
	for (
		const [file, screen] of [["index.tsx", "WorkspaceScreen.tsx"], [
			"transfers.tsx",
			"TransfersScreen.tsx",
		]]
	) {
		const source = await Deno.readTextFile(
			new URL(`../../../../routes/(dashboard)/legal/workspace/${file}`, import.meta.url),
		);
		assert(source.includes(screen), `${file} re-exports ${screen}`);
		assertFalse(source.includes("unbuiltWorkspaceHandler"), `${file} is no longer the unbuilt 404`);
	}
});
