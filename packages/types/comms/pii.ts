/**
 * comms.pii — the protected phase's contact filter (PRODUCT_SPEC §Messaging 1.A; Decision #147), the
 * TypeScript twin of `comms.mask_pii` / `comms.fn_pii_categories` (00001300). The SQL is the authority:
 * its BEFORE triggers run on every insert path and cannot be bypassed. This twin serves the paths that
 * never reach it (the fixture store, the feedback form's instant check) and is the categoriser the
 * Tier 1 pre-filter (`pii-detect.ts`) refuses with, so the edge and the floor share one definition.
 *
 * ## One pipeline, two implementations
 *
 * 1. **Normalise** ({@link normalizePii}): NFKC; strip every format character (`\p{Cf}`: zero-width
 *    joiners, bidi marks, the soft hyphen); fold Arabic-Indic digits and the ideographic full stop; fold the vendored confusables
 *    subset ({@link CONFUSABLES_FROM} → {@link CONFUSABLES_TO}: Cyrillic, Greek and Latin lookalikes)
 *    inside any token that carries an ASCII letter, digit or `@`, so a Russian sentence keeps its
 *    letters while `pаypal.me` (a Cyrillic `а`) reads as `paypal.me`; then collapse `at` / `dot`
 *    spellings (`name at gmail dot com`, `name(at)gmail(dot)com`) into an address.
 * 2. **Categorise** ({@link PII_PASSES}), in order: emails, payment links, messaging and social links,
 *    a social handle named beside its platform, `$cashtags`, crypto addresses, IBANs (mod-97), card
 *    numbers (Luhn on 13–19 digits) and phone numbers (9–15 digits once separators are stripped, so an
 *    ISO date, a dotted IP, a budget range or an amount is not one). Each pass rewrites its matches to
 *    its placeholder ({@link PII_PLACEHOLDERS}), so a later pass never re-reads an earlier one's digits.
 * 3. **Answer**: text with no match comes back exactly as written; text with one comes back as the
 *    normalised text with every match replaced.
 *
 * Every pattern is ASCII and spelled out (`[A-Za-z]`, `[ \t\n\r\f\v]`), never a POSIX class, `\s`, `\w`
 * or `\b`, whose meaning moves with the database's locale or the engine's Unicode tables (SEC L9).
 * The patterns are written once below and copied into the migration character for character; the
 * shared corpus (`pii.fixtures.ts`), run here and against the database through the generated
 * `supabase/probes/pii_corpus.sql`, is what proves the two agree.
 */
import { z } from "zod";

// #region Categories
/** Every category the filter knows, in pass order (the order `categories` is reported in). */
export const PII_CATEGORIES = [
	"email",
	"payment_link",
	"contact_link",
	"social_handle",
	"handle",
	"crypto",
	"iban",
	"card",
	"phone",
] as const;

/** What a pass found. Mirrors the CHECKs on `ops.refusal_counts.category` and `community.feedback_ideas.pii_categories`. */
export const PiiCategorySchema = z.enum(PII_CATEGORIES);
export type PiiCategory = z.infer<typeof PiiCategorySchema>;

/** The text a masked match is replaced with, per category — the `[x hidden]` pattern. */
export const PII_PLACEHOLDERS: Record<PiiCategory, string> = {
	email: "[email hidden]",
	payment_link: "[link hidden]",
	contact_link: "[link hidden]",
	social_handle: "[handle hidden]",
	handle: "[handle hidden]",
	crypto: "[wallet hidden]",
	iban: "[iban hidden]",
	card: "[card hidden]",
	phone: "[phone hidden]",
};

/** What each category is, in the plain words a refusal names it with (plural, lower case). */
export const PII_CATEGORY_NOUNS: Record<PiiCategory, string> = {
	email: "email addresses",
	payment_link: "payment links",
	contact_link: "links to messaging apps, social media, booking pages or other marketplaces",
	social_handle: "social media handles",
	handle: "payment handles",
	crypto: "crypto wallet addresses",
	iban: "bank account numbers",
	card: "card numbers",
	phone: "phone numbers",
};

