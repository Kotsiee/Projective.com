import { assertEquals } from "@std/assert";
import { type ClientNavClickFacts, clientNavDestination, isPartialFetch } from "./client-nav.ts";
import { test } from "@projective/testing";
import { navigationTarget } from "@projective/render/navigation";

/**
 * client-nav_test — the app's restatement of the client navigation runtime's click rule (Decisions
 * #699, #761).
 *
 * The Settings swap host reads clicks in the capture phase to decide, before the runtime does,
 * which ones the runtime is about to take. A row wrong here is silent in both directions: a swap
 * that starts with no skeleton or progress line, or a click the runtime takes that the host never
 * guarded (one that leaves the console and lands on a page with no partials).
 */

const HERE = "https://projective.test/settings/account";

function facts(over: Partial<ClientNavClickFacts> = {}): ClientNavClickFacts {
	return {
		href: "https://projective.test/settings/profile",
		rawHref: "/settings/profile",
		target: "",
		button: 0,
		modified: false,
		defaultPrevented: false,
		clientNav: "true",
		...over,
	};
}

test("clientNavDestination — a plain left click inside f-client-nav is the runtime's", () => {
	assertEquals(clientNavDestination(facts(), HERE)?.pathname, "/settings/profile");
	// The bare attribute (`f-client-nav`) reads as an empty string, which is not "false".
	assertEquals(clientNavDestination(facts({ clientNav: "" }), HERE)?.pathname, "/settings/profile");
});

test("clientNavDestination — the same address is still a swap (the runtime refetches it)", () => {
	const same = facts({ href: HERE, rawHref: "/settings/account" });
	assertEquals(clientNavDestination(same, HERE)?.href, HERE);
});

test("clientNavDestination — keeps the hash, so the arriving console can read its anchor", () => {
	const anchored = facts({
		href: "https://projective.test/settings/profile#headline",
		rawHref: "/settings/profile#headline",
	});
	assertEquals(clientNavDestination(anchored, HERE)?.hash, "#headline");
});

test("clientNavDestination — everything the runtime leaves to the browser", () => {
	const cases: [string, Partial<ClientNavClickFacts>][] = [
		["no f-client-nav ancestor", { clientNav: null }],
		["opted out", { clientNav: "false" }],
		["already prevented", { defaultPrevented: true }],
		["middle click", { button: 1 }],
		["modifier held (new tab, download, select)", { modified: true }],
		["another browsing context", { target: "_blank" }],
		["a fragment jump", { href: `${HERE}#emails`, rawHref: "#emails" }],
		["no href", { href: "", rawHref: null }],
		["another origin", {
			href: "https://elsewhere.test/settings",
			rawHref: "https://elsewhere.test/settings",
		}],
	];
	for (const [name, over] of cases) {
		assertEquals(clientNavDestination(facts(over), HERE), null, name);
	}
});

test("clientNavDestination — an explicit _self target is still the same context", () => {
	assertEquals(
		clientNavDestination(facts({ target: "_self" }), HERE)?.pathname,
		"/settings/profile",
	);
});

test("isPartialFetch — only the runtime's own partial request, never the page or a look-alike", () => {
	assertEquals(isPartialFetch("https://projective.test/settings/profile?fresh-partial=true"), true);
	assertEquals(isPartialFetch("https://projective.test/settings?tab=x&fresh-partial=true"), true);
	assertEquals(isPartialFetch("https://projective.test/settings/profile"), false);
	assertEquals(isPartialFetch("https://projective.test/settings?fresh-partial=false"), false);
	assertEquals(isPartialFetch("https://projective.test/api/x?not-fresh-partial=true"), false);
	assertEquals(isPartialFetch("not a url"), false);
});

test("clientNavDestination — agrees with the runtime's rule on every case (#761)", () => {
	const cases: Partial<ClientNavClickFacts>[] = [
		{},
		{ clientNav: "" },
		{ target: "_self" },
		{ href: HERE, rawHref: "/settings/account" },
		{ href: `${HERE}#emails`, rawHref: "/settings/account#emails" },
		{ clientNav: null },
		{ clientNav: "false" },
		{ defaultPrevented: true },
		{ button: 1 },
		{ button: 2 },
		{ modified: true },
		{ target: "_blank" },
		{ target: "frame" },
		{ href: `${HERE}#emails`, rawHref: "#emails" },
		{ href: "", rawHref: null },
		{ href: "https://elsewhere.test/settings", rawHref: "https://elsewhere.test/settings" },
	];
	for (const over of cases) {
		const ours = navigationTarget(facts(over), HERE)?.href ?? null;
		assertEquals(clientNavDestination(facts(over), HERE)?.href ?? null, ours, JSON.stringify(over));
	}
});
