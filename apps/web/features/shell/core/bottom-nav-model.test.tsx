/** The bottom bar as drawn: each item's filled twin, so the current one reads without colour (§D.3). */
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { renderToString } from "preact-render-to-string";
import { PERSONAL_MEMBER_CONTEXT } from "@projective/types/auth";
import { test } from "@projective/testing";
import { bottomNavItems } from "./bottom-nav-model.tsx";

test("bottom nav model: every item has a filled glyph that is not its outline", () => {
	const items = bottomNavItems("/projects", PERSONAL_MEMBER_CONTEXT, {
		expanded: false,
		onPress: () => {},
	});
	assertEquals(items.length, 5);
	for (const { label, icon, activeIcon } of items) {
		assert(activeIcon, label);
		assertNotEquals(renderToString(activeIcon), renderToString(icon), label);
	}
	assertEquals(items.filter((i) => i.active).map((i) => i.label), ["Workspace"]);
});
