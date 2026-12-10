/**
 * dictionaries — every dictionary file, loaded, and the resolved catalog per locale.
 *
 * SERVER-SIDE by intent (`@projective/i18n/dictionaries`): it imports all eleven JSON files, which a
 * client bundle must not carry. An island never imports this module; it reads the one catalog the
 * server resolved for its viewer, through `useI18n()` (`@projective/i18n/hooks`).
 *
 * Each overlay is typed as a {@link Dictionary}, so a message whose kind disagrees with `en-GB.json`
 * (a string where en-GB has plural forms, or the reverse) fails `deno task check`. A key en-GB does
 * not have cannot be caught by the type system (TypeScript allows extra properties on an imported
 * object) and fails `deno task i18n:audit` instead.
 */
import type { DateFormat, LayoutDirection } from "@projective/types/org";
import ar from "../locales/ar.json" with { type: "json" };
import deDE from "../locales/de-DE.json" with { type: "json" };
import enCA from "../locales/en-CA.json" with { type: "json" };
import enGB from "../locales/en-GB.json" with { type: "json" };
import enUS from "../locales/en-US.json" with { type: "json" };
import es419 from "../locales/es-419.json" with { type: "json" };
import esES from "../locales/es-ES.json" with { type: "json" };
import frCA from "../locales/fr-CA.json" with { type: "json" };
import frFR from "../locales/fr-FR.json" with { type: "json" };
import itIT from "../locales/it-IT.json" with { type: "json" };
import ptPT from "../locales/pt-PT.json" with { type: "json" };
import { type Catalog, resolveCatalog } from "./catalog.ts";
import { canonicalLocale } from "./format.ts";
import { createI18n, type I18n } from "./i18n.ts";
import { BASE_LOCALE, dictionaryLocaleFor, type LocaleCode } from "./locales.ts";
import type { Dictionary, EnGbSchema, Messages } from "../types/mod.ts";

// #region Dictionaries
/** Every dictionary by locale: `en-GB` complete, the rest sparse overlays of it. */
export const DICTIONARIES:
	& { readonly [BASE_LOCALE]: EnGbSchema }
	& { readonly [L in Exclude<LocaleCode, typeof BASE_LOCALE>]: Dictionary } = {
		"en-GB": enGB,
		"en-US": enUS,
		"en-CA": enCA,
		"fr-FR": frFR,
		"fr-CA": frCA,
		"es-ES": esES,
		"es-419": es419,
		"de-DE": deDE,
		"it-IT": itIT,
		"pt-PT": ptPT,
		"ar": ar,
	};

const SOURCES = DICTIONARIES as unknown as
	& { readonly [BASE_LOCALE]: Messages }
	& Readonly<Record<LocaleCode, Messages>>;
// #endregion

// #region Catalogs
const catalogs = new Map<LocaleCode, Catalog>();

/**
 * The resolved catalog for a locale: a dictionary locale, or any BCP-47 formatting locale, which
 * reads its nearest dictionary ({@link dictionaryLocaleFor}: `es-MX` → `es-419`). Resolved once per
 * dictionary locale and kept for the life of the process.
 */
export function catalogFor(locale: string | null | undefined): Catalog {
	const code = dictionaryLocaleFor(locale);
	let catalog = catalogs.get(code);
	if (!catalog) {
		catalog = resolveCatalog(code, SOURCES);
		catalogs.set(code, catalog);
	}
	return catalog;
}

/** The preferences a viewer's language context is built from (the `org.user_preferences` row). */
export interface LanguagePreferences {
	/** `org.user_preferences.locale`: the formatting locale; the dictionary is derived from it. */
	readonly locale: string | null | undefined;
	readonly layoutDirection?: LayoutDirection | null;
	readonly dateFormat?: DateFormat | null;
	readonly timeZone?: string;
}

/**
 * A viewer's whole language context from their preferences: the dictionary their locale reads, their
 * locale for numbers and dates, their direction. `i18nFor(prefs).payload` is what the client needs.
 */
export function i18nFor(preferences: LanguagePreferences): I18n {
	const catalog = catalogFor(preferences.locale);
	return createI18n({
		catalog,
		formatLocale: preferences.locale?.trim() ? canonicalLocale(preferences.locale) : catalog.locale,
		layoutDirection: preferences.layoutDirection ?? "auto",
		dateFormat: preferences.dateFormat ?? null,
		...(preferences.timeZone ? { timeZone: preferences.timeZone } : {}),
	});
}
// #endregion
