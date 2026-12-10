import { assertEquals } from "@std/assert";
import {
	deepMergeMessages,
	isPluralForms,
	lookupMessage,
	messageKeys,
	resolveCatalog,
} from "./catalog.ts";
import type { Messages } from "../types/mod.ts";

const BASE: Messages = {
	a: { title: "Title", body: "Body {name}" },
	count: { one: "{count} item", other: "{count} items" },
	plain: "Plain",
};

Deno.test("isPluralForms: CLDR categories with `other`, every form a string", () => {
	assertEquals(isPluralForms({ one: "x", other: "y" }), true);
	assertEquals(isPluralForms({ zero: "", two: "", few: "", many: "", other: "" }), true);
	assertEquals(isPluralForms({ one: "x" }), false, "no other");
	assertEquals(isPluralForms({ other: "y", title: "z" }), false, "not a category");
	assertEquals(isPluralForms({ other: 1 }), false);
	assertEquals(isPluralForms("other"), false);
});

Deno.test("deepMergeMessages: later overlays win, namespaces merge key by key", () => {
	const merged = deepMergeMessages(
		BASE,
		{ a: { title: "Titre" } },
		{ a: { body: "Corps {name}" }, plain: "Simple" },
	);
	assertEquals(merged, {
		a: { title: "Titre", body: "Corps {name}" },
		count: { one: "{count} item", other: "{count} items" },
		plain: "Simple",
	});
});

Deno.test("deepMergeMessages: plural forms are replaced whole, never mixed across languages", () => {
	const merged = deepMergeMessages(BASE, { count: { other: "{count} éléments" } });
	assertEquals(merged.count, { other: "{count} éléments" });
});

Deno.test("deepMergeMessages: unknown keys are dropped and a wrong kind falls through", () => {
	const merged = deepMergeMessages(
		BASE,
		{ plain: "From the first" },
		{
			extra: "never read",
			plain: { one: "x", other: "y" },
			count: "not plural",
			a: "not a namespace",
		} as unknown as Messages,
	);
	assertEquals(merged.plain, "From the first");
	assertEquals(merged.count, BASE.count);
	assertEquals(merged.a, BASE.a);
	assertEquals("extra" in merged, false);
});

Deno.test("deepMergeMessages: the inputs are not changed", () => {
	const overlay: Messages = { a: { title: "Titre" } };
	const before = JSON.stringify([BASE, overlay]);
	deepMergeMessages(BASE, overlay);
	assertEquals(JSON.stringify([BASE, overlay]), before);
});

Deno.test("resolveCatalog: fr-CA reads fr-CA, then fr-FR, then en-GB", () => {
	const catalog = resolveCatalog("fr-CA", {
		"en-GB": BASE,
		"fr-FR": { a: { title: "Titre", body: "Corps {name}" } },
		"fr-CA": { a: { title: "Titre (CA)" } },
	});
	assertEquals(catalog.chain, ["fr-CA", "fr-FR", "en-GB"]);
	assertEquals(lookupMessage(catalog.messages, "a.title"), "Titre (CA)");
	assertEquals(lookupMessage(catalog.messages, "a.body"), "Corps {name}");
	assertEquals(lookupMessage(catalog.messages, "plain"), "Plain");
});

Deno.test("resolveCatalog: a borrowed plural records the language whose rules pick its form", () => {
	const french = resolveCatalog("fr-CA", {
		"en-GB": BASE,
		"fr-FR": { a: { title: "Titre" } },
	});
	assertEquals(french.pluralSources, { count: "en-GB" });
	const translated = resolveCatalog("fr-CA", {
		"en-GB": BASE,
		"fr-FR": { count: { one: "{count} élément", other: "{count} éléments" } },
	});
	assertEquals(translated.pluralSources, {}, "fr-FR's forms are French, as fr-CA is");
	assertEquals(resolveCatalog("en-US", { "en-GB": BASE }).pluralSources, {}, "same language");
});

Deno.test("resolveCatalog: a locale with no dictionary of its own reads its parent", () => {
	const catalog = resolveCatalog("es-419", { "en-GB": BASE, "es-ES": { plain: "Sencillo" } });
	assertEquals(lookupMessage(catalog.messages, "plain"), "Sencillo");
});

Deno.test("messageKeys and lookupMessage: plural forms are leaves", () => {
	assertEquals(messageKeys(BASE), ["a.title", "a.body", "count", "plain"]);
	assertEquals(lookupMessage(BASE, "count"), BASE.count);
	assertEquals(lookupMessage(BASE, "count.one"), undefined, "a form is not a key");
	assertEquals(lookupMessage(BASE, "a"), undefined, "a namespace is not a message");
	assertEquals(lookupMessage(BASE, "a.title.more"), undefined);
	assertEquals(lookupMessage(BASE, "missing"), undefined);
});