/** The field error a Tier 1 refusal carries on the message text (`errors.text`). */
export const PII_REFUSAL_ERROR = "contact_details";

/**
 * The sentence a Tier 1 refusal answers with, naming every category in plain words: "Phone numbers
 * and email addresses can't be shared until the project is complete."
 */
export function piiRefusalMessage(categories: readonly PiiCategory[]): string {
	const nouns = [...new Set(categories.map((c) => PII_CATEGORY_NOUNS[c]))];
	if (nouns.length === 0) return "Contact details can't be shared until the project is complete.";
	const list = nouns.length === 1
		? nouns[0]
		: `${nouns.slice(0, -1).join(", ")} and ${nouns[nouns.length - 1]}`;
	return `${list[0].toUpperCase()}${list.slice(1)} can't be shared until the project is complete.`;
}

/** The masked text and the categories that fired, in pass order. */
export interface PiiMaskResult {
	masked: string;
	categories: PiiCategory[];
}
// #endregion

// #region Vocabularies
/**
 * Off-platform payment services, matched as a domain's own label on any suffix (`paypal.me`,
 * `paypal.co.uk`, `www.paypal.com`). The bare word never matches: only a link shape does (#147 (e)).
 */
export const PAYMENT_HOST_NAMES = [
	"buymeacoffee",
	"transferwise",
	"zellepay",
	"payoneer",
	"cashapp",
	"gumroad",
	"patreon",
	"revolut",
	"paypal",
	"skrill",
	"ko-fi",
	"venmo",
	"zelle",
	"monzo",
	"kofi",
] as const;

/** Payment hosts matched as a whole registrable domain, where the label alone is a common word. */
export const PAYMENT_HOST_DOMAINS = ["cash.app", "cash.me", "wise.com"] as const;

/**
 * Messaging, social and booking services and other freelance marketplaces: a link to one moves the
 * conversation, or the transaction, off the platform. P2a refuses a public structured link to any of
 * them (Decision #622 (A)), reading this same list.
 */
export const CONTACT_HOST_NAMES = [
	"peopleperhour",
	"instagram",
	"messenger",
	"whatsapp",
	"telegram",
	"facebook",
	"linkedin",
	"snapchat",
	"calendly",
	"discord",
	"twitter",
	"wechat",
	"tiktok",
	"signal",
	"fiverr",
	"upwork",
	"toptal",
	"skype",
	"viber",
] as const;

/** Messaging and social hosts matched as a whole registrable domain (short links, one-letter names). */
export const CONTACT_HOST_DOMAINS = [
	"freelancer.com",
	"threads.net",
	"guru.com",
	"cal.com",
	"wa.link",
	"line.me",
	"wa.me",
	"fb.me",
	"ig.me",
	"t.me",
	"m.me",
	"x.com",
] as const;

/** Platform names an `@handle` is offered beside ("@hannah on instagram", "my ig is @hannah"). */
export const SOCIAL_PLATFORM_WORDS = [
	"instagram",
	"snapchat",
	"whatsapp",
	"telegram",
	"linkedin",
	"facebook",
	"discord",
	"twitter",
	"threads",
	"cashapp",
	"revolut",
	"tiktok",
	"signal",
	"wechat",
	"paypal",
	"insta",
	"skype",
	"venmo",
	"zelle",
	"viber",
	"ko-fi",
	"kofi",
	"snap",
	"ig",
	"tg",
	"fb",
] as const;

/** Top-level domains a spelled-out address may end in (`… dot com`). */
export const SPELLED_TLDS = [
	"info",
	"biz",
	"com",
	"net",
	"org",
	"edu",
	"gov",
	"app",
	"dev",
	"xyz",
	"io",
	"co",
	"me",
	"uk",
	"us",
	"ca",
	"au",
	"de",
	"fr",
	"es",
	"it",
	"nl",
	"in",
	"pk",
	"ae",
	"ru",
	"ai",
] as const;

/** Mail providers an address may be half-spelled with (`name at gmail.com`). */
export const MAIL_PROVIDERS = [
	"googlemail",
	"protonmail",
	"hotmail",
	"outlook",
	"yandex",
	"icloud",
	"proton",
	"gmail",
	"yahoo",
	"zoho",
	"aol",
	"gmx",
] as const;

