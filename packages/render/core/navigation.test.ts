/**
 * The client navigation runtime's pure parts (RT10 step 1, Decision #761): the click rule, which
 * must take exactly the clicks Fresh 2.3's runtime takes (`apps/web/utils/client-nav.test.ts` holds
 * it equal to the app's restatement of that rule), and the lookup of a partial answer's state.
 * What needs a document (the swap, the head merge, history) is walked in a browser, per surface.
 */

import { assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import { type NavClickFacts, navigationTarget, partialStateOf } from "./navigation.ts";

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
