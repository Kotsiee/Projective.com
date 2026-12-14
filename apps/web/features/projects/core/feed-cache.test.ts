import { assertEquals, assertNotEquals } from "jsr:@std/assert@^1";
import {
	FEED_CACHE_PREFIX,
	feedCacheKey,
	laneListMode,
	PROJECTS_CACHE_PREFIX,
} from "./feed-cache.ts";
import { DEFAULT_PROJECT_PARAMS, parseProjectParams } from "./projects-state.ts";
import { test } from "@projective/testing";

// #region Keys
test("feedCacheKey: the resting params key to the bare lane prefix", () => {
	assertEquals(feedCacheKey(DEFAULT_PROJECT_PARAMS), FEED_CACHE_PREFIX);
});

test("feedCacheKey: every lane key sits under the projects prefix writes invalidate", () => {
	const key = feedCacheKey({ ...DEFAULT_PROJECT_PARAMS, quick: ["starred"] });
	assertEquals(key.startsWith(PROJECTS_CACHE_PREFIX), true);
	assertEquals(key.startsWith(FEED_CACHE_PREFIX), true);
});

test("feedCacheKey: two spellings of one filter share an entry", () => {
	const spelled = parseProjectParams("statuses=active&q=logo&sort=recent");
	const canonical = parseProjectParams("q=logo&statuses=active");
	assertEquals(feedCacheKey(spelled), feedCacheKey(canonical));
});

test("feedCacheKey: every input the answer reads changes the key", () => {
	const base = { ...DEFAULT_PROJECT_PARAMS, scopeId: "ctx-1" };
	const variants = [
		{ ...base, q: "logo" },
		{ ...base, view: "engagements" as const },
		{ ...base, involvement: "owner" as const },
		{ ...base, sort: "priority" as const, dir: "desc" as const },
		{ ...base, scopeId: "ctx-2" },
		{ ...base, quick: ["unread" as const] },
		{ ...base, requests: ["client_invite" as const] },
		{ ...base, serviceId: "svc-1" },
	];
	const keys = new Set(variants.map(feedCacheKey));
	assertEquals(keys.size, variants.length);
	for (const variant of variants) assertNotEquals(feedCacheKey(variant), feedCacheKey(base));
});
// #endregion

// #region List mode
test("laneListMode: rows on screen stay up while a read is in flight", () => {
	assertEquals(laneListMode({ count: 3, loading: true, loadError: null }), "rows");
	assertEquals(laneListMode({ count: 3, loading: false, loadError: null }), "rows");
});

test("laneListMode: an uncached read with nothing on screen draws placeholders, never the empty state", () => {
	assertEquals(laneListMode({ count: 0, loading: true, loadError: null }), "placeholder");
});

test("laneListMode: a settled empty answer is the empty state", () => {
	assertEquals(laneListMode({ count: 0, loading: false, loadError: null }), "empty");
});

test("laneListMode: a refusal keeps its sentence and retry, also while retrying", () => {
	assertEquals(laneListMode({ count: 0, loading: false, loadError: "Down" }), "failure");
	assertEquals(laneListMode({ count: 0, loading: true, loadError: "Down" }), "failure");
});
// #endregion
