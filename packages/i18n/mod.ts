/**
 * `@projective/i18n` — the interface language: dictionary locales and their fallback chain, the
 * catalog resolver, the type-safe translator, locale-aware formatters (never money) and the layout
 * direction rule.
 *
 * Isomorphic and dictionary-free: importing this barrel bundles no JSON. The dictionaries and the
 * per-locale catalogs are server-side, in `@projective/i18n/dictionaries`; the island hook is
 * `@projective/i18n/hooks`. `en-GB.json` is the only dictionary that must be complete; run
 * `deno task i18n:audit` for every other locale's coverage. Architecture:
 * `documentation/architecture/SYSTEM_ARCHITECTURE.md` §Interface language.
 */
export {
	BASE_LOCALE,
	dictionaryLocaleFor,
	fallbackChain,
	isLocaleCode,
	languageOf,
	LOCALE_PARENT,
	SUPPORTED_LOCALES,
} from "./core/locales.ts";
export {
	type Catalog,
	deepMergeMessages,
	type DictionarySources,
	isMessage,
	isPluralForms,
	lookupMessage,
	messageKeys,
	PLURAL_CATEGORIES,
	resolveCatalog,
} from "./core/catalog.ts";
export {
	createTranslator,
	interpolate,
	placeholdersOf,
	selectPluralForm,
	type TranslatorOptions,
} from "./core/translator.ts";
export {
	canonicalLocale,
	type DateFormatOptions,
	type DateInput,
	type DateTimeStyle,
	FORMAT_FALLBACK_LOCALE,
	formatCompactNumber,
	formatDate,
	formatDateTime,
	formatList,
	formatNumber,
	formatPercent,
	formatRelativeTime,
	formatTime,
	type ListFormatOptions,
	type NumberFormatOptions,
	type RelativeTime,
	relativeTimeOf,
	type RelativeTimeOptions,
} from "./core/format.ts";
export { directionOf, resolveDirection, RTL_LOCALES } from "./core/direction.ts";
export { type BoundFormatters, createI18n, type I18n, type I18nPayload } from "./core/i18n.ts";
export type {
	DeepPartial,
	Dictionary,
	EnGbSchema,
	LocaleCode,
	Message,
	Messages,
	PluralCategory,
	PluralForms,
	PluralKey,
	TextDirection,
	Translate,
	TranslationKey,
	TranslationParams,
} from "./types/mod.ts";
