/// <reference lib="dom" />
import { assert, assertEquals } from "@std/assert";
import { SessionKeys } from "./storage-keys.ts";
import {
	cacheScopeOf,
	clearQueryCache,
	DEFAULT_TTL_MS,
	GUEST_SCOPE,
	invalidateCache,
	MAX_AGE_MS,
	MAX_ENTRIES,
	MAX_ENTRY_CHARS,
	prefetchQuery,
	readCache,
	writeCache,
} from "./query-cache.ts";

// #region Fake page
/** Pretend to be a browser page rendered for `scope` (the cache is inert without a `document`). */
function onPage(scope: string): void {
	(globalThis as { document?: unknown }).document = {
		documentElement: { dataset: { cacheScope: scope } },
	};
}

/** Back to the server: no `document`. */
function onServer(): void {
	delete (globalThis as { document?: unknown }).document;
}

function storedKeys(): string[] {
	const out: string[] = [];
	for (let i = 0; i < sessionStorage.length; i++) {
		const k = sessionStorage.key(i);
		if (k && k.startsWith(SessionKeys.QUERY_CACHE)) out.push(k);
	}
	return out.sort();
}

function fresh(scope = "u1"): void {
	onPage(scope);
	clearQueryCache();
	sessionStorage.clear();
}
// #endregion

Deno.test("query cache — scope is guest, or a stable hash of user AND acting context", () => {
	assertEquals(cacheScopeOf(null), GUEST_SCOPE);
	assertEquals(cacheScopeOf({ userId: null, contextType: "personal" }), GUEST_SCOPE);
	const a = cacheScopeOf({ userId: "u-1", contextType: "personal" });
	assertEquals(a, cacheScopeOf({ userId: "u-1", contextType: "personal", contextId: null }));
	assert(a.startsWith("u"));
	assert(a !== cacheScopeOf({ userId: "u-2", contextType: "personal" }));
	assert(a !== cacheScopeOf({ userId: "u-1", contextType: "team", contextId: "t-1" }));
	assert(!a.includes("u-1"), "the raw user id never becomes a storage key");
});

Deno.test("query cache — inert on the server (Deno's sessionStorage is process-wide)", () => {
	sessionStorage.clear();
	onServer();
	writeCache("saved:all", [1, 2, 3]);
	assertEquals(readCache("saved:all"), null);
	assertEquals(storedKeys(), []);
});

Deno.test("query cache — a write is read back fresh, then stale past its TTL", () => {
	fresh();
	writeCache("saved:all", { n: 1 }, 1_000, 10_000);
	assertEquals(readCache("saved:all", 10_500), { data: { n: 1 }, at: 10_000, stale: false });
	assertEquals(readCache("saved:all", 11_000)?.stale, true);
	assertEquals(DEFAULT_TTL_MS, 30_000);
});

Deno.test("query cache — persisted across pages of the same scope (the next page's first render)", () => {
	fresh();
	writeCache("projects:list", ["a"], 60_000);
	// A new page: same tab, same scope, empty memory.
	clearMemoryOnly();
	assertEquals(readCache<string[]>("projects:list")?.data, ["a"]);
});

Deno.test("query cache — past the max age an entry is dropped, not painted", () => {
	fresh();
	writeCache("old", 1, 1_000, 0);
	assertEquals(readCache("old", MAX_AGE_MS + 1), null);
	assertEquals(readCache("old", 1), null);
});

Deno.test("query cache — another user or acting context purges everything", () => {
	fresh("u1");
	writeCache("inbox", ["mine"], 60_000);
	assert(storedKeys().some((k) => k.endsWith(":inbox")));
	onPage("u2");
	assertEquals(readCache("inbox"), null);
	assert(!storedKeys().some((k) => k.endsWith(":inbox")), "the previous scope's entry is deleted");
	onPage("u1");
	assertEquals(readCache("inbox"), null, "switching back does not resurrect it");
});

Deno.test("query cache — invalidate by prefix, clear on sign-out (snapshot included)", () => {
	fresh();
	writeCache("files:root", 1, 60_000);
	writeCache("files:f1", 2, 60_000);
	writeCache("saved:all", 3, 60_000);
	invalidateCache("files:");
	assertEquals(readCache("files:root"), null);
	assertEquals(readCache("files:f1"), null);
	assertEquals(readCache<number>("saved:all")?.data, 3);
	sessionStorage.setItem(SessionKeys.SHELL_USER, "{}");
	clearQueryCache();
	assertEquals(storedKeys(), []);
	assertEquals(sessionStorage.getItem(SessionKeys.SHELL_USER), null);
	assertEquals(readCache("saved:all"), null);
});

Deno.test("query cache — the oldest entries are evicted past the cap", () => {
	fresh();
	for (let i = 0; i <= MAX_ENTRIES; i++) writeCache(`k${i}`, i, 60_000, 1_000 + i);
	clearMemoryOnly();
	assertEquals(readCache("k0", 2_000), null, "the oldest is gone from storage");
	assertEquals(readCache<number>(`k${MAX_ENTRIES}`, 2_000)?.data, MAX_ENTRIES);
});

Deno.test("query cache — an oversized entry lives in memory only", () => {
	fresh();
	const big = "x".repeat(MAX_ENTRY_CHARS + 10);
	writeCache("big", big, 60_000);
	assertEquals(readCache<string>("big")?.data.length, big.length);
	assert(!storedKeys().some((k) => k.endsWith(":big")));
});

Deno.test("query cache — prefetch fills a miss once, skips a fresh hit, never caches a failure", async () => {
	fresh();
	let calls = 0;
	const fetcher = () => {
		calls++;
		return Promise.resolve({ ok: true });
	};
	await Promise.all([prefetchQuery("p", fetcher), prefetchQuery("p", fetcher)]);
	assertEquals(calls, 1, "in-flight requests for one key are shared");
	await prefetchQuery("p", fetcher);
	assertEquals(calls, 1, "a fresh entry is not refetched");
	await prefetchQuery("q", () => Promise.reject(new Error("401")));
	assertEquals(readCache("q"), null);
	onServer();
});

/**
 * Simulate a new page in the same tab: the module's memory is per page, so drop it while keeping
 * `sessionStorage`. Done by bouncing through another scope's purge would delete storage too, so the
 * memory is cleared by re-reading under a forced scope reset instead.
 */
function clearMemoryOnly(): void {
	const snapshot: Array<[string, string]> = [];
	for (let i = 0; i < sessionStorage.length; i++) {
		const k = sessionStorage.key(i)!;
		snapshot.push([k, sessionStorage.getItem(k)!]);
	}
	clearQueryCache();
	for (const [k, v] of snapshot) sessionStorage.setItem(k, v);
}
