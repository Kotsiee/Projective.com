import { assertEquals, assertStrictEquals } from "@std/assert";
import { lookupMessage, messageKeys } from "./catalog.ts";
import { catalogFor, DICTIONARIES, i18nFor } from "./dictionaries.ts";
import { SUPPORTED_LOCALES } from "./locales.ts";
import { createI18n } from "./i18n.ts";
import type { Dictionary } from "../types/mod.ts";
import { test } from "@projective/testing";

test("DICTIONARIES: one dictionary per supported locale", () => {
	assertEquals(Object.keys(DICTIONARIES).sort(), [...SUPPORTED_LOCALES].sort());
});

test("Dictionary: an overlay of the wrong shape fails the type check", () => {
	const shapes: Dictionary[] = [
		{ nav: { home: "Accueil" } },
		{ common: { counts: { items: { zero: "z", two: "t", other: "o" } } } },
		// @ts-expect-error — a string where en-GB has plural forms
		{ common: { counts: { items: "items" } } },
		// @ts-expect-error — plural forms where en-GB has a string
		{ nav: { home: { one: "x", other: "y" } } },
		// @ts-expect-error — plural forms always carry `other`
		{ common: { counts: { items: { one: "x" } } } },
		// @ts-expect-error — a key en-GB does not have (caught here only in a literal; the audit catches files)
		{ nav: { hom: "Accueil" } },
	];
	assertEquals(shapes.length, 6);
});

test("catalogFor: every locale resolves to exactly en-GB's keys", () => {
	const keys = messageKeys(DICTIONARIES["en-GB"]);
	for (const locale of SUPPORTED_LOCALES) {
		assertEquals(messageKeys(catalogFor(locale).messages), keys, locale);
	}
});

test("catalogFor: a formatting locale reads its nearest dictionary, once per process", () => {
	assertEquals(catalogFor("es-MX").locale, "es-419");
	assertEquals(catalogFor("ar-AE").locale, "ar");
	assertEquals(catalogFor("nl-NL").locale, "en-GB");
	assertStrictEquals(catalogFor("es-MX"), catalogFor("es-419"));
});

test("catalogFor: regional overlays override only what differs", () => {
	const read = (locale: string, key: string) => lookupMessage(catalogFor(locale).messages, key);
	assertEquals(read("en-US", "settings.appearance.colour"), "Color");
	assertEquals(read("en-CA", "settings.appearance.colour"), "Colour");
	assertEquals(read("en-CA", "workspace.organisation"), "Organization");
	assertEquals(read("es-419", "nav.wallet"), "Billetera");
	assertEquals(read("es-ES", "nav.wallet"), "Monedero");
	assertEquals(read("es-419", "nav.settings"), "Configuración", "from es-ES");
});

test("i18nFor: the viewer's dictionary, formatting locale and direction from their preferences", () => {
	const arabic = i18nFor({ locale: "ar-AE", layoutDirection: "auto" });
	assertEquals([arabic.locale, arabic.formatLocale, arabic.dir], ["ar", "ar-AE", "rtl"]);
	const pinned = i18nFor({ locale: "ar-AE", layoutDirection: "ltr" });
	assertEquals(pinned.dir, "ltr");
	const mexican = i18nFor({ locale: "es-MX", dateFormat: "ymd", timeZone: "UTC" });
	assertEquals(mexican.t("common.devices.computer"), "Computadora");
	assertEquals(mexican.format.number(1234.5), "1,234.5");
	assertEquals(mexican.format.date(Date.UTC(2026, 9, 8, 12)), "2026-10-08");
	const nobody = i18nFor({ locale: null });
	assertEquals([nobody.locale, nobody.formatLocale, nobody.dir], ["en-GB", "en-GB", "ltr"]);
});

test("I18n payload: JSON round-trips to the same translations and formats", () => {
	const server = i18nFor({ locale: "fr-CA", layoutDirection: "auto", timeZone: "UTC" });
	const client = createI18n(JSON.parse(JSON.stringify(server.payload)));
	for (const key of ["nav.home", "common.fields.email", "wallet.inEscrow"] as const) {
		assertEquals(client.t(key), server.t(key));
	}
	assertEquals(
		client.t("common.counts.items", { count: 0 }),
		server.t("common.counts.items", { count: 0 }),
	);
	assertEquals(client.format.number(1234.5), server.format.number(1234.5));
	assertEquals(client.dir, server.dir);
});
