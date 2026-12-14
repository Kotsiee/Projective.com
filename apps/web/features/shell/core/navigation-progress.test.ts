/// <reference lib="dom" />

import { assertEquals } from "@std/assert";
import { SessionKeys } from "@web/utils/storage-keys.ts";
import {
	decodeHandoff,
	encodeHandoff,
	NAV_PROGRESS_ATTRIBUTE,
	NAV_PROGRESS_FROM_PROPERTY,
	NAV_PROGRESS_HANDOFF_VALUE,
	NAV_PROGRESS_PREPAINT_SCRIPT,
	type NavigateFacts,
	tracksNavigation,
} from "./navigation-progress.ts";
import { test } from "@projective/testing";

const HERE = "https://projective.test/explore?q=brand";

function facts(over: Partial<NavigateFacts>): NavigateFacts {
	return {
		url: "https://projective.test/projects",
		sameDocument: false,
		hashChange: false,
		download: false,
		navigationType: "push",
		...over,
	};
}

// #region tracksNavigation
test("a same-origin page load gets the line, whatever started it", () => {
	assertEquals(tracksNavigation(facts({}), HERE), true);
	assertEquals(tracksNavigation(facts({ navigationType: "replace" }), HERE), true);
	assertEquals(tracksNavigation(facts({ navigationType: "traverse" }), HERE), true);
	// Same path, different query: a filtered Explore reached by a link or a GET form.
	assertEquals(
		tracksNavigation(facts({ url: "https://projective.test/explore?q=logo" }), HERE),
		true,
	);
	// A relative destination resolves against the current address.
	assertEquals(tracksNavigation(facts({ url: "/@theo" }), HERE), true);
});

test("a reload is a real round trip and keeps the line; a push onto the same address does not", () => {
	assertEquals(tracksNavigation(facts({ url: HERE, navigationType: "reload" }), HERE), true);
	assertEquals(tracksNavigation(facts({ url: HERE, navigationType: "push" }), HERE), false);
	assertEquals(tracksNavigation(facts({ url: HERE, navigationType: "replace" }), HERE), false);
});

test("same-document changes, fragment jumps and downloads never get the line", () => {
	assertEquals(tracksNavigation(facts({ sameDocument: true }), HERE), false);
	assertEquals(
		tracksNavigation(facts({ url: `${HERE}#reviews`, hashChange: true, sameDocument: true }), HERE),
		false,
	);
	assertEquals(tracksNavigation(facts({ download: true }), HERE), false);
});

test("other origins, other schemes and /api/ doors never get the line", () => {
	assertEquals(tracksNavigation(facts({ url: "https://checkout.stripe.com/c/pay" }), HERE), false);
	assertEquals(tracksNavigation(facts({ url: "mailto:hello@projective.test" }), HERE), false);
	assertEquals(tracksNavigation(facts({ url: "/api/files/fil-1/download" }), HERE), false);
	assertEquals(tracksNavigation(facts({ url: "http://[" }), HERE), false);
});
// #endregion

// #region Hand-off codec
test("a fresh hand-off round-trips to the fraction the outgoing line stood at", () => {
	assertEquals(decodeHandoff(encodeHandoff(0.72, 1_000), 1_400), 0.72);
});

test("a stale, future-dated, malformed or out-of-range hand-off finishes nothing", () => {
	assertEquals(decodeHandoff(null, 0), null);
	assertEquals(decodeHandoff("", 0), null);
	assertEquals(decodeHandoff("{not json", 0), null);
	assertEquals(decodeHandoff(encodeHandoff(0.5, 0), 12_000), null);
	assertEquals(decodeHandoff(encodeHandoff(0.5, 5_000), 1_000), null);
	assertEquals(decodeHandoff(encodeHandoff(0, 0), 10), null);
	assertEquals(decodeHandoff(encodeHandoff(1, 0), 10), null);
	assertEquals(decodeHandoff(JSON.stringify({ t: 0, p: "x" }), 10), null);
});
// #endregion

// #region Pre-paint script contract
interface FakeRoot {
	attrs: Map<string, string>;
	props: Map<string, string>;
}

/** Run the inlined script against a fake `sessionStorage` + `<html>`, at a fixed clock. */
function runPrepaint(stored: string | null, now: number): { root: FakeRoot; left: string | null } {
	const store = new Map<string, string>();
	if (stored !== null) store.set(SessionKeys.NAV_PROGRESS_HANDOFF, stored);
	const root: FakeRoot = { attrs: new Map(), props: new Map() };
	const sessionStorage = {
		getItem: (k: string) => store.get(k) ?? null,
		removeItem: (k: string) => void store.delete(k),
	};
	const document = {
		documentElement: {
			setAttribute: (k: string, v: string) => void root.attrs.set(k, v),
			style: { setProperty: (k: string, v: string) => void root.props.set(k, v) },
		},
	};
	const FakeDate = { now: () => now };
	new Function("sessionStorage", "document", "Date", NAV_PROGRESS_PREPAINT_SCRIPT)(
		sessionStorage,
		document,
		FakeDate,
	);
	return { root, left: store.get(SessionKeys.NAV_PROGRESS_HANDOFF) ?? null };
}

test("the pre-paint script marks the root from a fresh hand-off and consumes it once", () => {
	const { root, left } = runPrepaint(encodeHandoff(0.72, 1_000), 1_300);
	assertEquals(root.attrs.get(NAV_PROGRESS_ATTRIBUTE), NAV_PROGRESS_HANDOFF_VALUE);
	assertEquals(root.props.get(NAV_PROGRESS_FROM_PROPERTY), "0.72");
	assertEquals(left, null);
});

test("the pre-paint script agrees with decodeHandoff on every rejected case", () => {
	for (
		const [stored, now] of [
			[encodeHandoff(0.5, 0), 12_000],
			[encodeHandoff(0.5, 5_000), 1_000],
			[encodeHandoff(1, 0), 10],
			["{not json", 0],
		] as const
	) {
		const { root, left } = runPrepaint(stored, now);
		assertEquals(decodeHandoff(stored, now), null);
		assertEquals(root.attrs.size, 0, `marked for ${stored}`);
		// A stale one is still consumed, so it cannot fire on a later page.
		if (stored !== "{not json") assertEquals(left, null);
	}
	assertEquals(runPrepaint(null, 0).root.attrs.size, 0);
});
// #endregion
