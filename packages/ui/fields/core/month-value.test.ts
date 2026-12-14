import { assertEquals } from "@std/assert";
import {
	clampMonthParts,
	formatMonthValue,
	monthAllowed,
	parseMonthText,
	parseMonthValue,
	resolveBound,
	toMonthValue,
	yearsBetween,
} from "./month-value.ts";
import { test } from "@projective/testing";

test("parseMonthValue — ISO month, a year alone, or nothing", () => {
	assertEquals(parseMonthValue("2019-03"), { year: 2019, month: 3 });
	assertEquals(parseMonthValue("2019"), { year: 2019, month: null });
	assertEquals(parseMonthValue(""), null);
	assertEquals(parseMonthValue("2019-13"), null, "there is no thirteenth month");
	assertEquals(parseMonthValue("19-03"), null);
});

test("toMonthValue / formatMonthValue — a month pads, a year stands alone", () => {
	assertEquals(toMonthValue({ year: 2019, month: 3 }), "2019-03");
	assertEquals(toMonthValue({ year: 2019, month: null }), "2019");
	assertEquals(toMonthValue(null), "");
	assertEquals(formatMonthValue("2019-03"), "Mar 2019");
	assertEquals(formatMonthValue("2019"), "2019");
	assertEquals(formatMonthValue(""), "");
});

test("parseMonthText — the forms people type", () => {
	const mar = { year: 2019, month: 3 };
	for (const text of ["Mar 2019", "march 2019", "MARCH, 2019", "2019 Mar", "03/2019", "3-2019"]) {
		assertEquals(parseMonthText(text), mar, text);
	}
	assertEquals(parseMonthText("2019-03"), mar);
	assertEquals(parseMonthText("2019/3"), mar);
	assertEquals(parseMonthText("Sept 2021"), { year: 2021, month: 9 });
	assertEquals(parseMonthText("2019"), { year: 2019, month: null });
});

test("parseMonthText — a clear is null, an unfinished entry is undefined", () => {
	assertEquals(parseMonthText("   "), null);
	assertEquals(parseMonthText("Mar"), undefined);
	assertEquals(parseMonthText("Ma 2019"), undefined, "two letters name no month");
	assertEquals(parseMonthText("13/2019"), undefined);
	assertEquals(parseMonthText("03/19"), undefined, "a two-digit year is refused, not guessed");
	assertEquals(parseMonthText("1 Mar 2019"), undefined);
});

test("resolveBound — a bare year widens to its first or last month", () => {
	assertEquals(resolveBound("2020", "min"), { year: 2020, month: 1 });
	assertEquals(resolveBound("2020", "max"), { year: 2020, month: 12 });
	assertEquals(resolveBound("2020-06", "max"), { year: 2020, month: 6 });
	assertEquals(resolveBound(undefined, "min"), null);
});

test("monthAllowed / clampMonthParts — bounds are inclusive", () => {
	const min = { year: 2019, month: 3 };
	const max = { year: 2026, month: 12 };
	assertEquals(monthAllowed(2019, 3, min, max), true);
	assertEquals(monthAllowed(2019, 2, min, max), false);
	assertEquals(monthAllowed(2027, 1, min, max), false);
	assertEquals(monthAllowed(2027, 1, null, null), true);
	assertEquals(clampMonthParts({ year: 2018, month: 7 }, min, max), min);
	assertEquals(clampMonthParts({ year: 2030, month: 1 }, min, max), max);
	assertEquals(clampMonthParts({ year: 2030, month: null }, min, max), { year: 2026, month: null });
	assertEquals(clampMonthParts({ year: 2020, month: 5 }, min, max), { year: 2020, month: 5 });
});

test("yearsBetween — every year, oldest first, whichever way round", () => {
	assertEquals(yearsBetween({ year: 2024, month: 1 }, { year: 2026, month: 6 }), [2024, 2025, 2026]);
	assertEquals(yearsBetween({ year: 2026, month: 1 }, { year: 2024, month: 6 }), [2024, 2025, 2026]);
});
