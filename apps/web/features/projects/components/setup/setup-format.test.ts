import { assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import {
	LANGUAGE_OPTIONS,
	languageOfLocale,
	languageOptionsFor,
	LOCATION_OPTIONS,
	locationOptionsFor,
	NO_OWN_MATCH,
	ownMatchOf,
} from "./setup-format.ts";

/**
 * The Terms section's Locations and Languages lists (Decision #778): both read A–Z, and the owner's
 * own country and language are suggested first under their own heading, never selected.
 */

const labels = (options: { label: string }[]) => options.map((o) => o.label);
const sorted = (values: string[]) => [...values].sort((a, b) => a.localeCompare(b, "en"));

test("both lists read A–Z, the regions after the countries", () => {
	assertEquals(labels(LANGUAGE_OPTIONS), sorted(labels(LANGUAGE_OPTIONS)));
	const countries = LOCATION_OPTIONS.filter((o) => o.group === "Countries");
	assertEquals(labels(countries), sorted(labels(countries)));
	assertEquals(LOCATION_OPTIONS.at(-1)?.value, "European Union");
});

test("a locale's language is named as the Languages list names it", () => {
	assertEquals(languageOfLocale("en-GB"), "English");
	assertEquals(languageOfLocale("pt_BR"), "Portuguese");
	assertEquals(languageOfLocale("zh-Hans-CN"), "Mandarin");
	assertEquals(languageOfLocale("zh-HK"), "Cantonese");
	assertEquals(languageOfLocale("yue"), "Cantonese");
	assertEquals(languageOfLocale("nb-NO"), "Norwegian");
	assertEquals(languageOfLocale("xx"), null);
	assertEquals(languageOfLocale(null), null);
	for (const name of Object.values({ a: languageOfLocale("de"), b: languageOfLocale("ja") })) {
		assertEquals(LANGUAGE_OPTIONS.some((o) => o.value === name), true, String(name));
	}
});

test("the owner's match comes from their confirmed country and their locale", () => {
	assertEquals(ownMatchOf({ homeCountry: "GB", locale: "en-GB" }), {
		country: "United Kingdom",
		language: "English",
	});
	assertEquals(ownMatchOf({ homeCountry: "gb" }).country, "United Kingdom");
	assertEquals(ownMatchOf({ homeCountry: "ZZ", locale: "fr" }), {
		country: null,
		language: "French",
	});
	assertEquals(ownMatchOf(null), NO_OWN_MATCH);
});

test("the owner's own is suggested first under its heading, once, and nothing else moves", () => {
	const places = locationOptionsFor("Kenya");
	assertEquals(places[0], { value: "Kenya", label: "Kenya", group: "Your country" });
	assertEquals(places.filter((o) => o.value === "Kenya").length, 1);
	assertEquals(places.length, LOCATION_OPTIONS.length);
	assertEquals(places.at(-1)?.group, "Regions");

	// A country the curated list does not carry is still suggested, by its canonical name.
	const elsewhere = locationOptionsFor("Ghana");
	assertEquals(elsewhere[0], { value: "Ghana", label: "Ghana", group: "Your country" });
	assertEquals(elsewhere.length, LOCATION_OPTIONS.length + 1);

	const languages = languageOptionsFor("French");
	assertEquals(languages[0].group, "Your language");
	assertEquals(languages.slice(1).every((o) => o.group === "Languages"), true);
	assertEquals(languageOptionsFor(null), LANGUAGE_OPTIONS);
	assertEquals(locationOptionsFor(null), LOCATION_OPTIONS);
});
