import { assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import { filterSurfaceFor, type FilterSurfaceInput } from "./filter-surface.ts";

const desktop: FilterSurfaceInput = {
	scoped: true,
	authed: false,
	phone: false,
	tablet: false,
	paned: false,
};
const surface = (over: Partial<FilterSurfaceInput>) => filterSurfaceFor({ ...desktop, ...over });

test("filter surface: the column is a desktop's, and what the server draws", () => {
	assertEquals(surface({}), "column");
	assertEquals(surface({ authed: true }), "column");
});

test("filter surface: a tablet opens its filters over the page, in either shell", () => {
	assertEquals(surface({ tablet: true }), "drawer");
	assertEquals(surface({ tablet: true, authed: true }), "lane");
});

test("filter surface: a phone has the sheet, in either shell", () => {
	assertEquals(surface({ phone: true }), "sheet");
	assertEquals(surface({ phone: true, authed: true }), "sheet");
});

test("filter surface: a lane standing open in its own pane leaves nothing to open", () => {
	assertEquals(surface({ tablet: true, authed: true, paned: true }), "pane");
	// A guest has no lane, so a fold changes nothing for them.
	assertEquals(surface({ tablet: true, paned: true }), "drawer");
});

test("filter surface: no scope, no filters at any width", () => {
	for (const width of [{}, { phone: true }, { tablet: true }]) {
		for (const authed of [false, true]) {
			assertEquals(surface({ ...width, authed, scoped: false }), "none");
		}
	}
});
