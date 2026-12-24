import { assertAlmostEquals, assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import { bindFoldScrollAnchor, noteScrollAnchor, scrollToMark } from "./fold-scroll-anchor.ts";

/** Run `fn` against a page of this height, scrolled to `y` on an 800px screen. */
function onPage<T>(height: number, y: number, fn: () => T): T {
	const fakes = {
		document: { documentElement: { scrollHeight: height } },
		scrollY: y,
		innerHeight: 800,
	};
	const had = Object.keys(fakes).map((key) =>
		[key, Object.getOwnPropertyDescriptor(globalThis, key)] as const
	);
	for (const [key, value] of Object.entries(fakes)) {
		Object.defineProperty(globalThis, key, { configurable: true, value });
	}
	try {
		return fn();
	} finally {
		for (const [key, was] of had) {
			if (was) Object.defineProperty(globalThis, key, was);
			else delete (globalThis as Record<string, unknown>)[key];
		}
	}
}
const main = (chat: boolean) => ({ querySelector: () => (chat ? {} : null) }) as unknown as Element;

test("fold anchor: a page wholly on screen is at the end it is read from", () => {
	assertEquals(onPage(800, 0, () => noteScrollAnchor(main(false))), { kind: "start" });
	assertEquals(onPage(800, 0, () => noteScrollAnchor(main(true))), { kind: "end" });
});

test("fold anchor: scrolled to either end, a page is at that end whatever it holds", () => {
	for (const chat of [true, false]) {
		assertEquals(onPage(2000, 0, () => noteScrollAnchor(main(chat))), { kind: "start" });
		assertEquals(onPage(2000, 1200, () => noteScrollAnchor(main(chat))), { kind: "end" });
	}
});

test("fold anchor: a paragraph grown taller is scrolled to the same line of it", () => {
	// Read a quarter of the way down at line 100; folding doubled its height and pushed it down the page.
	assertEquals(scrollToMark({ top: 340, height: 400 }, 0.25, 100), 340);
	assertEquals(scrollToMark({ top: 0, height: 400 }, 0.25, 100), 0);
});

test("fold anchor: folding and unfolding returns to where it started", () => {
	const line = 88;
	const flat = { top: -120, height: 640 };
	const at = (line - flat.top) / flat.height;
	const folded = { top: 512, height: 1310 };
	const there = scrollToMark(folded, at, line);
	// The scroll `there` made, undone by the way back.
	const back = scrollToMark({ top: flat.top + 45, height: flat.height }, at, line);
	assertAlmostEquals(folded.top - there + at * folded.height, line, 1e-9);
	assertAlmostEquals(back, 45, 1e-9);
});

test("fold anchor: a page with no main landmark binds nothing", () => {
	const had = Object.getOwnPropertyDescriptor(globalThis, "document");
	Object.defineProperty(globalThis, "document", {
		configurable: true,
		value: { getElementById: () => null },
	});
	try {
		bindFoldScrollAnchor()();
	} finally {
		if (had) Object.defineProperty(globalThis, "document", had);
		else delete (globalThis as { document?: unknown }).document;
	}
});
