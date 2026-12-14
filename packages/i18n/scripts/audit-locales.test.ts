import { assertEquals, assertThrows } from "@std/assert";
import { auditDictionaries, type DictionaryFile } from "./audit-locales.ts";
import { SUPPORTED_LOCALES } from "../core/locales.ts";
import { test } from "@projective/testing";
import { readdirSync, readFileSync } from "node:fs";

const LOCALES = new URL("../locales/", import.meta.url);

function shipped(): Map<string, DictionaryFile> {
	const files = new Map<string, DictionaryFile>();
	for (const entry of readdirSync(LOCALES, { withFileTypes: true })) {
		if (!entry.name.endsWith(".json")) continue;
		const text = readFileSync(new URL(entry.name, LOCALES), "utf8");
		files.set(entry.name.slice(0, -5), { json: JSON.parse(text) });
	}
	return files;
}

const BASE = {
	nav: { home: "Home", stage: "Stage {current} of {total}" },
	count: { one: "{count} item", other: "{count} items" },
};

function withBase(extra: Record<string, unknown>): Map<string, DictionaryFile> {
	const files = new Map<string, DictionaryFile>([["en-GB", { json: BASE }]]);
	for (const locale of SUPPORTED_LOCALES) if (locale !== "en-GB") files.set(locale, { json: {} });
	for (const [locale, json] of Object.entries(extra)) files.set(locale, { json });
	return files;
}

function faultsOf(files: Map<string, DictionaryFile>, locale: string): readonly string[] {
	return auditDictionaries(files).locales.find((audit) => audit.locale === locale)?.faults ?? [];
}

test("the shipped dictionaries have no structural fault", () => {
	const report = auditDictionaries(shipped());
	assertEquals(
		report.locales.flatMap((audit) => audit.faults.map((fault) => `${audit.locale}: ${fault}`)),
		[],
	);
	assertEquals(report.locales.map((audit) => audit.locale), [...SUPPORTED_LOCALES]);
	for (const audit of report.locales.filter((a) => a.locale.startsWith("en-"))) {
		assertEquals(audit.languageCoverage, 100, audit.locale);
	}
});

test("coverage counts the locale's language, regional files included", () => {
	const report = auditDictionaries(withBase({
		"fr-FR": { nav: { home: "Accueil" } },
		"fr-CA": { count: { one: "{count} élément", other: "{count} éléments" } },
	}));
	const fr = report.locales.find((audit) => audit.locale === "fr-FR")!;
	const ca = report.locales.find((audit) => audit.locale === "fr-CA")!;
	assertEquals([fr.ownKeys, fr.languageKeys, fr.languageCoverage], [1, 1, 33.3]);
	assertEquals([ca.ownKeys, ca.languageKeys, ca.languageCoverage], [1, 2, 66.7]);
	assertEquals(ca.fallbackKeys, ["nav.stage"]);
	assertEquals(report.baseKeys, 3);
	assertEquals(report.faultCount, 0);
});

test("an unknown key, a wrong kind and a namespace mismatch are faults", () => {
	assertEquals(faultsOf(withBase({ "de-DE": { nav: { hom: "Start" } } }), "de-DE"), [
		"nav.hom: en-GB has no such key",
	]);
	assertEquals(faultsOf(withBase({ "de-DE": { count: "Elemente" } }), "de-DE"), [
		"count: a string where en-GB has plural forms",
	]);
	assertEquals(faultsOf(withBase({ "de-DE": { nav: "Navigation" } }), "de-DE"), [
		"nav: a string where en-GB has a namespace",
	]);
	assertEquals(faultsOf(withBase({ "de-DE": { nav: { home: { other: "x" } } } }), "de-DE"), [
		"nav.home: plural forms where en-GB has a string",
	]);
});

test("malformed plural forms, an empty message and a foreign placeholder are faults", () => {
	assertEquals(faultsOf(withBase({ ar: { count: { one: "x" } } }), "ar"), [
		"count: plural forms without an `other` form",
	]);
	assertEquals(faultsOf(withBase({ ar: { count: { other: "x", several: "y" } } }), "ar"), [
		"count: plural forms with unknown categories: several",
	]);
	assertEquals(faultsOf(withBase({ "it-IT": { nav: { home: " " } } }), "it-IT"), [
		"nav.home: an empty message",
	]);
	assertEquals(
		faultsOf(withBase({ "it-IT": { nav: { stage: "Fase {cur} di {total}" } } }), "it-IT"),
		[
			"nav.stage: {cur} is not a placeholder of en-GB's message",
		],
	);
	assertEquals(
		faultsOf(withBase({ ar: { count: { zero: "لا شيء", other: "{count} عنصر" } } }), "ar"),
		[],
		"a form may leave a placeholder out",
	);
});

test("an unsupported file, a missing file and invalid JSON are faults", () => {
	const files = withBase({ "nl-NL": { nav: { home: "Start" } } });
	files.delete("pt-PT");
	files.set("de-DE", { error: "Unexpected token" });
	const report = auditDictionaries(files);
	const faults = (locale: string) => report.locales.find((a) => a.locale === locale)?.faults;
	assertEquals(faults("nl-NL"), ["nl-NL.json is not in SUPPORTED_LOCALES"]);
	assertEquals(faults("pt-PT"), ["no pt-PT.json"]);
	assertEquals(faults("de-DE"), ["not valid JSON: Unexpected token"]);
	assertEquals(report.faultCount, 3);
});

test("en-GB itself must be usable and its messages non-empty", () => {
	assertThrows(() => auditDictionaries(new Map()), Error, "en-GB.json");
	assertThrows(
		() => auditDictionaries(new Map([["en-GB", { error: "bad" }]])),
		Error,
		"en-GB.json",
	);
	const files = withBase({ "en-GB": { nav: { home: "" }, count: { one: "x", other: "y" } } });
	assertEquals(faultsOf(files, "en-GB"), ["nav.home: an empty message"]);
});
