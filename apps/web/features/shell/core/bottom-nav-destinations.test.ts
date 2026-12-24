/**
 * The phone's bottom bar (DESIGN_SYSTEM.md Part D.3, Decision #802): five items and no more, four of
 * them places that exist and the fifth the Menu, which answers for everything its sheet lists.
 */
import { assert, assertEquals } from "@std/assert";
import { PERSONAL_MEMBER_CONTEXT, type UserContext } from "@projective/types/auth";
import type { NotificationSummary } from "@projective/types/comms";
import { inboxSummary } from "@web/features/notifications/core/notification-state.ts";
import { test } from "@projective/testing";
import { bottomNavDestinations } from "./bottom-nav-destinations.ts";
import { menuNav } from "./nav-model.ts";
import { staticRouteServes } from "./route-tree.ts";

const juno: UserContext = { ...PERSONAL_MEMBER_CONTEXT, handle: "juno", isFreelancer: true };
const FIVE = ["Home", "Explore", "Workspace", "Messages", "Menu"];

test("bottom nav: the same five items in the same order for every reader", () => {
	const readers: UserContext[] = [
		PERSONAL_MEMBER_CONTEXT,
		juno,
		{ ...juno, contextType: "team", handle: "northwind" },
		{ ...juno, contextType: "business", handle: "atlaslabs" },
		{ ...juno, restricted: true },
	];
	for (const reader of readers) {
		assertEquals(bottomNavDestinations("/home", reader).map((i) => i.label), FIVE);
	}
});

test("bottom nav: four places that exist, then Menu, and no Create", () => {
	const items = bottomNavDestinations("/home", juno);
	assertEquals(items.map((i) => i.href), ["/home", "/explore", "/projects", "/messages", null]);
	for (const { label, href } of items) {
		assert(href === null || staticRouteServes(href), `${label} → ${href}`);
	}
	assertEquals(items.some((i) => i.icon === "create" || i.href?.includes("create=")), false);
});

test("bottom nav: each item lights on its own pages only", () => {
	const lit = (path: string) =>
		bottomNavDestinations(path, juno).filter((i) => i.active).map((i) => i.key);
	assertEquals(lit("/home"), ["home"]);
	assertEquals(lit("/explore"), ["explore"]);
	assertEquals(lit("/@kenji"), ["explore"]);
	assertEquals(lit("/projects/prj-abc/overview"), ["projects"]);
	assertEquals(lit("/messages"), ["messages"]);
	assertEquals(lit("/@juno"), [], "your own profile is the account panel's");
});

test("bottom nav: Menu lights on every place its sheet lists", () => {
	const listed = menuNav("/home", juno).flatMap((group) => group.items);
	assert(listed.length > 0);
	for (const { href } of listed) {
		const lit = bottomNavDestinations(href, juno).filter((i) => i.active).map((i) => i.key);
		assertEquals(lit, ["menu"], href);
	}
});

test("bottom nav: a message lights Messages and nothing else", () => {
	const dots = () =>
		bottomNavDestinations("/home", juno).filter((i) => i.badge !== null).map((i) => i.key);
	assertEquals(dots(), []);
	const summary: NotificationSummary = {
		unread: 1,
		unseen: 0,
		total: 1,
		byCategory: { messages: 1 },
	};
	inboxSummary.value = summary;
	try {
		assertEquals(dots(), ["messages"]);
	} finally {
		inboxSummary.value = null;
	}
});
