import { assertEquals } from "@std/assert";
import { touchesTokenClaims } from "./preferences.ts";
import { test } from "@projective/testing";

test("touchesTokenClaims — the keys the access-token hook stamps", () => {
	assertEquals(touchesTokenClaims({ locale: "fr-FR" }), true);
	assertEquals(touchesTokenClaims({ preferredDisplayCurrency: "EUR" }), true);
	assertEquals(touchesTokenClaims({ preferredDisplayCurrency: null }), true);
	assertEquals(touchesTokenClaims({ dateFormat: null }), true);
	assertEquals(touchesTokenClaims({ layoutDirection: "rtl" }), true);
	assertEquals(touchesTokenClaims({ theme: "dark", contrast: "high", motion: "reduced" }), false);
	assertEquals(touchesTokenClaims({}), false);
});