/** A regex alternation of literal words, dots escaped. */
function alternation(words: readonly string[]): string {
	return words.map((w) => w.replaceAll(".", "\\.")).join("|");
}
// #endregion

// #region Normalisation
/**
 * The format characters (`\p{Cf}`) as inclusive code-point ranges: what `comms.fn_pii_normalize`
 * strips. A unit test holds this list to the engine's own `\p{Cf}`; the migration spells the same
 * ranges as one bracket expression.
 */
export const CF_RANGES: readonly (readonly [number, number])[] = [
	[0x00ad, 0x00ad],
	[0x0600, 0x0605],
	[0x061c, 0x061c],
	[0x06dd, 0x06dd],
	[0x070f, 0x070f],
	[0x0890, 0x0891],
	[0x08e2, 0x08e2],
	[0x180e, 0x180e],
	[0x200b, 0x200f],
	[0x202a, 0x202e],
	[0x2060, 0x2064],
	[0x2066, 0x206f],
	[0xfeff, 0xfeff],
	[0xfff9, 0xfffb],
	[0x110bd, 0x110bd],
	[0x110cd, 0x110cd],
	[0x13430, 0x1343f],
	[0x1bca0, 0x1bca3],
	[0x1d173, 0x1d17a],
	[0xe0001, 0xe0001],
	[0xe0020, 0xe007f],
];

/**
 * Folded everywhere, in every token: Arabic-Indic and Extended Arabic-Indic digits, and the ideographic
 * full stop a URL parser reads as a dot (`paypal。com`; NFKC has already turned the half-width one
 * into it).
 */
export const FOLD_FROM = "٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹。";
/** The ASCII character each {@link FOLD_FROM} character folds to. */
export const FOLD_TO = "01234567890123456789.";

/**
 * The vendored confusables subset (Unicode `confusables.txt`, the Cyrillic, Greek and Latin letters
 * that render as an ASCII letter), one character for one, so the SQL twin is a `translate`.
 */
export const CONFUSABLES_FROM = "аеорсухѕіјԁӏԛԝһАВЕКМНОРСТХЅІЈҮԚԜαονρυιϳΑΒΕΖΗΙΚΜΝΟΡΤΥΧıɑɡɩ";
/** The ASCII letter each {@link CONFUSABLES_FROM} character folds to. */
export const CONFUSABLES_TO = "aeopcyxsijdlqwhABEKMHOPCTXSIJYQWaovpuijABEZHIKMNOPTYXiagi";

const WS = "[ \\t\\n\\r\\f\\v]";
const NOT_WS = "[^ \\t\\n\\r\\f\\v]";
const H = "[ \\t]";
const LOCAL = "[A-Za-z0-9._%+-]";
const LABEL = "[A-Za-z0-9-]";
const WORD_END = "(?![A-Za-z0-9_])";
const TLD = `(${alternation(SPELLED_TLDS)})`;

/**
 * The `at` / `dot` spellings that collapse into an address, in order, each a case-insensitive
 * pattern and its replacement (`$n` here, `\n` in SQL). A bracketed `(at)` / `[dot]` always
 * collapses; a spaced `at` only beside a spelled `dot` or a known mail provider, so "the build is at
 * staging.example.com" stays a sentence.
 */
