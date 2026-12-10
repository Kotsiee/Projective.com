/**
 * types — the shapes of a dictionary, derived from the canonical `en-GB.json` so the source
 * dictionary IS the type: adding a key there makes it a {@link TranslationKey}, removing one makes
 * every caller that still names it a type error.
 */
export type { LocaleCode } from "../core/locales.ts";

// #region Messages
/** A CLDR plural category (`Intl.PluralRules#select`). */
export type PluralCategory = Intl.LDMLPluralRule;

/**
 * A plural message: one form per CLDR category the language uses, `other` always. English needs
 * `one` + `other`; Arabic uses all six. A category the forms lack reads `other`.
 */
export type PluralForms =
	& { readonly other: string }
	& {
		readonly [C in Exclude<PluralCategory, "other">]?: string;
	};

/** A leaf of a dictionary: a plain message or a plural message. */
export type Message = string | PluralForms;

/** A dictionary, or one of its namespaces: messages and nested namespaces by key. */
export interface Messages {
	readonly [key: string]: Message | Messages;
}

/**
 * The canonical dictionary's exact shape, as `en-GB.json` declares it. A type query, not an import,
 * so nothing that only needs the keys bundles the dictionary.
 */
export type EnGbSchema = typeof import("../locales/en-GB.json", { with: { type: "json" }});
// #endregion

// #region Keys
/** `true` when `T` is a plural message: an object with `other` and nothing but CLDR categories. */
type IsPlural<T> = T extends { readonly other: string }
	? Exclude<keyof T, PluralCategory> extends never ? true : false
	: false;

/** Every dotted path to a leaf of `T`, plural messages being leaves. */
type LeafPaths<T, P extends string = ""> = {
	[K in keyof T & string]: T[K] extends string ? `${P}${K}`
		: IsPlural<T[K]> extends true ? `${P}${K}`
		: LeafPaths<T[K], `${P}${K}.`>;
}[keyof T & string];

/** Every dotted path to a plural leaf of `T`. */
type PluralPaths<T, P extends string = ""> = {
	[K in keyof T & string]: T[K] extends string ? never
		: IsPlural<T[K]> extends true ? `${P}${K}`
		: PluralPaths<T[K], `${P}${K}.`>;
}[keyof T & string];

/** Every key `t()` accepts: a dotted path to a message of `en-GB.json` (`"nav.home"`). */
export type TranslationKey = LeafPaths<EnGbSchema>;

/** The keys whose message is plural; `t()` requires a numeric `count` for them. */
export type PluralKey = PluralPaths<EnGbSchema>;
// #endregion

// #region Overlays
/**
 * A sparse overlay of `T`: any namespace or message may be absent, but a message present is whole —
 * a string stays a string, and a plural message carries its own language's forms (`other` required),
 * never a partial mix with another language's.
 */
export type DeepPartial<T> = T extends string ? string
	: IsPlural<T> extends true ? PluralForms
	: { readonly [K in keyof T]?: DeepPartial<T[K]> };

/** A non-canonical dictionary file: a sparse overlay of `en-GB.json`. */
export type Dictionary = DeepPartial<EnGbSchema>;
// #endregion

// #region Translation
/** Values for a message's `{name}` placeholders. A number is formatted in the viewer's locale. */
export type TranslationParams = Readonly<Record<string, string | number>>;

/**
 * The translate function. Placeholders are `{name}`; a plural key requires `count`, which also picks
 * the plural form.
 */
export interface Translate {
	<K extends TranslationKey>(
		key: K,
		...params: K extends PluralKey ? [params: TranslationParams & { readonly count: number }]
			: [params?: TranslationParams]
	): string;
}

/** The writing direction a document is laid out in. */
export type TextDirection = "ltr" | "rtl";
// #endregion
