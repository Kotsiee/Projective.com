import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { canonicalSearchQuery, EXPLORE_CACHE_PREFIX, exploreSearchKey } from "./explore-cache.ts";
import { parseExploreParams } from "./explore-state.ts";
import { test } from "@projective/testing";

/**
 * The `/explore` cache key contract: one entry per search a fresh read would answer differently,
 * and never two for the same one.
 */

test("a search key sits under the explore prefix and names its currency", () => {
	const key = exploreSearchKey(parseExploreParams("?q=logo&category=services"), "eur");
	assert(key.startsWith(EXPLORE_CACHE_PREFIX));
	assertEquals(key, "explore:search:EUR:q=logo&category=services");
});

test("the display currency is part of the key", () => {
	const params = parseExploreParams("?category=services&sort=price_asc");
	assertNotEquals(exploreSearchKey(params, "GBP"), exploreSearchKey(params, "USD"));
	assertEquals(exploreSearchKey(params, " usd "), exploreSearchKey(params, "USD"));
});

test("the same selection reached in a different facet order is one entry", () => {
	const a = parseExploreParams("?category=services&skill=logo&price=10&price=90");
	const b = parseExploreParams("?category=services&price=10&price=90&skill=logo");
	assertEquals(canonicalSearchQuery(a), canonicalSearchQuery(b));
	assertEquals(exploreSearchKey(a, "GBP"), exploreSearchKey(b, "GBP"));
});

test("a facet's value order is kept — a range's bounds are positional", () => {
	const low = parseExploreParams("?category=services&price=10&price=90");
	const high = parseExploreParams("?category=services&price=90&price=10");
	assertNotEquals(canonicalSearchQuery(low), canonicalSearchQuery(high));
});

test("a default order is not part of the key, a chosen one is", () => {
	assertEquals(
		canonicalSearchQuery(parseExploreParams("?q=logo")),
		canonicalSearchQuery(parseExploreParams("?q=logo&sort=best_match")),
	);
	assertNotEquals(
		canonicalSearchQuery(parseExploreParams("?q=logo")),
		canonicalSearchQuery(parseExploreParams("?q=logo&sort=price_asc")),
	);
});

test("keys the page carries for other owners never split an entry", () => {
	assertEquals(
		canonicalSearchQuery(parseExploreParams("?q=logo&item=svc-1&utm_source=x")),
		canonicalSearchQuery(parseExploreParams("?q=logo")),
	);
});

test("an empty search keys to the bare currency slot", () => {
	assertEquals(exploreSearchKey(parseExploreParams(""), "GBP"), "explore:search:GBP:");
});
