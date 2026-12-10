import { assertEquals } from "@std/assert";
import { resolveCatalog } from "./catalog.ts";
import { catalogFor } from "./dictionaries.ts";
import { createTranslator, interpolate, placeholdersOf, selectPluralForm } from "./translator.ts";
import type { Messages, Translate } from "../types/mod.ts";

Deno.test("interpolate: fills {name}, writes numbers, leaves an unfilled placeholder visible", () => {
	const number = (value: number) => `#${value}`;
	assertEquals(interpolate("Hi {name}, {n} new", { name: "Ana", n: 3 }, number), "Hi Ana, #3 new");
	assertEquals(interpolate("Hi {name}", {}, number), "Hi {name}");
	assertEquals(interpolate("Hi {name}", undefined, number), "Hi {name}");
	assertEquals(interpolate("{toString}", {}, number), "{toString}", "own keys only");
	assertEquals(interpolate("{a}{a}", { a: "x" }, number), "xx");
});

Deno.test("placeholdersOf: each name once, in order of first use", () => {
	assertEquals(placeholdersOf("Stage {current} of {total}, {current}"), ["current", "total"]);
	assertEquals(placeholdersOf("none"), []);
});

Deno.test("selectPluralForm: CLDR rules per language, a missing category reads other", () => {
	const en = { one: "one", other: "other" };
	assertEquals(selectPluralForm(en, 1, "en-GB"), "one");
	assertEquals(selectPluralForm(en, 0, "en-GB"), "other");
	assertEquals(selectPluralForm(en, 0, "fr-FR"), "one", "French calls 0 `one`");
	const ar = { zero: "z", one: "o", two: "t", few: "f", many: "m", other: "x" };
	assertEquals([0, 1, 2, 3, 11, 100].map((n) => selectPluralForm(ar, n, "ar")), [
		"z",
		"o",
		"t",
		"f",
		"m",
		"x",
	]);
	assertEquals(selectPluralForm({ other: "x" }, 2, "ar"), "x");
});

Deno.test("t: a key reads the catalog's message and fills its placeholders", () => {
	const t = createTranslator(catalogFor("en-GB"));
	assertEquals(t("nav.home"), "Home");
	assertEquals(t("projects.stageOf", { current: 2, total: 5 }), "Stage 2 of 5");
	assertEquals(t("a11y.externalLink", { label: "Docs" }), "Docs (opens in a new tab)");
});

Deno.test("t: a plural key picks its form by count", () => {
	const t = createTranslator(catalogFor("en-GB"));
	assertEquals(t("common.counts.items", { count: 1 }), "1 item");
	assertEquals(t("common.counts.items", { count: 0 }), "0 items");
	assertEquals(t("common.counts.items", { count: 1234 }), "1,234 items");
});

Deno.test("t: Arabic uses all six forms and writes the count in the formatting locale", () => {
	const t = createTranslator(catalogFor("ar"), { formatLocale: "ar-AE" });
	assertEquals(t("common.counts.files", { count: 0 }), "لا توجد ملفات");
	assertEquals(t("common.counts.files", { count: 2 }), "ملفان");
	assertEquals(t("common.counts.files", { count: 3 }), "3 ملفات");
	assertEquals(t("common.counts.files", { count: 11 }), "11 ملفًا");
	assertEquals(t("common.counts.files", { count: 100 }), "100 ملف");
});

Deno.test("t: numbers follow the viewer's formatting locale, not the dictionary's", () => {
	const t = createTranslator(catalogFor("de-DE"), { formatLocale: "de-DE" });
	assertEquals(t("common.counts.items", { count: 1234 }), "1.234 Elemente");
	const swiss = createTranslator(catalogFor("de-CH"), { formatLocale: "de-CH" });
	assertEquals(swiss("common.counts.items", { count: 1234 }), "1’234 Elemente");
});

Deno.test("t: a borrowed English plural is chosen by English rules on a French page", () => {
	const base: Messages = { n: { one: "{count} item", other: "{count} items" } };
	const t = createTranslator(
		resolveCatalog("fr-FR", { "en-GB": base, "fr-FR": {} }),
	) as unknown as (
		key: string,
		params?: Record<string, number>,
	) => string;
	assertEquals(t("n", { count: 0 }), "0 items");
	assertEquals(t("n", { count: 1 }), "1 item");
});

Deno.test("t: an untranslated key reads en-GB through the chain", () => {
	const t = createTranslator(catalogFor("fr-CA"));
	assertEquals(t("common.fields.email"), "Adresse courriel", "fr-CA's own");
	assertEquals(t("nav.settings"), "Paramètres", "fr-FR's");
	assertEquals(t("wallet.inEscrow"), "Held in escrow", "en-GB's");
});

Deno.test("t: a key with no message echoes the key and reports it once", () => {
	const missing: string[] = [];
	const t = createTranslator(catalogFor("en-GB"), {
		onMissing: (key, locale) => missing.push(`${locale}:${key}`),
	}) as unknown as (key: string) => string;
	assertEquals(t("nav.nowhere"), "nav.nowhere");
	assertEquals(t("nav.nowhere"), "nav.nowhere");
	assertEquals(t("nav"), "nav");
	assertEquals(missing, ["en-GB:nav.nowhere", "en-GB:nav"]);
});

Deno.test("t: keys and plural counts are checked by the type system", () => {
	const t: Translate = createTranslator(catalogFor("en-GB"));
	const typeOnly = () => {
		// @ts-expect-error — not a key of en-GB.json
		t("nav.hom");
		// @ts-expect-error — a namespace is not a message
		t("nav");
		// @ts-expect-error — a plural key needs its count
		t("common.counts.items");
		// @ts-expect-error — the count must be a number
		t("common.counts.items", { count: "3" });
		t("nav.home");
		t("projects.stageOf", { current: 1, total: 2 });
	};
	assertEquals(typeof typeOnly, "function");
});
