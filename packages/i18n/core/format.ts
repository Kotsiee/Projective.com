/**
 * format — locale-aware writing of numbers, percentages, lists, dates, times and relative times.
 *
 * Strictly decoupled from currency: no formatter here writes money, and `style: "currency"` is
 * refused at the type level and at run time. A price is converted from its origin and disclosed by
 * `MoneyView` (`@projective/ui/display`, SYSTEM_ARCHITECTURE §Locale & currency resolution); a second
 * money formatter would be a second answer to "what does this cost".
 *
 * `locale` is the viewer's FORMATTING locale (`org.user_preferences.locale`, e.g. `es-MX`), not the
 * dictionary locale: a Mexican reader of the `es-419` dictionary still writes `1,234.5`. Pure and
 * isomorphic, with every `Intl` formatter cached, so a server render and a hydrating island write the
 * same text. An unusable locale writes as `en-GB`; an invalid date writes as `""`.
 */
import { type DateFormat, formatDateValue } from "@projective/types/org";

// #region Shared
/** The locale every formatter falls back to when it is given one `Intl` cannot use. */
export const FORMAT_FALLBACK_LOCALE = "en-GB";

const formatters = new Map<string, unknown>();

function cached<T>(kind: string, locale: string, options: object, make: () => T): T {
	const key = `${kind}|${locale}|${JSON.stringify(options)}`;
	let formatter = formatters.get(key) as T | undefined;
	if (!formatter) {
		formatter = make();
		formatters.set(key, formatter);
	}
	return formatter;
}

/**
 * The canonical form of a BCP-47 tag the runtime can format (`en_gb` → `en-GB`), else
 * {@link FORMAT_FALLBACK_LOCALE}. A well-formed tag the runtime has no data for (`xx-YY`) is refused
 * too: `Intl` would quietly use the process's own default, which differs between a server and a
 * browser.
 */
export function canonicalLocale(locale: string | null | undefined): string {
	const tag = locale?.trim().replace(/_/g, "-");
	if (!tag) return FORMAT_FALLBACK_LOCALE;
	try {
		return Intl.NumberFormat.supportedLocalesOf(tag)[0] ?? FORMAT_FALLBACK_LOCALE;
	} catch {
		return FORMAT_FALLBACK_LOCALE;
	}
}

/** A moment as a `Date`: a `Date`, epoch milliseconds or an ISO-8601 string. */
export type DateInput = Date | number | string;

function toDate(value: DateInput): Date {
	return value instanceof Date ? value : new Date(value);
}

function isValid(date: Date): boolean {
	return !Number.isNaN(date.getTime());
}
// #endregion

// #region Numbers
/** `Intl.NumberFormatOptions` without money: no `currency` style and no currency fields. */
export type NumberFormatOptions =
	& Omit<Intl.NumberFormatOptions, "style" | "currency" | "currencyDisplay" | "currencySign">
	& { readonly style?: "decimal" | "percent" | "unit" };

function numberFormat(locale: string, options: NumberFormatOptions): Intl.NumberFormat {
	const loose = options as Intl.NumberFormatOptions;
	if (loose.style === "currency" || loose.currency !== undefined) {
		throw new TypeError("@projective/i18n never formats money: use MoneyView");
	}
	const tag = canonicalLocale(locale);
	return cached("number", tag, options, () => new Intl.NumberFormat(tag, options));
}

/** Write a number the viewer's way (`1234.5` → `1,234.5` in `en-GB`, `1.234,5` in `de-DE`). */
export function formatNumber(
	value: number,
	locale: string,
	options: NumberFormatOptions = {},
): string {
	return numberFormat(locale, options).format(value);
}

/** Write a ratio as a percentage (`0.256` → `26%`, `26 %` in `fr-FR`). */
export function formatPercent(
	ratio: number,
	locale: string,
	options: Omit<NumberFormatOptions, "style"> = {},
): string {
	return numberFormat(locale, { maximumFractionDigits: 0, ...options, style: "percent" }).format(
		ratio,
	);
}

/** Write a number in its short form (`12400` → `12K`, `12 k` in `fr-FR`). */
export function formatCompactNumber(value: number, locale: string): string {
	return numberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(value);
}
// #endregion

// #region Lists
/** How {@link formatList} joins its items. */
export interface ListFormatOptions {
	/** `conjunction` "A, B and C" (default) · `disjunction` "A, B or C" · `unit` "A, B, C". */
	readonly type?: "conjunction" | "disjunction" | "unit";
	readonly style?: "long" | "short" | "narrow";
}

/** Join items the viewer's way (`["Ana", "Ben", "Chloé"]` → `Ana, Ben and Chloé`). */
export function formatList(
	items: readonly string[],
	locale: string,
	options: ListFormatOptions = {},
): string {
	const tag = canonicalLocale(locale);
	return cached("list", tag, options, () => new Intl.ListFormat(tag, options)).format(items);
}
// #endregion

