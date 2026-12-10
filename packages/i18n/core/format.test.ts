import { assertEquals, assertThrows } from "@std/assert";
import {
	canonicalLocale,
	formatCompactNumber,
	formatDate,
	formatDateTime,
	formatList,
	formatNumber,
	formatPercent,
	formatRelativeTime,
	formatTime,
	type NumberFormatOptions,
	relativeTimeOf,
} from "./format.ts";

const NOON = Date.UTC(2026, 11, 10, 12, 0, 0);

/** ICU versions differ on which space they write (U+0020, U+00A0, U+202F); compare the words. */
function plain(text: string): string {
	return text.replace(/\s/g, " ");
}
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

Deno.test("canonicalLocale: a usable tag in canonical form, anything else en-GB", () => {
	assertEquals(canonicalLocale("en_gb"), "en-GB");
	assertEquals(canonicalLocale(" es-mx "), "es-MX");
	assertEquals(canonicalLocale("ar"), "ar");
	assertEquals(canonicalLocale("not a locale!"), "en-GB");
	assertEquals(canonicalLocale(""), "en-GB");
	assertEquals(canonicalLocale(undefined), "en-GB");
});

Deno.test("formatNumber: the formatting locale's separators", () => {
	assertEquals(formatNumber(1234.5, "en-GB"), "1,234.5");
	assertEquals(formatNumber(1234.5, "de-DE"), "1.234,5");
	assertEquals(formatNumber(1234.5, "es-MX"), "1,234.5");
	assertEquals(formatNumber(0.5, "en-GB", { minimumFractionDigits: 2 }), "0.50");
	assertEquals(formatNumber(1234.5, "not a locale!"), "1,234.5", "falls back to en-GB");
});

Deno.test("formatNumber: money is refused at run time as well as by the type", () => {
	assertThrows(
		() =>
			formatNumber(
				5,
				"en-GB",
				{ style: "currency", currency: "GBP" } as unknown as NumberFormatOptions,
			),
		TypeError,
		"MoneyView",
	);
	assertThrows(
		() => formatNumber(5, "en-GB", { currency: "GBP" } as unknown as NumberFormatOptions),
		TypeError,
	);
});

Deno.test("formatPercent and formatCompactNumber", () => {
	assertEquals(formatPercent(0.256, "en-GB"), "26%");
	assertEquals(plain(formatPercent(0.256, "fr-FR")), "26 %");
	assertEquals(formatCompactNumber(12_400, "en-GB"), "12.4K");
});

Deno.test("formatList: the locale's conjunction and disjunction", () => {
	assertEquals(formatList(["Ana", "Ben", "Chloé"], "en-GB"), "Ana, Ben and Chloé");
	assertEquals(formatList(["Ana", "Ben", "Chloé"], "en-US"), "Ana, Ben, and Chloé");
	assertEquals(formatList(["Ana", "Ben"], "fr-FR"), "Ana et Ben");
	assertEquals(formatList(["Ana", "Ben"], "en-GB", { type: "disjunction" }), "Ana or Ben");
});

Deno.test("formatDate: the person's explicit order wins, else the locale's own", () => {
	const date = new Date(Date.UTC(2026, 9, 8, 12));
	assertEquals(formatDate(date, { locale: "en-GB", timeZone: "UTC" }), "08/10/2026");
	assertEquals(formatDate(date, { locale: "en-US", timeZone: "UTC" }), "10/08/2026");
	assertEquals(
		formatDate(date, { locale: "en-GB", dateFormat: "ymd", timeZone: "UTC" }),
		"2026-10-08",
	);
	assertEquals(
		formatDate("2026-10-08T12:00:00Z", { locale: "de-DE", timeZone: "UTC" }),
		"08.10.2026",
	);
	assertEquals(formatDate("not a date", { locale: "en-GB" }), "");
});

Deno.test("formatDateTime and formatTime: styles and the time zone", () => {
	const at = Date.UTC(2026, 11, 10, 14, 30);
	assertEquals(
		formatDateTime(at, { locale: "en-GB", timeZone: "UTC", dateStyle: "long", timeStyle: "none" }),
		"10 December 2026",
	);
	assertEquals(formatTime(at, { locale: "en-GB", timeZone: "UTC" }), "14:30");
	assertEquals(formatTime(at, { locale: "en-GB", timeZone: "Asia/Tokyo" }), "23:30");
	assertEquals(plain(formatTime(at, { locale: "en-US", timeZone: "UTC" })), "2:30 PM");
	assertEquals(
		formatDateTime(at, { locale: "en-GB", timeZone: "UTC", dateStyle: "none", timeStyle: "none" }),
		"10 Dec 2026",
		"never empty: both halves off writes the date",
	);
	assertEquals(formatDateTime(Number.NaN, { locale: "en-GB" }), "");
});

Deno.test("relativeTimeOf: the unit a reader would say it in", () => {
	assertEquals(relativeTimeOf(NOON - 30_000, NOON), { value: 0, unit: "second" });
	assertEquals(relativeTimeOf(NOON - 5 * MINUTE, NOON), { value: -5, unit: "minute" });
	assertEquals(relativeTimeOf(NOON + 3 * HOUR, NOON), { value: 3, unit: "hour" });
	assertEquals(relativeTimeOf(NOON - 1 * DAY, NOON), { value: -1, unit: "day" });
	assertEquals(relativeTimeOf(NOON - 10 * DAY, NOON), { value: -1, unit: "week" });
	assertEquals(relativeTimeOf(NOON + 60 * DAY, NOON), { value: 2, unit: "month" });
	assertEquals(relativeTimeOf(NOON - 800 * DAY, NOON), { value: -2, unit: "year" });
});

Deno.test("formatRelativeTime: words the distance in the locale, against a pinned now", () => {
	assertEquals(formatRelativeTime(NOON - 3 * DAY, { locale: "en-GB", now: NOON }), "3 days ago");
	assertEquals(formatRelativeTime(NOON - DAY, { locale: "en-GB", now: NOON }), "yesterday");
	assertEquals(formatRelativeTime(NOON, { locale: "en-GB", now: NOON }), "now");
	assertEquals(
		formatRelativeTime(NOON + 2 * HOUR, { locale: "fr-FR", now: NOON }),
		"dans 2 heures",
	);
	assertEquals(formatRelativeTime(NOON - 3 * DAY, { locale: "de-DE", now: NOON }), "vor 3 Tagen");
	assertEquals(
		formatRelativeTime(NOON - DAY, { locale: "en-GB", now: NOON, numeric: "always" }),
		"1 day ago",
	);
	assertEquals(formatRelativeTime("never", { locale: "en-GB", now: NOON }), "");
});
