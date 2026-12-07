import { MONTH_NAMES, pad2 } from "./datetime.ts";

/**
 * month-value — the value grammar of {@link MonthPicker}: a calendar month with no day.
 *
 * The bound value is a string, the ISO form a native `<input type="month">` submits: `"2019-03"`.
 * Two partial forms are accepted alongside it: `"2019"`, a year whose month was never recorded
 * (rows written before a month could be), and `""`, no value. A month with no year is not a value.
 *
 * Everything here is pure, so the picker's parsing, display and bounds are tested without a DOM.
 */

// #region Shapes

/** A month as the picker reasons about it. `month` is 1–12, or `null` for a year on its own. */
export interface MonthParts {
	year: number;
	month: number | null;
}

/** Three-letter month labels, January first: the grid's cells and the display form. */
export const MONTH_SHORT_NAMES: readonly string[] = MONTH_NAMES.map((name) => name.slice(0, 3));

const VALUE_RE = /^(\d{4})(?:-(\d{1,2}))?$/;

// #endregion

// #region Value ↔ parts

/** Read a bound value. `""` and anything malformed read as `null`. */
export function parseMonthValue(value: string | null | undefined): MonthParts | null {
	const m = VALUE_RE.exec((value ?? "").trim());
	if (!m) return null;
	const year = Number(m[1]);
	if (m[2] === undefined) return { year, month: null };
	const month = Number(m[2]);
	return month >= 1 && month <= 12 ? { year, month } : null;
}

/** Write a bound value: `"2019-03"`, or `"2019"` when the month is unknown. */
export function toMonthValue(parts: MonthParts | null): string {
	if (!parts) return "";
	return parts.month === null ? String(parts.year) : `${parts.year}-${pad2(parts.month)}`;
}

/** The text a field shows for a value: `"Mar 2019"`, `"2019"`, or `""`. */
export function formatMonthValue(value: string | null | undefined): string {
	const parts = parseMonthValue(value);
	if (!parts) return "";
	return parts.month === null
		? String(parts.year)
		: `${MONTH_SHORT_NAMES[parts.month - 1]} ${parts.year}`;
}

// #endregion

// #region Typed entry

/** A month name, or a prefix of one at least three letters long ("mar", "sept", "December"). */
function monthFromName(word: string): number | null {
	const w = word.toLowerCase().replace(/\.$/, "");
	if (w.length < 3) return null;
	const i = MONTH_NAMES.findIndex((name) => name.toLowerCase().startsWith(w));
	return i >= 0 ? i + 1 : null;
}

function validMonth(n: number): number | null {
	return Number.isInteger(n) && n >= 1 && n <= 12 ? n : null;
}

/**
 * Read what a person typed into the field.
 *
 * Returns the parts it names, `null` for an empty field (a deliberate clear), and `undefined` when
 * the text is not a month yet, so the caller keeps the committed value rather than guessing.
 *
 * Accepted, case-insensitive, any run of spaces, commas, slashes, dots or hyphens between parts:
 * `Mar 2019` · `March 2019` · `2019 Mar` · `03/2019` · `3-2019` · `2019-03` · `2019/3` · `2019`.
 * The year is always four digits: a two-digit year is ambiguous, and a wrong century on a career
 * history is worse than asking for two more keystrokes.
 */
export function parseMonthText(text: string): MonthParts | null | undefined {
	const trimmed = text.trim();
	if (trimmed === "") return null;
	const tokens = trimmed.split(/[\s,./-]+/).filter((t) => t !== "");
	if (tokens.length === 1) {
		return /^\d{4}$/.test(tokens[0]) ? { year: Number(tokens[0]), month: null } : undefined;
	}
	if (tokens.length !== 2) return undefined;
	const yearAt = tokens.findIndex((t) => /^\d{4}$/.test(t));
	if (yearAt < 0) return undefined;
	const other = tokens[1 - yearAt];
	const month = /^\d{1,2}$/.test(other) ? validMonth(Number(other)) : monthFromName(other);
	return month === null ? undefined : { year: Number(tokens[yearAt]), month };
}

// #endregion

// #region Bounds

/** A resolved bound: a year and a month, never partial. */
export interface MonthBound {
	year: number;
	month: number;
}

/**
 * Resolve a `min`/`max` prop. A year on its own means its first month for a minimum and its last
 * for a maximum, so `max="2026"` still offers December 2026.
 */
export function resolveBound(value: string | undefined, edge: "min" | "max"): MonthBound | null {
	const parts = parseMonthValue(value);
	if (!parts) return null;
	return { year: parts.year, month: parts.month ?? (edge === "min" ? 1 : 12) };
}

/** `-1`, `0` or `1` comparing a year + month to a bound. */
function compareTo(year: number, month: number, bound: MonthBound): number {
	if (year !== bound.year) return year < bound.year ? -1 : 1;
	return month === bound.month ? 0 : month < bound.month ? -1 : 1;
}

/** Whether a month of a year falls inside the bounds (each inclusive, either may be absent). */
export function monthAllowed(
	year: number,
	month: number,
	min: MonthBound | null,
	max: MonthBound | null,
): boolean {
	if (min && compareTo(year, month, min) < 0) return false;
	if (max && compareTo(year, month, max) > 0) return false;
	return true;
}

/**
 * Pull a value inside the bounds. A month before the minimum lands on the minimum, one after the
 * maximum on the maximum, and a year on its own is held to the bounds' years without gaining a
 * month it never had.
 */
export function clampMonthParts(
	parts: MonthParts,
	min: MonthBound | null,
	max: MonthBound | null,
): MonthParts {
	if (parts.month === null) {
		let year = parts.year;
		if (min && year < min.year) year = min.year;
		if (max && year > max.year) year = max.year;
		return { year, month: null };
	}
	if (min && compareTo(parts.year, parts.month, min) < 0) return { ...min };
	if (max && compareTo(parts.year, parts.month, max) > 0) return { ...max };
	return parts;
}

/** The years a picker offers, oldest first: every year from the minimum's to the maximum's. */
export function yearsBetween(min: MonthBound, max: MonthBound): number[] {
	const from = Math.min(min.year, max.year);
	const to = Math.max(min.year, max.year);
	return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

// #endregion
