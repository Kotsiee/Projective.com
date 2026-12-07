/// <reference lib="dom" />
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { clearQueryCache, readCache, writeCache } from "@web/utils/query-cache.ts";
import type { AssetListPage, AssetListParams } from "../types/file-types.ts";
import {
	FILES_CACHE_PREFIX,
	FILES_CACHE_TTL_MS,
	filesCacheEpoch,
	filesListKey,
	invalidateFilesCache,
	readFilesPage,
	readPaintOf,
	rememberFilesPage,
} from "./files-cache.ts";

// #region Fixtures
const ROOT: AssetListParams = { scope: "hub", sort: "date", dir: "desc" };

function page(patch: Partial<AssetListPage> = {}): AssetListPage {
	return {
		scope: "hub",
		subjectId: "usr-1",
		folderId: null,
		items: [],
		folders: [],
		crumbs: [],
		hasMore: false,
		nextCursor: null,
		total: 0,
		viewerId: "usr-1",
		readOnly: false,
		quota: null,
		...patch,
	};
}

/** Pretend to be a browser page rendered for `scope` (the cache is inert without a `document`). */
function onPage(scope = "ufiles"): void {
	(globalThis as { document?: unknown }).document = {
		documentElement: { dataset: { cacheScope: scope } },
	};
}

/** Back to the server: nothing left in the cache (memory or storage), and no `document`. */
function offPage(): void {
	clearQueryCache();
	delete (globalThis as { document?: unknown }).document;
}
// #endregion

// #region Keys
Deno.test("filesListKey is prefixed, and names the scope and every input that was sent", () => {
	const key = filesListKey({
		...ROOT,
		subjectId: "usr-1",
		path: ["Clients", "Acme"],
		categories: ["Image"],
		query: "logo",
	});
	assert(key.startsWith(`${FILES_CACHE_PREFIX}list?`));
	for (const part of ["scope=hub", "subjectId=usr-1", "sort=date", "dir=desc", "query=logo"]) {
		assert(key.includes(part), `${part} in ${key}`);
	}
	assert(key.includes("categories=Image"));
});

Deno.test("filesListKey leaves the cursor out: every page of a listing is one first-page entry", () => {
	assertEquals(filesListKey({ ...ROOT, cursor: "itm-9" }), filesListKey(ROOT));
	assertEquals(filesListKey({ ...ROOT, cursor: null }), filesListKey(ROOT));
});

Deno.test("filesListKey reads a facet as a set, and an absent and a null subject as one request", () => {
	assertEquals(
		filesListKey({ ...ROOT, categories: ["Video", "Image"], sources: ["link", "supabase"] }),
		filesListKey({
			...ROOT,
			categories: ["Image", "Video", "Image"],
			sources: ["supabase", "link"],
		}),
	);
	assertEquals(filesListKey({ ...ROOT, categories: [] }), filesListKey(ROOT));
	assertEquals(filesListKey({ ...ROOT, subjectId: null }), filesListKey(ROOT));
	assertEquals(filesListKey({ ...ROOT, query: "  " }), filesListKey(ROOT));
});

Deno.test("filesListKey tells apart a folder named a/b from the nested pair, and every other input", () => {
	assertNotEquals(
		filesListKey({ ...ROOT, path: ["a/b"] }),
		filesListKey({ ...ROOT, path: ["a", "b"] }),
	);
	const base = filesListKey(ROOT);
	const variants: AssetListParams[] = [
		{ ...ROOT, path: ["Clients"] },
		{ ...ROOT, dir: "asc" },
		{ ...ROOT, sort: "name" },
		{ ...ROOT, visibility: ["public"] },
		{ ...ROOT, query: "logo" },
		{ ...ROOT, subjectId: "usr-2" },
		{ ...ROOT, scope: "workspace", subjectId: "biz-1" },
		{ ...ROOT, channelId: "chn-1" },
	];
	const keys = new Set(variants.map(filesListKey));
	assertEquals(keys.size, variants.length);
	assert(!keys.has(base));
});
// #endregion

// #region Paint
Deno.test("readPaintOf paints a held listing at once, re-reading only a stale one", () => {
	assertEquals(readPaintOf({ stale: false }, true, 0), "fresh");
	assertEquals(readPaintOf({ stale: true }, true, 0), "quiet");
	assertEquals(readPaintOf({ stale: true }, false, 12), "quiet");
});

Deno.test("readPaintOf stands placeholders in for a new place, and keeps the same place's rows", () => {
	assertEquals(readPaintOf(null, true, 12), "placeholders");
	assertEquals(readPaintOf(null, false, 0), "placeholders");
	assertEquals(readPaintOf(null, false, 12), "dim");
});
// #endregion

// #region Entries
Deno.test("rememberFilesPage stores an answer readFilesPage paints, fresh for the TTL", () => {
	onPage();
	try {
		const key = filesListKey(ROOT);
		assert(rememberFilesPage(key, page({ total: 3 }), filesCacheEpoch()));
		const hit = readFilesPage(key);
		assertEquals(hit?.data.total, 3);
		assertEquals(hit?.stale, false);
		assertEquals(readFilesPage(key, Date.now() + FILES_CACHE_TTL_MS + 1)?.stale, true);
	} finally {
		offPage();
	}
});

Deno.test("rememberFilesPage refuses an answer that left before a write landed", () => {
	onPage();
	try {
		const key = filesListKey(ROOT);
		const since = filesCacheEpoch();
		invalidateFilesCache();
		assertEquals(rememberFilesPage(key, page(), since), false);
		assertEquals(readFilesPage(key), null);
		assert(rememberFilesPage(key, page(), filesCacheEpoch()));
	} finally {
		offPage();
	}
});

Deno.test("invalidateFilesCache drops every hub listing and nothing outside the slice", () => {
	onPage();
	try {
		const root = filesListKey(ROOT);
		const deep = filesListKey({ ...ROOT, path: ["Clients"] });
		rememberFilesPage(root, page(), filesCacheEpoch());
		rememberFilesPage(deep, page(), filesCacheEpoch());
		writeCache("saved:all:*", { items: [] });
		invalidateFilesCache();
		assertEquals(readFilesPage(root), null);
		assertEquals(readFilesPage(deep), null);
		assert(readCache("saved:all:*") !== null);
	} finally {
		offPage();
	}
});

Deno.test("readFilesPage ignores an entry that no longer has the listing's shape", () => {
	onPage();
	try {
		const key = filesListKey(ROOT);
		writeCache(key, { items: "not a list" });
		assertEquals(readFilesPage(key), null);
	} finally {
		offPage();
	}
});

Deno.test("the slice is inert on the server: an answer is accepted, and nothing is painted", () => {
	offPage();
	const key = filesListKey(ROOT);
	assert(rememberFilesPage(key, page(), filesCacheEpoch()));
	assertEquals(readFilesPage(key), null);
});
// #endregion
