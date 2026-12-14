import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { CONSOLE_DEFAULTS, type ConsoleUrlState } from "../types/catalogue-types.ts";
import { CATALOGUE_CACHE_PREFIX, CATALOGUE_CACHE_TTL_MS, consoleListKey } from "./console-cache.ts";
import { mergeConsoleUrl } from "./console-store.ts";
import { test } from "@projective/testing";

const BASE: ConsoleUrlState = { ...CONSOLE_DEFAULTS };

test("catalogue cache: every key is filed under the catalogue prefix", () => {
	assert(consoleListKey(BASE).startsWith(CATALOGUE_CACHE_PREFIX));
	assert(consoleListKey({ ...BASE, team: "north-loop" }).startsWith(CATALOGUE_CACHE_PREFIX));
});

test("catalogue cache: an entry has a positive freshness window", () => {
	assert(CATALOGUE_CACHE_TTL_MS > 0);
});

test("catalogue cache: the team the console speaks for is an input", () => {
	const own = consoleListKey(BASE);
	assertNotEquals(own, consoleListKey({ ...BASE, team: "north-loop" }));
	assertNotEquals(
		consoleListKey({ ...BASE, team: "north-loop" }),
		consoleListKey({ ...BASE, team: "south-loop" }),
	);
});

test("catalogue cache: every input of the listings read is part of the key", () => {
	const base = consoleListKey(BASE);
	assertNotEquals(base, consoleListKey(mergeConsoleUrl(BASE, { type: "product" })));
	assertNotEquals(base, consoleListKey(mergeConsoleUrl(BASE, { status: ["draft"] })));
	assertNotEquals(base, consoleListKey(mergeConsoleUrl(BASE, { search: "logo" })));
	assertNotEquals(base, consoleListKey(mergeConsoleUrl(BASE, { sort: "title" })));
	assertNotEquals(base, consoleListKey(mergeConsoleUrl(BASE, { highlights: ["promoted"] })));
	assertNotEquals(
		consoleListKey(mergeConsoleUrl(BASE, { sort: "title", dir: "asc" })),
		consoleListKey(mergeConsoleUrl(BASE, { sort: "title", dir: "desc" })),
	);
});

test("catalogue cache: what does not change the read shares its entry", () => {
	const base = consoleListKey(BASE);
	assertEquals(consoleListKey(mergeConsoleUrl(BASE, { view: "analytics" })), base);
	assertEquals(consoleListKey(mergeConsoleUrl(BASE, { createOpen: true })), base);
});
