import { assertEquals } from "@std/assert";
import { directionOf, resolveDirection, RTL_LOCALES } from "./direction.ts";
import { test } from "@projective/testing";

test("directionOf: Arabic is right to left, the other dictionaries left to right", () => {
	assertEquals(directionOf("ar"), "rtl");
	assertEquals(directionOf("ar-AE"), "rtl");
	assertEquals(directionOf("en-GB"), "ltr");
	assertEquals(directionOf("fr-CA"), "ltr");
	assertEquals(RTL_LOCALES, ["ar"]);
});

test("resolveDirection: auto follows the locale; an explicit choice is independent of it", () => {
	assertEquals(resolveDirection("auto", "ar"), "rtl");
	assertEquals(resolveDirection("auto", "es-419"), "ltr");
	assertEquals(resolveDirection("ltr", "ar"), "ltr");
	assertEquals(resolveDirection("rtl", "en-GB"), "rtl");
});

test("resolveDirection: an absent or unreadable preference reads as auto", () => {
	assertEquals(resolveDirection(null, "ar"), "rtl");
	assertEquals(resolveDirection(undefined, "en-GB"), "ltr");
	assertEquals(resolveDirection("sideways", "ar"), "rtl");
});
