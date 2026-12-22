/**
 * The client navigation runtime's pure parts (Decision #761): the click rule
 * (`apps/web/utils/client-nav.test.ts` holds it equal to the app's restatement of it), and the
 * lookup of a partial answer's state. What needs a document (the swap, the head merge, history) is
 * walked in a browser, per surface.
 */

import { assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import {
	type NavClickFacts,
	navigationTarget,
	partialStateOf,
	refreshPartials,
} from "./navigation.ts";

const HERE = "https://projective.test/wallet";

function facts(over: Partial<NavClickFacts> = {}): NavClickFacts {
	return {
		href: "https://projective.test/wallet/activity",
		rawHref: "/wallet/activity",
		target: "",
		button: 0,
		modified: false,
		defaultPrevented: false,
		clientNav: "true",
		...over,
	};
}

test("navigation: a plain primary click inside f-client-nav is taken", () => {
	assertEquals(navigationTarget(facts(), HERE)?.pathname, "/wallet/activity");
	assertEquals(navigationTarget(facts({ clientNav: "" }), HERE)?.pathname, "/wallet/activity");
	assertEquals(navigationTarget(facts({ target: "_self" }), HERE)?.pathname, "/wallet/activity");
});

test("navigation: the address already shown is taken too, and its hash kept", () => {
	assertEquals(navigationTarget(facts({ href: HERE, rawHref: "/wallet" }), HERE)?.href, HERE);
	const anchored = facts({ href: `${HERE}/activity#x`, rawHref: "/wallet/activity#x" });
	assertEquals(navigationTarget(anchored, HERE)?.hash, "#x");
});

test("navigation: everything the runtime leaves to the browser", () => {
	const cases: [string, Partial<NavClickFacts>][] = [
		["no f-client-nav", { clientNav: null }],
		["opted out", { clientNav: "false" }],
		["already prevented", { defaultPrevented: true }],
		["another button", { button: 1 }],
		["a modifier", { modified: true }],
		["another browsing context", { target: "_blank" }],
		["a fragment jump", { href: `${HERE}#top`, rawHref: "#top" }],
		["no href", { href: "", rawHref: null }],
		["another origin", { href: "https://elsewhere.test/x", rawHref: "https://elsewhere.test/x" }],
	];
	for (const [label, over] of cases) {
		assertEquals(navigationTarget(facts(over), HERE), null, label);
	}
});

test("navigation: a partial answer's state is read from the script its id names", () => {
	const state = { build: "b", islands: [], props: "[]" };
	const doc = {
		getElementById: (id: string) =>
			id === "pj-partial-abc" ? { textContent: JSON.stringify(state) } : null,
	} as unknown as Document;
	assertEquals(partialStateOf(doc, "abc"), state);
	assertEquals(partialStateOf(doc, "other"), null);
	assertEquals(partialStateOf(doc, null), null);
});

test("refreshPartials: a page that shows none of the partials is never read again", async () => {
	const real = globalThis.fetch;
	let reads = 0;
	globalThis.fetch = () => {
		reads++;
		return Promise.reject(new Error("no read expected"));
	};
	try {
		assertEquals(await refreshPartials(["home-body", "projects-index"]), false);
		assertEquals(await refreshPartials([]), false);
		assertEquals(reads, 0);
	} finally {
		globalThis.fetch = real;
	}
});
