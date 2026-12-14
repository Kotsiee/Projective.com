import { assertEquals } from "@std/assert";
import { catalogueApiPath, pageCatalogueTeam } from "./api-scope.ts";
import { test } from "@projective/testing";

/*
 * api-scope (Decision #312; #500 (e)): a team catalogue page speaks for the team on its catalogue calls
 * and on the Availability section's preset calls, so a team listing's presets are the team schedule's.
 */

function onPage(pathname: string | undefined, run: () => void): void {
	const g = globalThis as { location?: unknown };
	const had = "location" in g;
	const prior = g.location;
	Object.defineProperty(globalThis, "location", {
		value: pathname === undefined ? undefined : { pathname },
		configurable: true,
		writable: true,
	});
	try {
		run();
	} finally {
		if (had) {
			Object.defineProperty(globalThis, "location", {
				value: prior,
				configurable: true,
				writable: true,
			});
		} else delete g.location;
	}
}

test("a team catalogue page scopes its catalogue and preset calls to the team", () => {
	onPage("/teams/northloop/catalogue/svc-abc123", () => {
		assertEquals(pageCatalogueTeam(), "northloop");
		assertEquals(catalogueApiPath("/api/catalogue/update"), "/api/catalogue/update?team=northloop");
		assertEquals(
			catalogueApiPath("/api/scheduling/presets"),
			"/api/scheduling/presets?team=northloop",
		);
		assertEquals(
			catalogueApiPath("/api/scheduling/presets/archive"),
			"/api/scheduling/presets/archive?team=northloop",
		);
		assertEquals(catalogueApiPath("/api/scheduling/schedule"), "/api/scheduling/schedule");
	});
});

test("a person's catalogue page scopes nothing", () => {
	onPage("/catalogue/svc-abc123", () => {
		assertEquals(catalogueApiPath("/api/scheduling/presets"), "/api/scheduling/presets");
		assertEquals(catalogueApiPath("/api/catalogue/update"), "/api/catalogue/update");
	});
	onPage(undefined, () => {
		assertEquals(catalogueApiPath("/api/scheduling/presets"), "/api/scheduling/presets");
	});
});
