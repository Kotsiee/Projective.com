import { assertEquals } from "@std/assert";
import { connectSharedStore } from "./kv.ts";
import { valkeyStore } from "./shared-store-valkey.ts";
import { sharedStoreConformance } from "./shared-store.testing.ts";
import { test } from "@projective/testing";

/**
 * shared_store_valkey_test — the conformance suite on a real Valkey server (Decision #757). It runs
 * only when `SHARED_STORE_TEST_URL` names one, so `deno task test:unit` (no server, no
 * `--allow-net`) skips it. Locally:
 *
 *   docker run -d --rm --name pj-valkey -p 6379:6379 valkey/valkey:8
 *   SHARED_STORE_TEST_URL=redis://127.0.0.1:6379 deno test --allow-env --allow-read --allow-net \
 *     packages/backend/core/shared-store-valkey.test.ts
 *
 * The store and its peer are two connections, standing for two instances of the app.
 */

/** The test server, read without naming `Deno`, so the file loads on Node too. */
const url = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
	?.SHARED_STORE_TEST_URL;

/** Wait until `store` answers, so a case never races the background connect. */
async function ready(store: ReturnType<typeof valkeyStore>): Promise<void> {
	const probe = ["conformance", "ready", crypto.randomUUID()];
	for (let tries = 0; tries < 50; tries++) {
		if (await store.set(probe, 1, 1_000)) return;
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	throw new Error("the Valkey test server did not answer within 5 s");
}

sharedStoreConformance({
	name: "Valkey",
	ignore: !url,
	async open() {
		const store = valkeyStore(url!);
		const peer = valkeyStore(url!);
		await Promise.all([ready(store), ready(peer)]);
		return {
			store,
			peer,
			close: async () => {
				await Promise.all([store.close(), peer.close()]);
			},
		};
	},
});

test({
	name: "Valkey — SHARED_STORE_URL naming a server opens the Valkey store",
	ignore: !url,
	sanitizeResources: false,
	sanitizeOps: false,
	async fn() {
		const store = await connectSharedStore(url);
		try {
			assertEquals(store?.kind, "valkey");
		} finally {
			await store?.close();
		}
	},
});

test({
	name: "Valkey — an unreachable server is a miss, a refused write and no watch, never a throw",
	ignore: !url,
	sanitizeResources: false,
	sanitizeOps: false,
	async fn() {
		const warn = console.warn;
		console.warn = () => {};
		const store = valkeyStore("redis://127.0.0.1:1");
		try {
			const started = Date.now();
			assertEquals(await store.get(["conformance", "down"]), null);
			assertEquals(await store.set(["conformance", "down"], 1, 1_000), false);
			await store.delete(["conformance", "down"]);
			assertEquals(await store.watch(["conformance", "down"]), null);
			assertEquals(Date.now() - started < 1_500, true, "failed fast");
		} finally {
			await store.close();
			console.warn = warn;
		}
	},
});
