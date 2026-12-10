/**
 * i18n — one viewer's whole language context: the dictionary they read, the formatting locale they
 * write numbers and dates in, the direction they lay out in, a translator and formatters bound to
 * all three. Built from a serialisable {@link I18nPayload}, so the server renders with exactly the
 * value it hands an island.
 */
import type { DateFormat, LayoutDirection } from "@projective/types/org";
import type { Catalog } from "./catalog.ts";
import { resolveDirection } from "./direction.ts";
import {
	type DateInput,
	type DateTimeStyle,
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
	type RelativeTimeOptions,
} from "./format.ts";
import type { LocaleCode } from "./locales.ts";
import { createTranslator, type TranslatorOptions } from "./translator.ts";
import type { TextDirection, Translate } from "../types/mod.ts";

// #region Payload
/**
 * Everything a client needs to translate and format as the server did. Plain JSON: the server writes
 * it once per page and an island rebuilds its {@link I18n} from it.
 */
export interface I18nPayload {
	readonly catalog: Catalog;
	/** The viewer's formatting locale (`org.user_preferences.locale`); the catalog's when absent. */
	readonly formatLocale?: string;
	/** `org.user_preferences.layout_direction`; `auto` when absent. */
	readonly layoutDirection?: LayoutDirection;
	/** `org.user_preferences.date_format`; `null` (follow the locale) when absent. */
	readonly dateFormat?: DateFormat | null;
	/** The viewer's IANA time zone; the runtime's when absent. */
	readonly timeZone?: string;
}
// #endregion

// #region Context
/** Formatters bound to one viewer's locale, date order and time zone. */
export interface BoundFormatters {
	number(value: number, options?: NumberFormatOptions): string;
	percent(ratio: number): string;
	compact(value: number): string;
	list(items: readonly string[], options?: ListFormatOptions): string;
	/** The viewer's short numeric date, in their chosen order. */
	date(date: DateInput): string;
	dateTime(
		date: DateInput,
		options?: { readonly dateStyle?: DateTimeStyle; readonly timeStyle?: DateTimeStyle },
	): string;
	time(date: DateInput): string;
	relative(date: DateInput, options?: Omit<RelativeTimeOptions, "locale">): string;
}

/** One viewer's language context. */
export interface I18n {
	/** The dictionary locale the interface reads. */
	readonly locale: LocaleCode;
	/** The formatting locale numbers and dates are written in. */
	readonly formatLocale: string;
	/** The resolved layout direction, for `<html dir>`. */
	readonly dir: TextDirection;
	readonly t: Translate;
	readonly format: BoundFormatters;
	/** What this context was built from: hand it to the client to rebuild the same context. */
	readonly payload: I18nPayload;
}

/** Build a viewer's language context from its payload. */
export function createI18n(
	payload: I18nPayload,
	options: Pick<TranslatorOptions, "onMissing"> = {},
): I18n {
	const { catalog, timeZone } = payload;
	const formatLocale = payload.formatLocale ?? catalog.locale;
	const dateFormat = payload.dateFormat ?? null;
	return {
		locale: catalog.locale,
		formatLocale,
		dir: resolveDirection(payload.layoutDirection, formatLocale),
		t: createTranslator(catalog, { formatLocale, onMissing: options.onMissing }),
		format: {
			number: (value, numberOptions) => formatNumber(value, formatLocale, numberOptions),
			percent: (ratio) => formatPercent(ratio, formatLocale),
			compact: (value) => formatCompactNumber(value, formatLocale),
			list: (items, listOptions) => formatList(items, formatLocale, listOptions),
			date: (date) => formatDate(date, { locale: formatLocale, dateFormat, timeZone }),
			dateTime: (date, styles) =>
				formatDateTime(date, { locale: formatLocale, timeZone, ...styles }),
			time: (date) => formatTime(date, { locale: formatLocale, timeZone }),
			relative: (date, relativeOptions) =>
				formatRelativeTime(date, { ...relativeOptions, locale: formatLocale }),
		},
		payload,
	};
}
// #endregion
