/**
 * `npm run start` keeps its build to itself (`scripts/start.ts`): the folder it serves is not one that
 * `npm run build` empties, and it sees a taken port before it builds over a running server's files.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { test } from "@projective/testing";
import { type AddressInfo, createServer } from "node:net";
import { portIsFree, START_BUILD_DIR } from "./start.ts";

test("start's build folder is outside the client/ and server/ that npm run build empties", () => {
	assert(START_BUILD_DIR.startsWith("apps/web/_fresh/"), "build output stays under _fresh");
	for (const emptied of ["apps/web/_fresh/client", "apps/web/_fresh/server"]) {
		assertFalse(`${START_BUILD_DIR}/`.startsWith(`${emptied}/`), emptied);
	}
});

test("a port reads as taken while a server listens on it, and as free once it closes", async () => {
	const server = createServer();
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	const { port } = server.address() as AddressInfo;
	assertEquals(await portIsFree(port, "127.0.0.1"), false);
	await new Promise((done) => server.close(done));
	assertEquals(await portIsFree(port, "127.0.0.1"), true);
});
