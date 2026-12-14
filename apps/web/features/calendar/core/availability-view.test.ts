import { assertEquals } from "@std/assert";
import {
	calendarModeHref,
	calendarModeOf,
	presetSlugOf,
	templateUsageMeta,
} from "./availability-view.ts";
import { test } from "@projective/testing";

const at = (path: string) => new URL(path, "https://projective.test");

test("only ?view=availability leaves the agenda", () => {
	assertEquals(calendarModeOf(at("/calendar")), "agenda");
	assertEquals(calendarModeOf(at("/calendar?view=events")), "agenda");
	assertEquals(calendarModeOf(at("/calendar?view=availability")), "availability");
	assertEquals(calendarModeOf(at("/calendar?view=Availability")), "agenda");
	assertEquals(calendarModeOf(at("/calendar?view=month")), "agenda");
});

test("a preset slug is read only when it is shaped like one", () => {
	assertEquals(
		presetSlugOf(at("/calendar?view=availability&preset=avp-eysnqbcxpo")),
		"avp-eysnqbcxpo",
	);
	assertEquals(presetSlugOf(at("/calendar?preset=4f6d0c3e-0000-4000-8000-000000000001")), null);
	assertEquals(presetSlugOf(at("/calendar?preset=avp-<script>")), null);
});

test("the mode links round-trip through the reader", () => {
	assertEquals(calendarModeHref("agenda"), "/calendar");
	const href = calendarModeHref("availability", "avp-eysnqbcxpo");
	assertEquals(href, "/calendar?view=availability&preset=avp-eysnqbcxpo");
	assertEquals(calendarModeOf(at(href)), "availability");
	assertEquals(presetSlugOf(at(href)), "avp-eysnqbcxpo");
});

test("a template's row counts the services on it and names its owners", () => {
	const svc = (name: string) => ({ kind: "service" as const, name, listing: "svc-x" });
	assertEquals(templateUsageMeta(false, []), "Not in use");
	assertEquals(templateUsageMeta(true, []), "Default");
	assertEquals(
		templateUsageMeta(true, [{ kind: "profile", name: "" }, svc("Yoga"), svc("Coaching")]),
		"Default · Profile · 2 services",
	);
	assertEquals(templateUsageMeta(false, [svc("Yoga")]), "1 service");
});
