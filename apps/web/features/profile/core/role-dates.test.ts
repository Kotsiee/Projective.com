import { assertEquals } from "@std/assert";
import {
	certificationDates,
	educationDates,
	monthSortKey,
	roleDates,
	roleSortKey,
	yearMonth,
} from "./role-dates.ts";
import { newestFirst } from "../components/tabs/tab-shared.tsx";

Deno.test("a month reads as its short English name before the year", () => {
	assertEquals(yearMonth("2019", 3), "Mar 2019");
	assertEquals(yearMonth("2019", 1), "Jan 2019");
	assertEquals(yearMonth("2019", 9), "Sep 2019");
	assertEquals(yearMonth("2019", 12), "Dec 2019");
});

Deno.test("no month, or one outside 1–12, reads as the year alone", () => {
	assertEquals(yearMonth("2019"), "2019");
	assertEquals(yearMonth("2019", null), "2019");
	assertEquals(yearMonth("2019", 0), "2019");
	assertEquals(yearMonth("2019", 13), "2019");
	assertEquals(yearMonth("2019", 2.5), "2019");
});

Deno.test("a current role with a start month ends Present", () => {
	assertEquals(roleDates({ start: "2019", startMonth: 3, current: true }), "Mar 2019 – Present");
});

Deno.test("an ended role reads both months", () => {
	assertEquals(
		roleDates({ start: "2019", startMonth: 3, end: "2023", endMonth: 6, current: false }),
		"Mar 2019 – Jun 2023",
	);
});

Deno.test("a year-only role reads as it always has", () => {
	assertEquals(roleDates({ start: "2019", end: "2023", current: false }), "2019 – 2023");
	assertEquals(roleDates({ start: "2019", current: true }), "2019 – Present");
});

Deno.test("each side carries its month only when it has one", () => {
	assertEquals(roleDates({ start: "2019", end: "2023", endMonth: 6 }), "2019 – Jun 2023");
	assertEquals(roleDates({ start: "2019", startMonth: 3, end: "2023" }), "Mar 2019 – 2023");
});

Deno.test("a current role ignores any end it still carries; no end year reads Present", () => {
	assertEquals(
		roleDates({ start: "2019", startMonth: 3, end: "2023", endMonth: 6, current: true }),
		"Mar 2019 – Present",
	);
	assertEquals(roleDates({ start: "2019", endMonth: 6 }), "2019 – Present");
});

Deno.test("roles begun in the same year sort by month, newest first; a year-only one falls below", () => {
	assertEquals(roleSortKey({ start: "2019", startMonth: 3 }), "2019-03");
	assertEquals(roleSortKey({ start: "2019" }), "2019-00");
	assertEquals(roleSortKey({ start: "2019", startMonth: 13 }), "2019-00");
	const roles = [
		{ id: "a", start: "2019", startMonth: 3 },
		{ id: "b", start: "2019" },
		{ id: "c", start: "2019", startMonth: 11 },
		{ id: "d", start: "2021", startMonth: 1 },
	];
	assertEquals(newestFirst(roles, roleSortKey).map((r) => r.id), ["d", "c", "a", "b"]);
});

Deno.test("a qualification reads its months, a year-only side as the year, no end as Present", () => {
	assertEquals(
		educationDates({ start: "2018", startMonth: 9, end: "2021", endMonth: 6 }),
		"Sep 2018 – Jun 2021",
	);
	assertEquals(educationDates({ start: "2014", end: "2018" }), "2014 – 2018");
	assertEquals(educationDates({ start: "2014", startMonth: 9, end: "2018" }), "Sep 2014 – 2018");
	assertEquals(educationDates({ start: "2024", startMonth: 9 }), "Sep 2024 – Present");
});

Deno.test("a certification reads issue – expiry, or its issue date alone when it never lapses", () => {
	assertEquals(
		certificationDates({ issued: "2022", issuedMonth: 3, expires: "2025", expiresMonth: 3 }),
		"Mar 2022 – Mar 2025",
	);
	assertEquals(certificationDates({ issued: "2022", issuedMonth: 3 }), "Mar 2022");
	assertEquals(certificationDates({ issued: "2022" }), "2022");
	assertEquals(
		certificationDates({ issued: "2022", expires: "2025", expiresMonth: 3 }),
		"2022 – Mar 2025",
	);
});

Deno.test("qualifications and certifications sort by month within a year, newest first", () => {
	assertEquals(monthSortKey("2022", 3), "2022-03");
	assertEquals(monthSortKey("2022"), "2022-00");
	assertEquals(monthSortKey("2022", 0), "2022-00");
	const rows = [
		{ id: "a", issued: "2022", issuedMonth: 3 },
		{ id: "b", issued: "2022" },
		{ id: "c", issued: "2022", issuedMonth: 10 },
		{ id: "d", issued: "2021", issuedMonth: 12 },
	];
	assertEquals(
		newestFirst(rows, (c) => monthSortKey(c.issued, c.issuedMonth)).map((c) => c.id),
		["c", "a", "b", "d"],
	);
});
