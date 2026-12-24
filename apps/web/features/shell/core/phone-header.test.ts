/** The phone header's two modes (DESIGN_SYSTEM.md §D.3): what a top-level page is called, and what a drill-down keeps. */
import { assert, assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import { NAV_DESTINATIONS } from "./nav-model.ts";
import { drillPhoneHeader, sectionTitle, topPhoneHeader } from "./phone-header.ts";

test("phone header: a top-level page is named as the control that leads there names it", () => {
	assertEquals(sectionTitle("/explore"), "Explore");
	assertEquals(sectionTitle("/projects"), "Workspace");
	assertEquals(sectionTitle("/messages"), "Messages");
	assertEquals(sectionTitle("/settings/appearance"), "Settings");
	assertEquals(sectionTitle("/notifications"), "Notifications");
});

test("phone header: Home, and a page with no section, wear the brand mark", () => {
	assertEquals(sectionTitle("/home"), null);
	assertEquals(sectionTitle("/somewhere-else"), null);
});

test("phone header: the order history is Orders, not a checkout step", () => {
	assertEquals(sectionTitle("/checkout/orders"), "Orders");
	assertEquals(sectionTitle("/checkout/orders/ord-1"), "Orders");
});

test("phone header: every destination but Home has a title of its own", () => {
	for (const { key, href } of NAV_DESTINATIONS) {
		if (key !== "home") assert(sectionTitle(href), href);
	}
});

test("phone header: a top-level page has the bottom bar and no way back", () => {
	assertEquals(topPhoneHeader("/projects"), {
		mode: "top",
		title: "Workspace",
		context: null,
		back: null,
		bottomBar: true,
	});
});

test("phone header: a drill-down keeps the bottom bar unless the page takes the foot of the screen", () => {
	const back = { href: "/projects", label: "Back to projects" };
	assertEquals(drillPhoneHeader({ title: "Files", back }), {
		mode: "drill",
		title: "Files",
		context: null,
		back,
		bottomBar: true,
	});
	assertEquals(drillPhoneHeader({ title: "Discussion", back, bottomBar: false }).bottomBar, false);
});
