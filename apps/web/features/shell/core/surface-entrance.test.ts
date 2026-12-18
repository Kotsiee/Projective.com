import { assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import { entranceSurfaceOf, NO_ENTRANCE, routeEntranceFor } from "./surface-entrance.ts";

const ORIGIN = "https://app.projective.test";
const at = (path: string) => new URL(path, ORIGIN);

test("entranceSurfaceOf — the six workspace surfaces by their root segment, at any depth", () => {
	assertEquals(entranceSurfaceOf("/catalogue"), "catalogue");
	assertEquals(entranceSurfaceOf("/catalogue/lst-abc"), "catalogue");
	assertEquals(entranceSurfaceOf("/messages/conv-1"), "messages");
	assertEquals(entranceSurfaceOf("/projects/prj-1/chn-2/files"), "projects");
	assertEquals(entranceSurfaceOf("/files/library/a"), "files");
	assertEquals(entranceSurfaceOf("/teams"), "teams");
	// A team's catalogue is Teams: the root segment decides.
	assertEquals(entranceSurfaceOf("/teams/northloop/catalogue"), "teams");
	assertEquals(entranceSurfaceOf("/businesses/helia/billing"), "businesses");
});

test("entranceSurfaceOf — every other route plays nothing", () => {
	for (
		const path of ["/", "/home", "/wallet", "/calendar", "/settings/profile", "/basket", "/filesx"]
	) {
		assertEquals(entranceSurfaceOf(path), null, path);
	}
});

test("routeEntranceFor — arriving from another surface slides the canvas and the lane", () => {
	assertEquals(routeEntranceFor(at("/teams"), `${ORIGIN}/messages`), { canvas: true, lane: true });
	assertEquals(routeEntranceFor(at("/files"), `${ORIGIN}/home`), { canvas: true, lane: true });
});

test("routeEntranceFor — moving within a surface slides the canvas only", () => {
	assertEquals(routeEntranceFor(at("/messages/conv-2"), `${ORIGIN}/messages/conv-1`), {
		canvas: true,
		lane: false,
	});
	assertEquals(routeEntranceFor(at("/teams/northloop/catalogue"), `${ORIGIN}/teams`), {
		canvas: true,
		lane: false,
	});
});

test("routeEntranceFor — no, a foreign or a malformed referrer counts as arriving", () => {
	assertEquals(routeEntranceFor(at("/projects"), null), { canvas: true, lane: true });
	assertEquals(routeEntranceFor(at("/projects"), "https://elsewhere.test/projects"), {
		canvas: true,
		lane: true,
	});
	assertEquals(routeEntranceFor(at("/projects"), "not a url"), { canvas: true, lane: true });
});

test("routeEntranceFor — a route outside the six plays nothing, wherever it came from", () => {
	assertEquals(routeEntranceFor(at("/wallet"), `${ORIGIN}/teams`), NO_ENTRANCE);
	assertEquals(routeEntranceFor(at("/home"), null), NO_ENTRANCE);
});
