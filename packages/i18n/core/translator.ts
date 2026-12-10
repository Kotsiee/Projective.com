/**
 * translator — the type-safe `t(key, params?)` over a resolved {@link Catalog}.
 *
 * Keys are the dotted paths of `en-GB.json` ({@link TranslationKey}), so a misspelt or removed key
 * fails `deno task check`. A message's `{name}` placeholders take `params` (a number is written in
 * the viewer's formatting locale); a plural message requires `count`, and `Intl.PluralRules` picks its
 * form in the language that supplied the forms. A key with no message (only reachable through a
 * cast) returns the key itself and reports it through `onMissing`, so a gap is visible, never blank.
 */
import { type Catalog, lookupMessage } from "./catalog.ts";
import { canonicalLocale, formatNumber } from "./format.ts";
import type { LocaleCode } from "./locales.ts";
import type { PluralForms, Translate, TranslationParams } from "../types/mod.ts";

// #region Interpolation
const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

/** The names of a message's `{name}` placeholders, each once, in order of first use. */
export function placeholdersOf(message: string): string[] {
	return [...new Set([...message.matchAll(PLACEHOLDER)].map((match) => match[1]))];
}

/**
 * Fill a message's `{name}` placeholders. A number is written by `writeNumber`; a placeholder with
 * no value is left as written (`{name}`), so a missing parameter shows rather than vanishing.
 */
export function interpolate(
	message: string,
	params: TranslationParams | undefined,
	writeNumber: (value: number) => string,
): string {
	if (!params) return message;
	return message.replace(PLACEHOLDER, (written, name: string) => {
		if (!Object.hasOwn(params, name)) return written;
		const value = params[name];
		return typeof value === "number" ? writeNumber(value) : value;
	});
}
// #endregion

// #region Plurals
const pluralRules = new Map<string, Intl.PluralRules>();

/** The form of a plural message for `count` under `locale`'s rules; a category it lacks reads `other`. */
export function selectPluralForm(forms: PluralForms, count: number, locale: string): string {
	const tag = canonicalLocale(locale);
	let rules = pluralRules.get(tag);
	if (!rules) {
		rules = new Intl.PluralRules(tag);
		pluralRules.set(tag, rules);
	}
	return forms[rules.select(count)] ?? forms.other;
}
// #endregion

// #region Translator
/** How a translator writes what its messages do not say. */
export interface TranslatorOptions {
	/**
	 * The viewer's formatting locale (`org.user_preferences.locale`, e.g. `es-MX`): numbers in
	 * placeholders are written in it. Defaults to the catalog's dictionary locale.
	 */
	readonly formatLocale?: string;
	/** Told about a key with no message, once per key per translator (e.g. a dev-only warning). */
	readonly onMissing?: (key: string, locale: LocaleCode) => void;
}

/** A translator over a catalog. Pure apart from `onMissing`; safe to share across renders. */
export function createTranslator(catalog: Catalog, options: TranslatorOptions = {}): Translate {
	const formatLocale = options.formatLocale ?? catalog.locale;
	const writeNumber = (value: number) => formatNumber(value, formatLocale);
	const reported = new Set<string>();
	const translate = (key: string, params?: TranslationParams): string => {
		const message = lookupMessage(catalog.messages, key);
		if (message === undefined) {
			if (!reported.has(key)) {
				reported.add(key);
				options.onMissing?.(key, catalog.locale);
			}
			return key;
		}
		if (typeof message === "string") return interpolate(message, params, writeNumber);
		const count = params?.count;
		const form = typeof count === "number"
			? selectPluralForm(message, count, catalog.pluralSources[key] ?? catalog.locale)
			: message.other;
		return interpolate(form, params, writeNumber);
	};
	return translate as Translate;
}
// #endregion
