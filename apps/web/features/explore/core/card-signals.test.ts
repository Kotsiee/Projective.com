import { assertEquals } from "@std/assert";
import {
	isNew,
	languageName,
	languageSummary,
	lateDeliveryNote,
	likelyDelivery,
	postedLabel,
	profileMetrics,
	publishedLabel,
	profileSignals,
	relativeAge,
	serviceTypeLabel,
	subjectRating,
} from "./card-signals.ts";
import type { ExploreItem, ProfileItem } from "../types/explore-types.ts";
import { test } from "@projective/testing";

/**
 * The card family's derivation rules, pinned.
 *
 * These are worth a test rather than a spot-check because every one of them is a CLAIM the product
 * makes to a reader — "Top rated", "Fast replies", "Posted 3 days ago" — and the failure mode is not a
 * broken layout but a confident, wrong statement. A threshold that silently drifts still renders
 * beautifully.
 */

/** A minimal profile item; each test overrides only the field under examination. */
function profile(over: Partial<ProfileItem> = {}): ProfileItem {
	return {
		id: "fl-test",
		type: "freelancers",
		title: "Test Person",
		owner: { handle: "@test", name: "Test Person", avatar: "", kind: "freelancer" },
		skills: [],
		summary: "",
		craft: "Designer",
		cover: "",
		delivered: 10,
		createdAt: "2026-01-01",
		...over,
	} as ProfileItem;
}

// #region Languages
test("languageName maps codes to full names and passes unknown codes through", () => {
	assertEquals(languageName("EN"), "English");
	assertEquals(languageName("de"), "German");
	// An unmapped code is printed as-is rather than dropped: a missing language is worse than a code.
	assertEquals(languageName("XX"), "XX");
});

test("languageSummary shows the first two names then a counted remainder", () => {
	assertEquals(languageSummary(["EN", "DE", "FR", "ES", "IT"]), "English, German, +3 more");
	assertEquals(languageSummary(["EN", "FR"]), "English, French");
	assertEquals(languageSummary(["EN"]), "English");
	assertEquals(languageSummary([]), "");
	assertEquals(languageSummary(undefined), "");
});
// #endregion

// #region Trust chips
test("profileSignals awards Top rated only above BOTH the score and sample thresholds", () => {
	const rated = (value: number, count: number) =>
		profile({ rating: { asHelper: { value, count } } });
	assertEquals(profileSignals(rated(4.9, 20))[0]?.id, "top-rated");
	assertEquals(profileSignals(rated(5.0, 61))[0]?.id, "top-rated");
	// A perfect score from three people is not a track record.
	assertEquals(profileSignals(rated(5.0, 3)).length, 0);
	// A large sample at a good-but-not-top score is not "top rated" either.
	assertEquals(profileSignals(rated(4.6, 500)).length, 0);
	assertEquals(profileSignals(profile()).length, 0);
});

test("profileSignals gates Fast replies on a measured response time", () => {
	assertEquals(profileSignals(profile({ responseMinutes: 35 }))[0]?.id, "fast-replies");
	assertEquals(profileSignals(profile({ responseMinutes: 60 }))[0]?.id, "fast-replies");
	// Slower than the threshold, and with no other signal, earns nothing.
	assertEquals(profileSignals(profile({ responseMinutes: 180 })).length, 0);

});

test("a card marks only a delivery after the client's date", () => {
	assertEquals(lateDeliveryNote(undefined), null);
	assertEquals(lateDeliveryNote({ days: 2, date: "2026-12-18", lateDays: 0 }), null);
	assertEquals(
		lateDeliveryNote({ days: 5, date: "2026-12-21", lateDays: 3 }),
		"Likely 21 Dec, 3 days after your date",
	);
	assertEquals(
		likelyDelivery({ days: 3, date: "2026-12-19", lateDays: 1 }),
		"19 Dec, 1 day after your date",
	);
	assertEquals(
		likelyDelivery({ days: 2, date: "2026-12-18", lateDays: 0 }),
		"18 Dec, in time for your date",
	);
});

test("profileSignals caps the stack at two chips", () => {
	const both = profileSignals(profile({
		rating: { asHelper: { value: 5, count: 100 } },
		responseMinutes: 10,
	}));
	assertEquals(both.length, 2);
	assertEquals(both.map((s) => s.id), ["top-rated", "fast-replies"]);
});
// #endregion

