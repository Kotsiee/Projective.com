import { assert, assertEquals } from "@std/assert";
import { HomeActivityKind, HomeAttentionKind } from "@projective/types/home";
import {
	ACTIVITY_CATEGORY_LABEL,
	ACTIVITY_ICON,
	activityCategoryHref,
	activityNextHref,
	ATTENTION_ACTION,
	ATTENTION_ICON,
	checklistIcon,
	dayLabel,
	formatTime,
	homeTabs,
	spanLabel,
	timeRemaining,
} from "./home-view.ts";

/** home-view — the interface's words, glyphs, addresses and times, read from the view model. */

const NOW = Date.parse("2026-11-30T12:00:00.000Z");
const HOUR = 3_600_000;

// #region Tabs
Deno.test("the tab strip: Overview · Analytics · Activity, the current one marked", () => {
	assertEquals(homeTabs("personal", "activity").map((t) => [t.key, t.href, t.current]), [
		["overview", "/home", false],
		["analytics", "/home/analytics", false],
		["activity", "/home/activity", true],
	]);
});

Deno.test("a 13–17 account's strip has no Analytics tab", () => {
	assertEquals(homeTabs("restricted", "overview").map((t) => t.key), ["overview", "activity"]);
	for (const kind of ["personal", "team", "business"] as const) {
		assert(homeTabs(kind, "overview").some((t) => t.key === "analytics"), kind);
	}
});
// #endregion

// #region Words and glyphs
Deno.test("every attention kind has its verb and glyph; every event kind its glyph", () => {
	for (const kind of HomeAttentionKind.options) {
		assert(ATTENTION_ACTION[kind], kind);
		assert(ATTENTION_ICON[kind], kind);
	}
	for (const kind of HomeActivityKind.options) assert(ACTIVITY_ICON[kind], kind);
});

Deno.test("a checklist step with no glyph of its own reads the neutral circle", () => {
	assertEquals(checklistIcon("payout"), "shield-check");
	assertEquals(checklistIcon("something-new"), "circle");
});

Deno.test("the activity filters' words and addresses; paging keeps the filter", () => {
	assertEquals(ACTIVITY_CATEGORY_LABEL.money, "Escrow & payouts");
	assertEquals(activityCategoryHref("all"), "/home/activity");
	assertEquals(activityCategoryHref("team"), "/home/activity?category=team");
	assertEquals(activityNextHref("work", "a:xyz"), "/home/activity?category=work&before=a%3Axyz");
	assertEquals(activityNextHref("all", "a:xyz"), "/home/activity?before=a%3Axyz");
});
// #endregion

// #region Time
Deno.test("a span reads in its largest whole unit", () => {
	assertEquals(spanLabel(3 * 24 * HOUR + 5 * HOUR), "3 days");
	assertEquals(spanLabel(HOUR), "1 hour");
	assertEquals(spanLabel(90_000), "1 minute");
	assertEquals(spanLabel(10_000), "1 minute");
});

Deno.test("a deadline reads as time left, or how long it is overdue; none reads nothing", () => {
	assertEquals(timeRemaining(new Date(NOW + 5 * HOUR).toISOString(), NOW), "5 hours left");
	assertEquals(
		timeRemaining(new Date(NOW - 2 * 24 * HOUR).toISOString(), NOW),
		"Overdue by 2 days",
	);
	assertEquals(timeRemaining(null, NOW), null);
	assertEquals(timeRemaining("not a date", NOW), null);
});

Deno.test("times are the viewer's: their zone decides the clock and the day", () => {
	assertEquals(formatTime("2026-11-30T15:30:00.000Z", "en-GB", "Europe/London"), "15:30");
	assertEquals(formatTime("2026-11-30T15:30:00.000Z", "en-GB", "Asia/Tokyo"), "00:30");
	assertEquals(dayLabel("2026-11-30T15:30:00.000Z", NOW, "en-GB", "Europe/London"), "Today");
	assertEquals(dayLabel("2026-11-30T15:30:00.000Z", NOW, "en-GB", "Asia/Tokyo"), "Tomorrow");
});
// #endregion
