import { assert, assertFalse } from "@std/assert";
import { test } from "@projective/testing";
import { scrollCarries } from "./useDismissOnLeave.ts";

/** A node that holds `held` and itself, as `Node.contains` answers. */
function node(...held: unknown[]): Node {
	const self: { contains: (other: unknown) => boolean } = {
		contains: (other) => other === self || held.includes(other),
	};
	return self as unknown as Node;
}

test("scrollCarries — a scroller that holds the opener moves the menu", () => {
	const row = node();
	assert(scrollCarries(node(row), row));
	assert(scrollCarries(row, row), "the empty space of the scroller itself was pressed");
});

test("scrollCarries — a carousel elsewhere, or the menu's own list, does not", () => {
	const row = node();
	assertFalse(scrollCarries(node(), row));
	assertFalse(scrollCarries(node(row), null));
	assertFalse(scrollCarries(null, row));
	assertFalse(scrollCarries(new EventTarget(), row));
});