export const PII_SPELLINGS: readonly { pattern: string; replacement: string }[] = [
	{ pattern: `${WS}*[(\\[{]${WS}*at${WS}*[)\\]}]${WS}*`, replacement: "@" },
	{ pattern: `${WS}*[(\\[{]${WS}*dot${WS}*[)\\]}]${WS}*`, replacement: "." },
	{ pattern: `(${LOCAL})${H}+@${H}+([A-Za-z0-9])`, replacement: "$1@$2" },
	{
		pattern:
			`(${LOCAL}+)${H}+at${H}+(${LABEL}+)${H}+dot${H}+(${LABEL}+)${H}+dot${H}+${TLD}${WORD_END}`,
		replacement: "$1@$2.$3.$4",
	},
	{
		pattern: `(${LOCAL}+)${H}+at${H}+(${LABEL}+)${H}+dot${H}+${TLD}${WORD_END}`,
		replacement: "$1@$2.$3",
	},
	{
		pattern: `(${LOCAL}+)${H}+at${H}+((${
			alternation(MAIL_PROVIDERS)
		})\\.[A-Za-z]{2,}(\\.[A-Za-z]{2,})?)${WORD_END}`,
		replacement: "$1@$2",
	},
	{
		pattern: `@(${LABEL}+)${H}+dot${H}+(${LABEL}+)${H}+dot${H}+${TLD}${WORD_END}`,
		replacement: "@$1.$2.$3",
	},
	{ pattern: `@(${LABEL}+)${H}+dot${H}+${TLD}${WORD_END}`, replacement: "@$1.$2" },
];

/** A token that may be a contact detail: it carries an ASCII letter, an ASCII digit or an `@`. */
const FOLDABLE_TOKEN = /[A-Za-z0-9@]/;
const TOKENS = /[ \t\n\r\f\v]+|[^ \t\n\r\f\v]+/g;
const FORMAT_CHARS = /\p{Cf}/gu;
const SPELLINGS = PII_SPELLINGS.map((s) => ({ ...s, regex: new RegExp(s.pattern, "gi") }));

/** A one-for-one character map, the table of SQL's `translate()`. */
function charMap(from: string, to: string): Map<string, string> {
	const f = [...from];
	const t = [...to];
	return new Map(f.map((ch, i) => [ch, t[i]]));
}

const ALWAYS_FOLD = charMap(FOLD_FROM, FOLD_TO);
const CONFUSABLE_FOLD = charMap(CONFUSABLES_FROM, CONFUSABLES_TO);

/** SQL's `translate(text, from, to)`, over a {@link charMap}. */
function translate(text: string, map: Map<string, string>): string {
	let out = "";
	for (const ch of text) out += map.get(ch) ?? ch;
	return out;
}

/** The text the categories are read from — {@link normalizePii}'s steps, in the SQL's order. */
export function normalizePii(text: string): string {
	let v = translate(text.normalize("NFKC").replace(FORMAT_CHARS, ""), ALWAYS_FOLD);
	v = (v.match(TOKENS) ?? []).map((token) =>
		FOLDABLE_TOKEN.test(token) ? translate(token, CONFUSABLE_FOLD) : token
	).join("");
	for (const spelling of SPELLINGS) v = v.replace(spelling.regex, spelling.replacement);
	return v;
}
// #endregion

// #region Validators
/** A match's part that is the contact detail: `[offset, length]` inside it, or null for none. */
export type PiiSpan = readonly [number, number] | null;

/** The Luhn checksum over a digit string. */
export function luhnValid(digits: string): boolean {
	let sum = 0;
	for (let i = 0; i < digits.length; i++) {
		let d = digits.charCodeAt(digits.length - 1 - i) - 48;
		if (i % 2 === 1) {
			d *= 2;
			if (d > 9) d -= 9;
		}
		sum += d;
	}
	return sum % 10 === 0;
}

/** ISO 13616's mod-97 check over a compact, upper-case IBAN. */
export function ibanValid(compact: string): boolean {
	if (compact.length < 15 || compact.length > 34) return false;
	const rearranged = compact.slice(4) + compact.slice(0, 4);
	let rest = 0;
	for (const ch of rearranged) {
		const code = ch.charCodeAt(0);
		const value = code >= 65 ? String(code - 55) : ch;
		for (const digit of value) rest = (rest * 10 + digit.charCodeAt(0) - 48) % 97;
	}
	return rest === 1;
}

/**
 * The longest run of leading groups (split at `separator`) whose characters, joined, pass `valid`.
 * A card or an IBAN written beside more digits or capitals ("… 1111 12/28") is still found.
 */
