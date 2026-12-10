/**
 * direction — the writing direction a document is laid out in, from the person's
 * `org.user_preferences.layout_direction` (`ltr` · `rtl` · `auto`) and their locale.
 *
 * The rule is `resolveLayoutDirection` / `localeDirection` in `@projective/types/org`, the one the
 * `pj.a11y` cookie and `_app.tsx`'s `<html dir>` already follow (Decisions #151, #156): an explicit
 * choice wins and is independent of language; `auto` takes the locale's script (`ar` → `rtl`). This
 * module only re-states it for dictionary locales, so there is still exactly one table of
 * right-to-left scripts. DESIGN_SYSTEM.md §A.6 is the layout contract the result drives.
 */
import {
	type LayoutDirection,
	localeDirection,
	resolveLayoutDirection,
} from "@projective/types/org";
import { type LocaleCode, SUPPORTED_LOCALES } from "./locales.ts";
import type { TextDirection } from "../types/mod.ts";

// #region Direction
/** The natural direction of a locale's script (`ar` → `rtl`, `en-GB` → `ltr`). */
export function directionOf(locale: string): TextDirection {
	return localeDirection(locale);
}

/**
 * The direction to lay a document out in. `layoutDirection` is the stored preference; anything that
 * is not `ltr`, `rtl` or `auto` (an absent row, a tampered cookie) reads as `auto`, which takes the
 * locale's own direction.
 */
export function resolveDirection(
	layoutDirection: LayoutDirection | string | null | undefined,
	locale: string,
): TextDirection {
	const choice: LayoutDirection =
		layoutDirection === "ltr" || layoutDirection === "rtl" || layoutDirection === "auto"
			? layoutDirection
			: "auto";
	return resolveLayoutDirection(choice, locale);
}

/** The dictionary locales written right to left (`["ar"]`). */
export const RTL_LOCALES: readonly LocaleCode[] = SUPPORTED_LOCALES.filter((locale) =>
	directionOf(locale) === "rtl"
);
// #endregion
