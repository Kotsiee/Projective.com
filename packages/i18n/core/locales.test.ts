import { assertEquals } from "@std/assert";
import {
	BASE_LOCALE,
	dictionaryLocaleFor,
	fallbackChain,
	isLocaleCode,
	LOCALE_PARENT,
	SUPPORTED_LOCALES,
} from "./locales.ts";
import { test } from "@projective/testing";

test("SUPPORTED_LOCALES: seven base languages and four regional variants, en-GB first", () => {
	assertEquals(SUPPORTED_LOCALES.length, 11);
	assertEquals(SUPPORTED_LOCALES[0], BASE_LOCALE);
	assertEquals(Object.keys(LOCALE_PARENT).sort(), [...SUPPORTED_LOCALES].sort());
});

test("fallbackChain: every chain is the work order's, ending at en-GB", () => {
	assertEquals(fallbackChain("en-GB"), ["en-GB"]);
	assertEquals(fallbackChain("en-US"), ["en-US", "en-GB"]);
	assertEquals(fallbackChain("en-CA"), ["en-CA", "en-GB"]);
	assertEquals(fallbackChain("fr-CA"), ["fr-CA", "fr-FR", "en-GB"]);
	assertEquals(fallbackChain("es-419"), ["es-419", "es-ES", "en-GB"]);
	for (const base of ["fr-FR", "es-ES", "de-DE", "it-IT", "pt-PT", "ar"] as const) {
		assertEquals(fallbackChain(base), [base, "en-GB"]);
	}
	for (const locale of SUPPORTED_LOCALES) {
		assertEquals(fallbackChain(locale).at(-1), BASE_LOCALE, locale);
	}
});

test("isLocaleCode: only the exact spelling of a dictionary locale", () => {
	assertEquals(isLocaleCode("es-419"), true);
	assertEquals(isLocaleCode("ar"), true);
	assertEquals(isLocaleCode("ar-AE"), false);
	assertEquals(isLocaleCode("EN-gb"), false);
	assertEquals(isLocaleCode(undefined), false);
});

test("dictionaryLocaleFor: an exact dictionary locale, case and underscore ignored", () => {
	assertEquals(dictionaryLocaleFor("fr-CA"), "fr-CA");
	assertEquals(dictionaryLocaleFor(" en_us "), "en-US");
	assertEquals(dictionaryLocaleFor("ES-419"), "es-419");
	assertEquals(dictionaryLocaleFor("ar"), "ar");
});

test("dictionaryLocaleFor: every offered formatting locale reads its nearest dictionary", () => {
	assertEquals(dictionaryLocaleFor("es-MX"), "es-419");
	assertEquals(dictionaryLocaleFor("es-US"), "es-419");
	assertEquals(dictionaryLocaleFor("es-AR"), "es-419");
	assertEquals(dictionaryLocaleFor("es"), "es-ES");
	assertEquals(dictionaryLocaleFor("pt-BR"), "pt-PT");
	assertEquals(dictionaryLocaleFor("ar-AE"), "ar");
	assertEquals(dictionaryLocaleFor("ar-Arab-EG"), "ar");
	assertEquals(dictionaryLocaleFor("fr-BE"), "fr-FR");
	assertEquals(dictionaryLocaleFor("fr"), "fr-FR");
	assertEquals(dictionaryLocaleFor("en-AU"), "en-GB");
	assertEquals(dictionaryLocaleFor("en-IN"), "en-GB");
	assertEquals(dictionaryLocaleFor("de-AT"), "de-DE");
});

test("dictionaryLocaleFor: a language with no dictionary, junk or nothing reads en-GB", () => {
	assertEquals(dictionaryLocaleFor("nl-NL"), "en-GB");
	assertEquals(dictionaryLocaleFor("ja-JP"), "en-GB");
	assertEquals(dictionaryLocaleFor("he-IL"), "en-GB");
	assertEquals(dictionaryLocaleFor("not a locale!"), "en-GB");
	assertEquals(dictionaryLocaleFor(""), "en-GB");
	assertEquals(dictionaryLocaleFor(null), "en-GB");
});
