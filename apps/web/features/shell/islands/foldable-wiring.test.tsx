/**
 * What a fold may and may not reach (DESIGN_SYSTEM.md §D.16): both shells follow the device from an island
 * of its own, so nothing that runs or is being typed on the page is taken down with a change of posture.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { readFileSync } from "node:fs";
import { renderToString } from "preact-render-to-string";
import { test } from "@projective/testing";
import { MiddleNavSplitter } from "@projective/ui/navigation";
import { SIDE_BY_SIDE_QUERY } from "@ui/core/viewport-segments.ts";
import FoldableBridge from "./FoldableBridge.island.tsx";

const source = (path: string): string =>
	readFileSync(new URL(path, import.meta.url), "utf8").replaceAll("\r\n", "\n");

test("fold: both shells mount the bridge once, and it draws nothing", () => {
	for (const shell of ["UserShell", "GuestShell"]) {
		assertEquals(source(`../components/${shell}.tsx`).match(/<FoldableBridge \/>/g)?.length, 1);
	}
	assertEquals(renderToString(<FoldableBridge />), "");
});

test("fold: the island that polls the inbox and holds the drawers does not hear of it", () => {
	for (const file of ["./ShellHost.island.tsx", "../../notifications/core/notification-state.ts"]) {
		assertFalse(/fold/i.test(source(file)), file);
	}
});

test("fold: the detector and the anchor never navigate or reload", () => {
	for (const file of ["../core/foldable-state.ts", "../core/fold-scroll-anchor.ts"]) {
		assertFalse(/location|history\.|navigate\(|innerHTML|render\(/.test(source(file)), file);
	}
});

test("fold: a lane beside a fold is open whatever width is kept, and its markup is the same", () => {
	const had = globalThis.matchMedia;
	const lane = (folded: boolean) => {
		globalThis.matchMedia = ((query: string) => ({
			matches: folded && query === SIDE_BY_SIDE_QUERY,
		})) as typeof matchMedia;
		return renderToString(<MiddleNavSplitter initial={56}>rows</MiddleNavSplitter>);
	};
	try {
		const flat = lane(false);
		const folded = lane(true);
		assert(flat.includes('data-lane-state="rail"'));
		assert(folded.includes('data-lane-state="open"'));
		assertEquals(folded.match(/<\w+/g), flat.match(/<\w+/g));
	} finally {
		globalThis.matchMedia = had;
	}
});
