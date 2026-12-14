import { assert, assertEquals } from "@std/assert";
import {
	connectionConstrained,
	DOCUMENT_PREFETCH_PATHS,
	documentPrefetchable,
	PREFETCH_INTENT_MS,
	prefetchRoute,
	prefetchTargetOf,
	warmerFor,
} from "./link-prefetch.ts";
import { test } from "@projective/testing";

const here = {
	href: "https://projective.test/projects?view=board",
	origin: "https://projective.test",
	pathname: "/projects",
	search: "?view=board",
};

test("link prefetch — intent waits ~80ms", () => {
	assertEquals(PREFETCH_INTENT_MS, 80);
});

test("link prefetch — only same-origin http(s) links to another page are targets", () => {
	assertEquals(prefetchTargetOf("/wallet", here)?.pathname, "/wallet");
	assertEquals(prefetchTargetOf("/saved?tab=people", here)?.search, "?tab=people");
	assertEquals(prefetchTargetOf("https://evil.test/wallet", here), null, "another origin");
	assertEquals(prefetchTargetOf("mailto:a@b.test", here), null, "not http(s)");
	assertEquals(prefetchTargetOf("javascript:void 0", here), null);
	assertEquals(prefetchTargetOf("/projects?view=board", here), null, "the page already shown");
	assertEquals(prefetchTargetOf("/projects?view=board#top", here), null, "a hash-only change");
	assert(prefetchTargetOf("/projects?view=list", here) !== null, "another query is another page");
	assertEquals(prefetchTargetOf("http://[bad", here), null, "unparseable");
});

test("link prefetch — documents only for the shell's side-effect-free destinations", () => {
	for (const path of ["/home", "/explore", "/projects", "/files", "/wallet", "/saved"]) {
		assert(documentPrefetchable(path), path);
	}
	assert(!documentPrefetchable("/messages"), "a live inbox");
	assert(!documentPrefetchable("/notifications"), "a live inbox");
	assert(!documentPrefetchable("/@maris"), "a profile records a view on GET");
	assert(!documentPrefetchable("/view/svc-123"), "an entity page records a view on GET");
	assert(!documentPrefetchable("/projects/prj-abc"), "exact destinations only");
	assert(!DOCUMENT_PREFETCH_PATHS.has("/messages"));
});

test("link prefetch — client-read pages carry a lazily loaded data warmer", () => {
	assert(warmerFor("/saved") !== null);
	assertEquals(warmerFor("/projects"), null);
	assertEquals(warmerFor("toString"), null, "no prototype keys");
});

test("link prefetch — Save-Data and 2G connections are left alone", () => {
	assertEquals(connectionConstrained(undefined), false);
	assertEquals(connectionConstrained({ effectiveType: "4g" }), false);
	assertEquals(connectionConstrained({ saveData: true, effectiveType: "4g" }), true);
	assertEquals(connectionConstrained({ effectiveType: "2g" }), true);
	assertEquals(connectionConstrained({ effectiveType: "slow-2g" }), true);
	assertEquals(connectionConstrained({ effectiveType: "3g" }), false);
});

test("link prefetch — a no-op on the server", () => {
	assertEquals(typeof document, "undefined");
	prefetchRoute("/saved");
});
