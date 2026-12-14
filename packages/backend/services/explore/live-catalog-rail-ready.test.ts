import { assertEquals } from "@std/assert";
import type { ExploreItem } from "@projective/types/explore";
import { type CatalogEntity, onCuratedPeopleRail } from "./live-catalog.ts";
import { test } from "@projective/testing";

/**
 * The Home's curated people rails show only sellers past Discovery Readiness's gate and threshold
 * (Decision #670 ruling C): a freelancer or team must be in `railReady`; every other type passes, and
 * the gate decides presence only, never order.
 */

const item = (id: string, type: ExploreItem["type"]) => ({ id, type }) as ExploreItem;

const catalog = {
	railReady: new Set(["u-ready", "t-ready"]),
	entityById: new Map<string, CatalogEntity>([
		["ready", { kind: "freelancer", id: "u-ready" }],
		["unready", { kind: "freelancer", id: "u-unready" }],
		["studio", { kind: "team", id: "t-ready" }],
		["draftteam", { kind: "team", id: "t-unready" }],
	]),
};

test("onCuratedPeopleRail — a rail-ready freelancer or team stands on the rail", () => {
	assertEquals(onCuratedPeopleRail(catalog, item("ready", "freelancers")), true);
	assertEquals(onCuratedPeopleRail(catalog, item("studio", "teams")), true);
});

test("onCuratedPeopleRail — a seller short of the gate or the threshold does not", () => {
	assertEquals(onCuratedPeopleRail(catalog, item("unready", "freelancers")), false);
	assertEquals(onCuratedPeopleRail(catalog, item("draftteam", "teams")), false);
	assertEquals(onCuratedPeopleRail(catalog, item("unknown", "freelancers")), false);
});

test("onCuratedPeopleRail — every other type passes untouched", () => {
	for (
		const type of ["services", "products", "projects", "articles", "users", "businesses"] as const
	) {
		assertEquals(onCuratedPeopleRail(catalog, item("anything", type)), true, type);
	}
});

test("onCuratedPeopleRail — a filter keeps the catalogue's order", () => {
	const ranked = ["unready", "studio", "ready", "draftteam"].map((id) =>
		item(id, id === "studio" || id === "draftteam" ? "teams" : "freelancers")
	);
	assertEquals(ranked.filter((it) => onCuratedPeopleRail(catalog, it)).map((it) => it.id), [
		"studio",
		"ready",
	]);
});
