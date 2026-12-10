/**
 * catalog — resolves a dictionary locale into the messages it reads: its own sparse dictionary over
 * each ancestor's, over the complete `en-GB`, deep-merged in fallback-chain order.
 *
 * `en-GB` is the schema. A merged catalog has exactly its keys: a key another dictionary adds is
 * ignored (and reported by `deno task i18n:audit`), and a value whose kind disagrees with en-GB's (a
 * string where en-GB has plural forms, or the reverse) is skipped so the next link in the chain
 * answers. A message is replaced whole, never merged: plural forms are one language's, and taking
 * `one` from French and `other` from English would write neither.
 */
import { BASE_LOCALE, fallbackChain, languageOf, type LocaleCode } from "./locales.ts";
import type { Message, Messages, PluralCategory, PluralForms } from "../types/mod.ts";

// #region Shapes
/** Every CLDR plural category, in CLDR's order. */
export const PLURAL_CATEGORIES: readonly PluralCategory[] = [
	"zero",
	"one",
	"two",
	"few",
	"many",
	"other",
];

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Whether a value is a plural message: string forms keyed by CLDR categories, `other` included. */
export function isPluralForms(value: unknown): value is PluralForms {
	if (!isRecord(value) || typeof value.other !== "string") return false;
	return Object.entries(value).every(([key, form]) =>
		(PLURAL_CATEGORIES as readonly string[]).includes(key) && typeof form === "string"
	);
}

/** Whether a value is a message (a string or plural forms) rather than a namespace. */
export function isMessage(value: unknown): value is Message {
	return typeof value === "string" || isPluralForms(value);
}

function sameKind(candidate: unknown, base: Message): candidate is Message {
	return typeof base === "string" ? typeof candidate === "string" : isPluralForms(candidate);
}

function namespaceOf(value: unknown, key: string): Messages | undefined {
	if (!isRecord(value)) return undefined;
	const child = value[key];
	return isRecord(child) && !isPluralForms(child) ? child as Messages : undefined;
}

function messageOf(value: unknown, key: string): unknown {
	return isRecord(value) ? value[key] : undefined;
}
// #endregion

// #region Deep merge
/** Reports which layer answered a message: its index in `layers`, or `-1` for the base. */
type OnMessage = (path: string, layer: number, message: Message) => void;

function mergeLayers(
	base: Messages,
	layers: readonly (Messages | undefined)[],
	onMessage: OnMessage | undefined,
	prefix: string,
): Messages {
	const merged: Record<string, Message | Messages> = {};
	for (const [key, baseValue] of Object.entries(base)) {
		const path = prefix ? `${prefix}.${key}` : key;
		if (isMessage(baseValue)) {
			let layer = layers.length - 1;
			while (layer >= 0 && !sameKind(messageOf(layers[layer], key), baseValue)) layer--;
			const message = layer >= 0 ? messageOf(layers[layer], key) as Message : baseValue;
			onMessage?.(path, layer, message);
			merged[key] = message;
		} else {
			const children = layers.map((layer) => namespaceOf(layer, key));
			merged[key] = mergeLayers(baseValue, children, onMessage, path);
		}
	}
	return merged;
}

/**
 * Deep-merge overlays over a complete base. Later overlays win. Namespaces merge key by key; a
 * message is replaced whole by the last overlay holding the same kind of message; keys the base lacks
 * are dropped. Pure: neither input is changed.
 */
export function deepMergeMessages(
	base: Messages,
	...overlays: readonly (Messages | undefined)[]
): Messages {
	return mergeLayers(base, overlays, undefined, "");
}
// #endregion

// #region Catalog
/** The dictionaries a catalog is resolved from: `en-GB` complete, any other locale sparse. */
export type DictionarySources =
	& { readonly [BASE_LOCALE]: Messages }
	& Readonly<Partial<Record<LocaleCode, Messages>>>;

/**
 * A resolved, serialisable catalog: everything a translator needs, and what the server hands the
 * client so an island translates with the same messages the page was rendered with.
 */
export interface Catalog {
	/** The dictionary locale this catalog is for. */
	readonly locale: LocaleCode;
	/** The dictionaries it was merged from, most specific first (`["fr-CA", "fr-FR", "en-GB"]`). */
	readonly chain: readonly LocaleCode[];
	/** Every message of `en-GB.json`, each from the most specific dictionary that has it. */
	readonly messages: Messages;
	/**
	 * The plural messages borrowed from another LANGUAGE's dictionary, by key, with the locale whose
	 * plural rules choose their form. A French page showing an untranslated English plural must pick
	 * the English form with English rules: French rules call 0 `one`, which would print "0 item".
	 */
	readonly pluralSources: Readonly<Record<string, LocaleCode>>;
}

/**
 * Resolve a dictionary locale into its catalog by deep-merging its fallback chain over `en-GB`. A
 * dictionary absent from `sources` is skipped, so a locale with no file yet reads its parent.
 */
export function resolveCatalog(locale: LocaleCode, sources: DictionarySources): Catalog {
	const chain = fallbackChain(locale);
	const overlays = chain.slice(0, -1).reverse();
	const language = languageOf(locale);
	const pluralSources: Record<string, LocaleCode> = {};
	const messages = mergeLayers(
		sources[BASE_LOCALE],
		overlays.map((code) => sources[code]),
		(path, layer, message) => {
			if (typeof message === "string") return;
			const origin = layer >= 0 ? overlays[layer] : BASE_LOCALE;
			if (languageOf(origin) !== language) pluralSources[path] = origin;
		},
		"",
	);
	return { locale, chain, messages, pluralSources };
}

/** Every dotted key of a dictionary's messages, in document order. */
export function messageKeys(messages: unknown, prefix = ""): string[] {
	if (!isRecord(messages)) return [];
	return Object.entries(messages).flatMap(([key, value]) => {
		const path = prefix ? `${prefix}.${key}` : key;
		return isMessage(value) ? [path] : messageKeys(value, path);
	});
}

/** The message at a dotted key, or `undefined` when the key names no message. */
export function lookupMessage(messages: Messages, key: string): Message | undefined {
	let at: unknown = messages;
	for (const part of key.split(".")) {
		if (!isRecord(at) || isPluralForms(at)) return undefined;
		at = at[part];
	}
	return isMessage(at) ? at : undefined;
}
// #endregion
