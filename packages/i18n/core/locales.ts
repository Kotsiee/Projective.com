/**
 * locales — the dictionary locales the interface is translated into, and the fallback chain each one
 * resolves through.
 *
 * These are DICTIONARY locales: which words the interface uses. They are a different vocabulary from
 * the FORMATTING locales a person picks in Settings → Language & region (`SUPPORTED_LOCALES` in
 * `@projective/types/org`, seeded as `org.supported_locales`), which decide how numbers and dates are
 * written. The stored preference (`org.user_preferences.locale`) is always a formatting locale; the
 * dictionary is derived from it by {@link dictionaryLocaleFor} (`es-MX` → `es-419`, `ar-AE` → `ar`,
 * `nl-NL` → `en-GB`), so a formatting locale with no dictionary of its own still formats its own way
 * and reads in the nearest dictionary.
 */

// #region Vocabulary
/**
 * Every dictionary locale, base languages first. `en-GB` is the canonical dictionary: the only one
 * that must be complete, and the end of every fallback chain.
 */
export const SUPPORTED_LOCALES = [
	"en-GB",
	"en-US",
	"en-CA",
	"fr-FR",
	"fr-CA",
	"es-ES",
	"es-419",
	"de-DE",
	"it-IT",
	"pt-PT",
	"ar",
] as const;

/** A dictionary locale. */
export type LocaleCode = typeof SUPPORTED_LOCALES[number];

/** The canonical dictionary: complete, strictly typed, and the last link of every chain. */
export const BASE_LOCALE = "en-GB" as const satisfies LocaleCode;

/**
 * The locale each dictionary falls back to when it lacks a key. A regional variant falls back to its
 * language's base; every base falls back to {@link BASE_LOCALE}, which has none.
 */
export const LOCALE_PARENT: Readonly<Record<LocaleCode, LocaleCode | null>> = {
	"en-GB": null,
	"en-US": "en-GB",
	"en-CA": "en-GB",
	"fr-FR": "en-GB",
	"fr-CA": "fr-FR",
	"es-ES": "en-GB",
	"es-419": "es-ES",
	"de-DE": "en-GB",
	"it-IT": "en-GB",
	"pt-PT": "en-GB",
	"ar": "en-GB",
};

/** Whether a string is a dictionary locale, exactly as spelled in {@link SUPPORTED_LOCALES}. */
export function isLocaleCode(value: unknown): value is LocaleCode {
	return typeof value === "string" && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

/**
 * The lookup order for a dictionary locale, itself first and {@link BASE_LOCALE} last:
 * `fr-CA` → `["fr-CA", "fr-FR", "en-GB"]`, `en-GB` → `["en-GB"]`.
 */
export function fallbackChain(locale: LocaleCode): readonly LocaleCode[] {
	const chain: LocaleCode[] = [];
	for (let at: LocaleCode | null = locale; at !== null; at = LOCALE_PARENT[at]) {
		if (chain.includes(at)) break;
		chain.push(at);
	}
	return chain;
}

/** The ISO 639 language of a dictionary locale (`es-419` → `es`). */
export function languageOf(locale: LocaleCode): string {
	return locale.split("-")[0];
}
// #endregion

// #region Matching a formatting locale to a dictionary
/** The dictionary each language reads when no regional dictionary matches. */
const LANGUAGE_BASE: Readonly<Record<string, LocaleCode>> = {
	en: "en-GB",
	fr: "fr-FR",
	es: "es-ES",
	de: "de-DE",
	it: "it-IT",
	pt: "pt-PT",
	ar: "ar",
};

/**
 * The regions of Latin America and the Caribbean (UN M.49 `419`) whose Spanish reads `es-419`, after
 * CLDR's `parentLocales` (`es-MX`, `es-AR`, `es-US` … all have `es-419` as parent).
 */
const SPANISH_419_REGIONS: ReadonlySet<string> = new Set(
	"419 AR BO BR BZ CL CO CR CU DO EC GT HN MX NI PA PE PR PY SV US UY VE".split(" "),
);

function parse(tag: string): Intl.Locale | undefined {
	try {
		return new Intl.Locale(tag);
	} catch (error) {
		if (error instanceof RangeError) return undefined;
		throw error;
	}
}

/**
 * The dictionary a BCP-47 locale reads. Total: anything unmatched reads {@link BASE_LOCALE}.
 *
 * In order: an exact dictionary locale (case and `_` ignored) → a regional dictionary of the same
 * language for the tag's region, or its likely region (`fr-CA`; any Latin American Spanish → `es-419`)
 * → the language's base (`fr-BE` → `fr-FR`, `pt-BR` → `pt-PT`, `ar-AE` → `ar`) → `en-GB`
 * (`nl-NL`, `ja-JP`).
 */
export function dictionaryLocaleFor(tag: string | null | undefined): LocaleCode {
	const cleaned = tag?.trim().replace(/_/g, "-");
	if (!cleaned) return BASE_LOCALE;
	const exact = SUPPORTED_LOCALES.find((code) => code.toLowerCase() === cleaned.toLowerCase());
	if (exact) return exact;
	const parsed = parse(cleaned);
	if (!parsed) return BASE_LOCALE;
	const language = parsed.language.toLowerCase();
	const region = (parsed.region ?? parsed.maximize().region)?.toUpperCase();
	if (region) {
		const regional = SUPPORTED_LOCALES.find((code) => code === `${language}-${region}`);
		if (regional) return regional;
		if (language === "es" && SPANISH_419_REGIONS.has(region)) return "es-419";
	}
	return LANGUAGE_BASE[language] ?? BASE_LOCALE;
}
// #endregion