function longestValidPrefix(
	match: string,
	separator: RegExp,
	valid: (compact: string) => boolean,
): PiiSpan {
	const groups = match.split(separator);
	for (let k = groups.length; k >= 1; k--) {
		const compact = groups.slice(0, k).join("");
		if (!valid(compact)) continue;
		let end = 0;
		let seen = 0;
		while (seen < compact.length) {
			if (!separator.test(match[end])) seen++;
			end++;
		}
		return [0, end];
	}
	return null;
}

const DATE_SEGMENT =
	/^([0-9]{4}[./-][0-9]{1,2}[./-][0-9]{1,2}|[0-9]{1,2}[./-][0-9]{1,2}[./-][0-9]{2,4})$/;
const NOT_A_PHONE =
	/^([0-9]{1,3}(\.[0-9]{1,3}){3}|[0-9]+\.[0-9]{2}|[1-9][0-9]{2,6} ?- ?[1-9][0-9]{2,6})$/;

/**
 * The phone number inside a digit run: the run without a date written at either end ("2026-10-29
 * 14" is a date and an hour), refused when what is left is a dotted IP, an amount or a range
 * ("15000-20000"), and kept when it holds 9 to 15 digits (E.164's ceiling).
 */
function phoneSpan(match: string): PiiSpan {
	const segments = [...match.matchAll(/[^ ]+/g)].map((m) => ({ text: m[0], at: m.index ?? 0 }));
	let first = 0;
	let last = segments.length - 1;
	while (first <= last && DATE_SEGMENT.test(segments[first].text)) first++;
	while (last >= first && DATE_SEGMENT.test(segments[last].text)) last--;
	if (first > last) return null;
	const start = segments[first].at;
	const end = segments[last].at + segments[last].text.length;
	const core = match.slice(start, end);
	if (NOT_A_PHONE.test(core)) return null;
	const digits = core.replace(/[^0-9]/g, "").length;
	return digits >= 9 && digits <= 15 ? [start, end - start] : null;
}

/** Each validating pass's check, named as `comms.fn_pii_span` names it. */
const VALIDATORS: Record<string, (match: string) => PiiSpan> = {
	base58: (m) => /[0-9]/.test(m) && /[A-Za-z]/.test(m.slice(1)) ? [0, m.length] : null,
	iban: (m) => longestValidPrefix(m, / /, ibanValid),
	card: (m) =>
		longestValidPrefix(m, /[ -]/, (c) => c.length >= 13 && c.length <= 19 && luhnValid(c)),
	phone: phoneSpan,
};
// #endregion

// #region Passes
/** One pass: a case-sensitive or case-insensitive pattern, and the check a match must pass (if any). */
export interface PiiPass {
	category: PiiCategory;
	pattern: string;
	/** Case-insensitive (`'i'` in SQL). */
	insensitive: boolean;
	/** The validator a match must pass, by `comms.fn_pii_span`'s name; null masks every match. */
	check: "base58" | "iban" | "card" | "phone" | null;
}

/** A link to a listed host: any subdomain, the host by its own label on any suffix or as a whole domain, and its path. */
function hostPattern(names: readonly string[], domains: readonly string[]): string {
	return `(?<![A-Za-z0-9.-])(https?://)?(${LABEL}+\\.)*((${
		alternation(names)
	})(\\.${LABEL}+)*\\.[A-Za-z]{2,}|(${alternation(domains)}))(?![A-Za-z0-9-])([/?#]${NOT_WS}*)?`;
}

const HANDLE = "@[A-Za-z0-9_]([A-Za-z0-9_.]{0,28}[A-Za-z0-9_])?";
const PLATFORM = `(${alternation(SOCIAL_PLATFORM_WORDS)})`;