// #region Metrics
test("profileMetrics counts a catalogue for people and a headcount for entities", () => {
	assertEquals(
		profileMetrics(profile({ servicePrices: [1, 2, 3], products: 12 })),
		[{ value: "3", label: "services" }, { value: "12", label: "products" }],
	);
	// A zero is omitted, not printed: "0 products" is weaker than the absence of the row.
	assertEquals(profileMetrics(profile({ servicePrices: [1], products: 0 })), [{
		value: "1",
		label: "service",
	}]);
	assertEquals(profileMetrics(profile({ type: "teams", members: 8 })), [{
		value: "8",
		label: "members",
	}]);
	assertEquals(profileMetrics(profile({ type: "businesses", members: 1 })), [{
		value: "1",
		label: "member",
	}]);
	assertEquals(profileMetrics(profile({ type: "teams" })), []);
});
// #endregion

// #region Relative time
test("relativeAge steps through the units", () => {
	const now = Date.parse("2026-08-21T12:00:00Z");
	const at = (iso: string) => relativeAge(iso, now);
	assertEquals(at("2026-08-21T11:58:00Z"), "2m");
	assertEquals(at("2026-08-21T09:00:00Z"), "3h");
	assertEquals(at("2026-08-18T12:00:00Z"), "3 days");
	assertEquals(at("2026-08-20T12:00:00Z"), "1 day");
	assertEquals(at("2026-06-21T12:00:00Z"), "2 months");
	assertEquals(at("2024-08-21T12:00:00Z"), "2 years");
});

test("relativeAge refuses a future or unparseable date rather than inventing one", () => {
	const now = Date.parse("2026-08-21T12:00:00Z");
	// A clock-skewed row must never render "in -1 days"; no timestamp is the honest output.
	assertEquals(relativeAge("2026-09-01T00:00:00Z", now), "");
	assertEquals(relativeAge("not-a-date", now), "");
	assertEquals(postedLabel("not-a-date", now), "");
	assertEquals(postedLabel("2026-08-18T12:00:00Z", now), "Posted 3 days ago");
});

test("publishedLabel prints a stable UTC calendar date and drops an unusable one", () => {
	// UTC, fixed locale: the server and a hydrated island must print the same characters, and a
	// row stamped a minute before midnight must not slip a day in a westward browser.
	assertEquals(publishedLabel("2026-05-12T23:59:00Z"), "12 May 2026");
	assertEquals(publishedLabel("2025-12-31T00:00:00Z"), "31 Dec 2025");
	assertEquals(publishedLabel("not-a-date"), "");
});
// #endregion

// #region New
test("isNew holds for fourteen days and never for a future or unusable date", () => {
	const now = Date.parse("2026-10-12T12:00:00Z");
	assertEquals(isNew("2026-10-12T11:00:00Z", now), true);
	assertEquals(isNew("2026-09-29T12:00:01Z", now), true);
	assertEquals(isNew("2026-09-28T12:00:00Z", now), false);
	assertEquals(isNew("2026-10-13T00:00:00Z", now), false);
	assertEquals(isNew("not-a-date", now), false);
});
// #endregion

// #region Service labels
test("serviceTypeLabel reads naturally for every delivery model", () => {
	assertEquals(serviceTypeLabel("Pipeline"), "Pipeline service");
	assertEquals(serviceTypeLabel("One-Off"), "One-off service");
	assertEquals(serviceTypeLabel("Direct Deliverable"), "Direct deliverable");
	assertEquals(serviceTypeLabel("Session"), "1:1 session");
	assertEquals(serviceTypeLabel("Group Session"), "Group session");
	// An unmapped model prints itself rather than an empty chip.
	assertEquals(serviceTypeLabel("Retainer"), "Retainer");
});
// #endregion

// #region Subject rating
test("subjectRating reads a listing's own track and never its seller's client track", () => {
	const helper = { value: 4.9, count: 31 };
	const client = { value: 4.2, count: 8 };
	const rated = (type: ExploreItem["type"], rating: ExploreItem["rating"]) =>
		({ type, rating }) as ExploreItem;
	assertEquals(subjectRating(rated("services", { asHelper: helper, asClient: client })), helper);
	assertEquals(subjectRating(rated("services", { asClient: client })), null);
	assertEquals(subjectRating(rated("products", { asHelper: helper })), helper);
	assertEquals(subjectRating(rated("projects", { asHelper: helper, asClient: client })), client);
	assertEquals(subjectRating(rated("freelancers", { asHelper: helper })), null);
	assertEquals(subjectRating(rated("services", undefined)), null);
});
// #endregion