// #region Dates and times
/** Where a moment is read: the viewer's formatting locale and, optionally, their IANA time zone. */
export interface DateFormatOptions {
	readonly locale: string;
	/** IANA zone (`Europe/London`); the runtime's zone when absent. */
	readonly timeZone?: string;
}

/**
 * Write a date the way this person reads dates: their explicit order (`date_format`) when they chose
 * one, else the locale's own short numeric form. Delegates to `formatDateValue`
 * (`@projective/types/org`), the one rule Settings, tables and pickers already follow.
 */
export function formatDate(
	date: DateInput,
	options: DateFormatOptions & { readonly dateFormat?: DateFormat | null },
): string {
	const value = toDate(date);
	if (!isValid(value)) return "";
	return formatDateValue(value, {
		locale: canonicalLocale(options.locale),
		dateFormat: options.dateFormat ?? null,
		timeZone: options.timeZone,
	});
}

/** The `Intl` length of each half of {@link formatDateTime}; `none` leaves that half out. */
export type DateTimeStyle = "full" | "long" | "medium" | "short" | "none";

/**
 * Write a moment in words (`10 Dec 2026, 14:30`; `dateStyle: "long"` → `10 December 2026`). The
 * date half defaults to `medium`, the time half to `short`; at least one half is always written.
 */
export function formatDateTime(
	date: DateInput,
	options: DateFormatOptions & {
		readonly dateStyle?: DateTimeStyle;
		readonly timeStyle?: DateTimeStyle;
	},
): string {
	const value = toDate(date);
	if (!isValid(value)) return "";
	const dateStyle = options.dateStyle ?? "medium";
	const timeStyle = options.timeStyle ?? "short";
	const intl: Intl.DateTimeFormatOptions = {
		...(dateStyle === "none" ? {} : { dateStyle }),
		...(timeStyle === "none" ? {} : { timeStyle }),
		timeZone: options.timeZone,
	};
	if (dateStyle === "none" && timeStyle === "none") intl.dateStyle = "medium";
	const tag = canonicalLocale(options.locale);
	return cached("datetime", tag, intl, () => new Intl.DateTimeFormat(tag, intl)).format(value);
}

/** Write a time of day the viewer's way (`14:30` in `en-GB`, `2:30 PM` in `en-US`). */
export function formatTime(date: DateInput, options: DateFormatOptions): string {
	return formatDateTime(date, { ...options, dateStyle: "none", timeStyle: "short" });
}
// #endregion

// #region Relative time
/** A relative distance in the unit a reader would say it in. */
export interface RelativeTime {
	/** Negative in the past, positive in the future, `0` for "now". */
	readonly value: number;
	readonly unit: Intl.RelativeTimeFormatUnitSingular;
}

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * The unit and rounded value a moment is said in, relative to `now`: under 45 seconds is `now`, then
 * minutes (under 45), hours (under 22), days (under 6), weeks (under 4), months (under 11), years.
 */
export function relativeTimeOf(date: DateInput, now: DateInput): RelativeTime {
	const diff = toDate(date).getTime() - toDate(now).getTime();
	const distance = Math.abs(diff);
	const sign = diff < 0 ? -1 : 1;
	const say = (amount: number, unit: Intl.RelativeTimeFormatUnitSingular): RelativeTime => {
		const rounded = Math.round(amount);
		return { value: rounded === 0 ? 0 : sign * rounded, unit };
	};
	if (distance < 45 * SECOND) return { value: 0, unit: "second" };
	if (distance < 45 * MINUTE) return say(distance / MINUTE, "minute");
	if (distance < 22 * HOUR) return say(distance / HOUR, "hour");
	if (distance < 6 * DAY) return say(distance / DAY, "day");
	if (distance < 28 * DAY) return say(distance / (7 * DAY), "week");
	if (distance < 335 * DAY) return say(distance / (30.44 * DAY), "month");
	return say(distance / (365.25 * DAY), "year");
}

/** How {@link formatRelativeTime} words a distance. */
export interface RelativeTimeOptions {
	readonly locale: string;
	/**
	 * The moment "now" is. Pass the server's render time to a hydrating island: an island that reads
	 * its own clock can say "2 minutes ago" over a server's "now" and fail to hydrate cleanly.
	 */
	readonly now?: DateInput;
	/** `auto` (default) says "yesterday" and "now"; `always` says "1 day ago" and "in 0 seconds". */
	readonly numeric?: "auto" | "always";
	readonly style?: "long" | "short" | "narrow";
}

/** Write a moment relative to now (`3 days ago`, `in 2 hours`, `il y a 3 jours`). */
export function formatRelativeTime(date: DateInput, options: RelativeTimeOptions): string {
	const value = toDate(date);
	if (!isValid(value)) return "";
	const relative = relativeTimeOf(value, options.now ?? Date.now());
	const intl: Intl.RelativeTimeFormatOptions = {
		numeric: options.numeric ?? "auto",
		style: options.style ?? "long",
	};
	const tag = canonicalLocale(options.locale);
	return cached("relative", tag, intl, () => new Intl.RelativeTimeFormat(tag, intl)).format(
		relative.value,
		relative.unit,
	);
}
// #endregion
