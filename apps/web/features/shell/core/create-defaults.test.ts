import { assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import {
	type CreateDefaults,
	listingHomes,
	pageCreateDefaults,
	publishCreateDefaults,
	withCreateDefaults,
} from "./create-defaults.ts";
import type { CreateRequest } from "./create-request.ts";

const team = { handle: "lunar-studio", name: "Lunar Studio" };
const billedTo = { id: "b-1", name: "Atlas Holdings", currency: "EUR" };
const defaults: CreateDefaults = { team, billedTo };

// #region Merge
test("a listing starts in the page's team, and a project billed to the page's business", () => {
	assertEquals(withCreateDefaults({ entity: "listing", kind: "service" }, defaults), {
		entity: "listing",
		kind: "service",
		team: "lunar-studio",
	});
	assertEquals(withCreateDefaults({ entity: "project" }, defaults), {
		entity: "project",
		billedTo,
	});
});

test("what the request names itself wins over the page", () => {
	const named: CreateRequest[] = [
		{ entity: "listing", team: "other-team" },
		{ entity: "project", billedTo: { id: "b-2", name: "Other", currency: "GBP" } },
		// A ticket's project belongs to the pipeline it came from.
		{ entity: "project", linkPreset: { ticket: "tkt-a1b2" } },
	];
	for (const request of named) assertEquals(withCreateDefaults(request, defaults), request);
});

test("a page that presets nothing, and a team or business create, are left alone", () => {
	const requests: CreateRequest[] = [{ entity: "listing" }, { entity: "project" }];
	for (const request of requests) assertEquals(withCreateDefaults(request, {}), request);
	assertEquals(withCreateDefaults({ entity: "team" }, defaults), { entity: "team" });
	assertEquals(withCreateDefaults({ entity: "business" }, defaults), { entity: "business" });
});
// #endregion

// #region Publishing
test("a page's presets leave with it, and never take a newer page's with them", () => {
	const leaveFirst = publishCreateDefaults({ team });
	assertEquals(pageCreateDefaults(), { team });
	const leaveSecond = publishCreateDefaults({ billedTo });
	leaveFirst();
	assertEquals(pageCreateDefaults(), { billedTo });
	leaveSecond();
	assertEquals(pageCreateDefaults(), {});
});
// #endregion

// #region Catalogues
test("a seller can move a team's listing to their own catalogue; anyone else is told whose it is", () => {
	const of = (ownsCatalogue: boolean) =>
		listingHomes({ team: team.handle, defaults, ownsCatalogue }).map((h) => [h.team, h.label]);
	assertEquals(of(true), [
		[team, "Lunar Studio's catalogue"],
		[null, "Your own catalogue"],
	]);
	assertEquals(of(false), [[team, "Lunar Studio's catalogue"]]);
});

test("a team known by its address alone goes by its handle; no team is no choice", () => {
	assertEquals(
		listingHomes({ team: "north-forge", defaults: {}, ownsCatalogue: false }),
		[{ team: { handle: "north-forge", name: "@north-forge" }, label: "@north-forge's catalogue" }],
	);
	assertEquals(listingHomes({ team: undefined, defaults, ownsCatalogue: true }), []);
});
// #endregion
