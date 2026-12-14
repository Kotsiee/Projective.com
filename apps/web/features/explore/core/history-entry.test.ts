import { assertEquals } from "@std/assert";
import { type HistoryWriter, pushInPlaceEntry } from "./history-entry.ts";
import { test } from "@projective/testing";

/** A history stand-in that records every write and tracks the current entry. */
function fakeHistory(initial: unknown, url = "/explore?q=one") {
	const entries: { state: unknown; url: string }[] = [{ state: initial, url }];
	let index = 0;
	const writes: string[] = [];
	const h: HistoryWriter = {
		get state() {
			return entries[index].state;
		},
		replaceState(data, _unused, next) {
			writes.push("replace");
			entries[index] = { state: data, url: next ? String(next) : entries[index].url };
		},
		pushState(data, _unused, next) {
			writes.push("push");
			entries.splice(index + 1);
			entries.push({ state: data, url: next ? String(next) : entries[index].url });
			index = entries.length - 1;
		},
	};
	return { h, entries, writes, current: () => index };
}

test("the page's first entry is re-stamped fClientNav false before a push, keeping its other keys and URL", () => {
	const fresh = { fClientNav: true, index: 0, scrollX: 0, scrollY: 240 };
	const { h, entries, writes } = fakeHistory(fresh);
	pushInPlaceEntry("/explore?q=two", h);
	assertEquals(writes, ["replace", "push"]);
	assertEquals(entries[0], {
		state: { fClientNav: false, index: 0, scrollX: 0, scrollY: 240 },
		url: "/explore?q=one",
	});
});

test("the pushed entry carries fClientNav false and the new address", () => {
	const { h, entries, current } = fakeHistory({ fClientNav: true, index: 0 });
	pushInPlaceEntry("/explore?q=two&category=services", h);
	assertEquals(current(), 1);
	assertEquals(entries[1], {
		state: { fClientNav: false },
		url: "/explore?q=two&category=services",
	});
});

test("an entry with no state, or a primitive one, is stamped from empty", () => {
	for (const initial of [null, undefined, "x", 7]) {
		const { h, entries } = fakeHistory(initial);
		pushInPlaceEntry("/explore?q=two", h);
		assertEquals(entries[0].state, { fClientNav: false });
	}
});

test("a drawer entry's own keys survive when a refinement is pushed on top of it", () => {
	const { h, entries } = fakeHistory(
		{ fClientNav: false, pjItem: "svc-1" },
		"/explore?q=one&item=svc-1",
	);
	pushInPlaceEntry("/explore?q=two", h);
	assertEquals(entries[0], {
		state: { fClientNav: false, pjItem: "svc-1" },
		url: "/explore?q=one&item=svc-1",
	});
});