/** Every pass, in order. Copied character for character into `comms.fn_pii_scan` (00001300). */
export const PII_PASSES: readonly PiiPass[] = [
	{
		category: "email",
		pattern: `${LOCAL}+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}`,
		insensitive: false,
		check: null,
	},
	{
		category: "payment_link",
		pattern: hostPattern(PAYMENT_HOST_NAMES, PAYMENT_HOST_DOMAINS),
		insensitive: true,
		check: null,
	},
	{
		category: "contact_link",
		pattern: hostPattern(CONTACT_HOST_NAMES, CONTACT_HOST_DOMAINS),
		insensitive: true,
		check: null,
	},
	{
		category: "social_handle",
		pattern: `(?<![A-Za-z0-9_])${HANDLE}${H}+(on|via|at|in)${H}+${PLATFORM}${WORD_END}`,
		insensitive: true,
		check: null,
	},
	{
		category: "social_handle",
		pattern:
			`(?<![A-Za-z0-9_])${PLATFORM}${H}*((handle|account|username|user|name|id)${H}*)?([:=-]|is)?${H}*${HANDLE}`,
		insensitive: true,
		check: null,
	},
	{ category: "handle", pattern: "\\$[A-Za-z][A-Za-z0-9_]{1,}", insensitive: false, check: null },
	{
		category: "crypto",
		pattern: "(?<![A-Za-z0-9])0x[0-9A-Fa-f]{40}(?![A-Za-z0-9])",
		insensitive: false,
		check: null,
	},
	{
		category: "crypto",
		pattern: "(?<![A-Za-z0-9])(bc1|ltc1)[ac-hj-np-z02-9]{11,71}(?![A-Za-z0-9])",
		insensitive: false,
		check: null,
	},
	{
		category: "crypto",
		pattern: "(?<![A-Za-z0-9])[13LMT][1-9A-HJ-NP-Za-km-z]{25,34}(?![A-Za-z0-9])",
		insensitive: false,
		check: "base58",
	},
	{
		category: "iban",
		pattern: "(?<![A-Za-z0-9])[A-Z]{2}[0-9]{2}( ?[A-Z0-9]){11,30}(?![A-Za-z0-9])",
		insensitive: false,
		check: "iban",
	},
	{
		category: "card",
		pattern: "(?<![0-9])[0-9]([ -]?[0-9]){12,18}(?![0-9])",
		insensitive: false,
		check: "card",
	},
	{
		category: "phone",
		pattern: "[+(]?[0-9][0-9 ()./_-]*[0-9]",
		insensitive: false,
		check: "phone",
	},
];

const COMPILED = PII_PASSES.map((pass) => ({
	...pass,
	regex: new RegExp(pass.pattern, pass.insensitive ? "gi" : "g"),
}));

/** Apply one pass: every match (or every match its check keeps) becomes the placeholder. */
function applyPass(text: string, pass: (typeof COMPILED)[number]): string {
	const placeholder = PII_PLACEHOLDERS[pass.category];
	pass.regex.lastIndex = 0;
	if (pass.check === null) return text.replace(pass.regex, placeholder);
	const validate = VALIDATORS[pass.check];
	let out = "";
	let cursor = 0;
	for (const match of text.matchAll(pass.regex)) {
		const span = validate(match[0]);
		if (!span) continue;
		const start = (match.index ?? 0) + span[0];
		out += text.slice(cursor, start) + placeholder;
		cursor = start + span[1];
	}
	return out + text.slice(cursor);
}
// #endregion

// #region Masking
/** Normalise, then run every pass; the categories that fired, in pass order, each once. */
function scan(text: string): PiiMaskResult {
	if (text === "") return { masked: text, categories: [] };
	let v = normalizePii(text);
	const categories: PiiCategory[] = [];
	for (const pass of COMPILED) {
		const next = applyPass(v, pass);
		if (next === v) continue;
		v = next;
		if (!categories.includes(pass.category)) categories.push(pass.category);
	}
	return { masked: categories.length > 0 ? v : text, categories };
}

/**
 * Mask every contact detail the protected phase forbids — `comms.mask_pii` in TypeScript. Text with
 * none comes back exactly as written; text with some comes back normalised, each match replaced.
 */
export function maskPii(text: string): PiiMaskResult {
	return scan(text);
}

/** The categories {@link maskPii} would hide — `comms.fn_pii_categories` in TypeScript. */
export function piiCategories(text: string): PiiCategory[] {
	return scan(text).categories;
}

/** Whether {@link maskPii} would change this text — the feedback form's instant check. */
export function containsPii(text: string): boolean {
	return scan(text).categories.length > 0;
}
// #endregion
