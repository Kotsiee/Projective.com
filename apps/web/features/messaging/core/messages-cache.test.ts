/// <reference lib="dom" />
import { assert, assertEquals, assertRejects } from "@std/assert";
import { clearQueryCache, readCache } from "@web/utils/query-cache.ts";
import {
	CONVERSATION_LIST_TTL_MS,
	conversationListKey,
	invalidateMessagesCache,
	MESSAGES_CACHE_PREFIX,
	messagesCacheEpoch,
	recallConversationList,
	rememberConversationList,
	shareRead,
} from "./messages-cache.ts";
import { conversationListKeyOf } from "./MessagingService.ts";
import type { ConversationListPage } from "../types/messaging-types.ts";

// #region Fake page
/** Pretend to be a browser page rendered for one reader (the cache is inert without a `document`). */
function onPage(): void {
	(globalThis as { document?: unknown }).document = {
		documentElement: { dataset: { cacheScope: "u-messages-test" } },
	};
	clearQueryCache();
	sessionStorage.clear();
}

/** Back to the server: no `document`. */
function onServer(): void {
	delete (globalThis as { document?: unknown }).document;
	sessionStorage.clear();
}

const PAGE: ConversationListPage = {
	conversations: [],
	hasMore: false,
	nextCursor: null,
	total: 0,
};

/** A promise and the handles that settle it. */
function deferred<T>(): {
	promise: Promise<T>;
	resolve: (v: T) => void;
	reject: (e: unknown) => void;
} {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}
// #endregion

// #region Keys
Deno.test("messages cache — a key names the query, whatever order its facets were picked in", () => {
	const a = conversationListKey("role=client&svc=b&svc=a&q=logo");
	const b = conversationListKey("q=logo&svc=a&role=client&svc=b");
	assertEquals(a, b);
	assertEquals(a, `${MESSAGES_CACHE_PREFIX}conversations?q=logo&role=client&svc=a&svc=b`);
	assertEquals(conversationListKey(""), `${MESSAGES_CACHE_PREFIX}conversations?`);
});

Deno.test("messages cache — every server facet stays in the key", () => {
	const base = conversationListKey("role=client");
	assert(base !== conversationListKey("role=freelancer"));
	assert(base !== conversationListKey("role=client&unread=1"));
	assert(base !== conversationListKey("role=client&q=a"));
	assert(base !== conversationListKey("role=client&rel=client"));
	assert(conversationListKey("svc=a") !== conversationListKey("prod=a"));
});

Deno.test("messages cache — the islands' params serialise through the request's own query", () => {
	// The lane omits an empty filter, the body sends `{}`: one query, so one entry.
	assertEquals(
		conversationListKeyOf({ role: "client", filter: {} }),
		conversationListKeyOf({ role: "client" }),
	);
	assertEquals(
		conversationListKeyOf({ role: "client", filter: { serviceIds: ["b", "a"] } }),
		conversationListKeyOf({ filter: { serviceIds: ["a", "b"] }, role: "client" }),
	);
	assert(
		conversationListKeyOf({ role: "client", unread: true }) !==
			conversationListKeyOf({ role: "client" }),
	);
	assert(conversationListKeyOf({ role: "client" }).startsWith(MESSAGES_CACHE_PREFIX));
});
// #endregion

// #region Write-through + invalidation
Deno.test("messages cache — an answer is written through, fresh for the short TTL", () => {
	onPage();
	const key = conversationListKey("role=client");
	assert(rememberConversationList(key, PAGE, messagesCacheEpoch()));
	const hit = recallConversationList(key);
	assertEquals(hit?.data, PAGE);
	assertEquals(hit?.stale, false);
	assertEquals(CONVERSATION_LIST_TTL_MS, 10_000);
	const at = hit!.at;
	assertEquals(readCache(key, at + CONVERSATION_LIST_TTL_MS - 1)?.stale, false);
	assertEquals(readCache(key, at + CONVERSATION_LIST_TTL_MS)?.stale, true);
	onServer();
});

Deno.test("messages cache — a write drops every list and moves the epoch", () => {
	onPage();
	const one = conversationListKey("role=client");
	const two = conversationListKey("role=client&unread=1");
	rememberConversationList(one, PAGE, messagesCacheEpoch());
	rememberConversationList(two, PAGE, messagesCacheEpoch());
	const before = messagesCacheEpoch();
	invalidateMessagesCache();
	assertEquals(messagesCacheEpoch(), before + 1);
	assertEquals(recallConversationList(one), null);
	assertEquals(recallConversationList(two), null);
	onServer();
});

Deno.test("messages cache — a read that began before a write cannot write its answer back", () => {
	onPage();
	const key = conversationListKey("role=client");
	const since = messagesCacheEpoch();
	invalidateMessagesCache();
	assertEquals(rememberConversationList(key, PAGE, since), false);
	assertEquals(recallConversationList(key), null);
	onServer();
});

Deno.test("messages cache — inert on the server", () => {
	onServer();
	const key = conversationListKey("role=client");
	rememberConversationList(key, PAGE, messagesCacheEpoch());
	assertEquals(recallConversationList(key), null);
});
// #endregion

// #region Shared reads
Deno.test("messages cache — one read per key while in flight", async () => {
	let started = 0;
	const gate = deferred<string>();
	const start = () => {
		started += 1;
		return gate.promise;
	};
	const first = shareRead("k:shared", start);
	const second = shareRead("k:shared", start);
	assertEquals(started, 1);
	gate.resolve("rows");
	assertEquals(await first, "rows");
	assertEquals(await second, "rows");
	// Settled: the next caller reads again.
	await shareRead("k:shared", () => {
		started += 1;
		return Promise.resolve("again");
	});
	assertEquals(started, 2);
});

Deno.test("messages cache — a refusal reaches every caller and is not kept", async () => {
	const gate = deferred<string>();
	const first = shareRead("k:refused", () => gate.promise);
	const second = shareRead("k:refused", () => Promise.resolve("never"));
	gate.reject(new Error("Couldn't load"));
	await assertRejects(() => first, Error, "Couldn't load");
	await assertRejects(() => second, Error, "Couldn't load");
	assertEquals(await shareRead("k:refused", () => Promise.resolve("retried")), "retried");
});

Deno.test("messages cache — a write forgets the read in flight", async () => {
	let started = 0;
	const stale = deferred<string>();
	const fresh = deferred<string>();
	const before = shareRead("k:write", () => {
		started += 1;
		return stale.promise;
	});
	invalidateMessagesCache();
	// After the write a caller starts its own read rather than joining the pre-write one.
	const after = shareRead("k:write", () => {
		started += 1;
		return fresh.promise;
	});
	assertEquals(started, 2);
	// The superseded read settling late does not evict the newer read's slot: a third caller joins it.
	stale.resolve("pre-write");
	assertEquals(await before, "pre-write");
	const joined = shareRead("k:write", () => {
		started += 1;
		return Promise.resolve("unexpected");
	});
	assertEquals(started, 2);
	fresh.resolve("post-write");
	assertEquals(await after, "post-write");
	assertEquals(await joined, "post-write");
});
// #endregion
