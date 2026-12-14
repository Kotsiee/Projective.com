import { assertEquals } from "@std/assert";
import { isChatRoute, normalisePath, shouldDismissPopout } from "./popout-route.ts";
import { test } from "@projective/testing";

// #region Chat routes
test("isChatRoute: a conversation page is a chat route; the inbox and its tabs are not", () => {
	assertEquals(isChatRoute("/messages/dm-juno"), true);
	assertEquals(isChatRoute("/messages/dm-juno/"), true);
	assertEquals(isChatRoute("/messages"), false);
	assertEquals(isChatRoute("/messages/dm-juno/files"), false);
	assertEquals(isChatRoute("/messages/dm-juno/members"), false);
});

test("isChatRoute: a channel's Chat view is a chat route; its other tabs are not", () => {
	assertEquals(isChatRoute("/projects/prj-atlas/stg-design"), true);
	assertEquals(isChatRoute("/projects/prj-atlas/stg-design/chat"), true);
	assertEquals(isChatRoute("/projects/prj-atlas/discussion"), true);
	assertEquals(isChatRoute("/projects/prj-atlas/stg-design/files"), false);
	assertEquals(isChatRoute("/projects/prj-atlas/stg-design/submissions/a/b"), false);
});

test("isChatRoute: a team or business channel's Chat is a chat route; its Files view is not (#308)", () => {
	assertEquals(isChatRoute("/teams/north-loop/channels/general"), true);
	assertEquals(isChatRoute("/businesses/acme/channels/delivery-sync"), true);
	assertEquals(isChatRoute("/teams/north-loop/channels/general/files"), false);
	assertEquals(isChatRoute("/teams/north-loop/channels"), false);
	assertEquals(isChatRoute("/teams/north-loop/members"), false);
});

test("isChatRoute: project-level views and unrelated pages are not chat routes", () => {
	for (
		const view of ["board", "calendar", "edit", "files", "members", "preview", "timeline"]
	) {
		assertEquals(isChatRoute(`/projects/prj-atlas/${view}`), false, view);
	}
	assertEquals(isChatRoute("/projects/prj-atlas/submissions/x"), false);
	assertEquals(isChatRoute("/projects/prj-atlas"), false);
	assertEquals(isChatRoute("/projects/create"), false);
	assertEquals(isChatRoute("/explore"), false);
	assertEquals(isChatRoute("/@juno"), false);
});
// #endregion

// #region Dismissal
test("shouldDismissPopout: arriving at a chat route from another page dismisses", () => {
	assertEquals(shouldDismissPopout("/explore", "/messages/dm-juno"), true);
	assertEquals(shouldDismissPopout("/messages/dm-juno/files", "/messages/dm-juno"), true);
	assertEquals(shouldDismissPopout("/messages/dm-juno", "/projects/prj-atlas/stg-design"), true);
	assertEquals(shouldDismissPopout(undefined, "/messages/dm-juno"), true);
});

test("shouldDismissPopout: the spawning page and a reload of it keep the window", () => {
	assertEquals(shouldDismissPopout("/messages/dm-juno", "/messages/dm-juno"), false);
	assertEquals(shouldDismissPopout("/messages/dm-juno/", "/messages/dm-juno"), false);
});

test("shouldDismissPopout: a non-chat destination never dismisses", () => {
	assertEquals(shouldDismissPopout("/messages/dm-juno", "/explore"), false);
	assertEquals(shouldDismissPopout(undefined, "/projects/prj-atlas/board"), false);
});

test("normalisePath: drops a trailing slash and empty segments", () => {
	assertEquals(normalisePath("/messages/dm-juno/"), "/messages/dm-juno");
	assertEquals(normalisePath("/"), "/");
});
// #endregion
