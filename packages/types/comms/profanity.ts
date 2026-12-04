/**
 * comms.profanity — the pre-engagement profanity mask (Decision #683; PRODUCT_SPEC §Messaging 1.C),
 * the TypeScript twin of `comms.mask_profanity` (00001300). The SQL is the authority: the message
 * triggers run it on every insert and edit while a conversation is pre-engagement
 * (`comms.fn_is_pre_engagement`). This twin serves the send door, which masks before it stores
 * (`send-screen.ts#maskSendProfanity`), and the corpus that holds the two to one answer
 * (`supabase/probes/pii_corpus.sql`). {@link maskProfanityMatches} masks the words a hosted detector
 * found, which reach slang and other languages the list does not.
 *
 * A message is never refused for its words, only masked: the first character of a word stays as
 * written and the rest become asterisks (`Fucking` → `F******`), so the sentence keeps its shape and
 * its punctuation. Masked words are whole tokens, never parts of one, so "Scunthorpe", "assess",
 * "cocktail" and "shiitake" pass.
 *
 * ## One algorithm, two implementations
 *
 * 1. **Tokens**: every run of ASCII letters, digits and the leet symbols `@ $ ! |`
 *    ({@link PROFANITY_TOKEN}), without its trailing `!` / `|` ("fuck!!" is the word `fuck`).
 * 2. **Fold**: lower case; the leet symbols and digits to letters ({@link LEET_FROM} → {@link LEET_TO}:
 *    `sh1t`, `$hit`, `@sshole`, `w4nker`); then every run of one letter to one (`fuuuck` → `fuck`,
 *    and `bollocks` → `bolocks`, which is why {@link PROFANITY_WORDS} are written collapsed).
 * 3. **Match**: the folded token against {@link PROFANITY_WORDS}, anchored at both ends.
 *
 * ASCII only, like the contact filter (SEC L9): a lookalike letter from another script is left to a
 * report. Slurs are not on the list; a slur aimed at someone is harassment, which is reported
 * (Decision #635), not masked.
 */

// #region Vocabulary
/**
 * The masked words, each a regex over the FOLDED token (lower case, leet folded, letter runs
 * collapsed): a stem and the endings it takes. Copied character for character into
 * `comms.mask_profanity`.
 */
export const PROFANITY_WORDS = [
	"(mother|cluster)?fuck(a|ah|as|ed|er|ers|es|face|faces|head|heads|in|ing|ings|of|s|tard|tards|wit|wits|y)?",
	"(fuk|fck|fcuk|fvck|phuck)(ed|er|ers|in|ing|s)?",
	"shit(e|s|ed|er|ers|ing|y|head|heads|hole|holes|face|bag|show)?",
	"(bul|horse|dip|chicken)shit(s)?",
	"wank(er|ers|ing|ed|s|y|stain)?",
	"cunt(s|y)?",
	"twat(s)?",
	"bolocks",
	"bastard(s)?",
	"bitch(es|ing|y)?",
	"dickhead(s)?",
	"cocksucker(s)?",
	"(as|arse)hole(s)?",
	"(dumb|jack|smart)as",
	"belend(s)?",
	"knobhead(s)?",
	"toser(s)?",
	"slut(s)?",
	"whore(s)?",
] as const;

/** A token: ASCII letters, digits and the leet symbols. */
export const PROFANITY_TOKEN = "[A-Za-z0-9@$!|]+";

/** The leet characters, in order, and the letter each folds to (one for one, SQL's `translate`). */
export const LEET_FROM = "@431!|0$57";
/** The letter each {@link LEET_FROM} character folds to. */
export const LEET_TO = "aaeiiiosst";
// #endregion

// #region Masking
const TOKEN = new RegExp(PROFANITY_TOKEN, "g");
const WORD = new RegExp(`^(${PROFANITY_WORDS.join("|")})$`);
const TRAILING = /[!|]+$/;
const RUNS = /([a-z])\1+/g;
const LEET = new Map([...LEET_FROM].map((ch, i) => [ch, LEET_TO[i]]));

/** The folded form a token is matched in: lower case, leet folded, letter runs collapsed. */
export function foldProfanity(token: string): string {
	let out = "";
	for (const ch of token.toLowerCase()) out += LEET.get(ch) ?? ch;
	return out.replace(RUNS, "$1");
}

/** The masked text and how many words were masked. */
export interface ProfanityMaskResult {
	masked: string;
	words: number;
}

/**
 * Mask every listed word: its first character as written, the rest `*`. Text with none comes back
 * exactly as written. A masked text masks to itself, as the triggers need on an edit.
 */
export function maskProfanity(text: string): ProfanityMaskResult {
	let words = 0;
	const masked = text.replace(TOKEN, (token) => {
		const core = token.replace(TRAILING, "");
		if (core === "" || !WORD.test(foldProfanity(core))) return token;
		words++;
		return core[0] + "*".repeat(core.length - 1) + token.slice(core.length);
	});
	return { masked: words > 0 ? masked : text, words };
}

/** Whether {@link maskProfanity} would change this text. */
export function containsProfanity(text: string): boolean {
	return maskProfanity(text).words > 0;
}
// #endregion

// #region Another detector's matches
/** A word another detector (Sightengine's rules mode, at the send door) found, as it reported it. */
export interface ProfanityMatch {
	/** Where the match starts, as reported. */
	start: number;
	/** Where it ends, as reported; inclusive or exclusive, both are read the same way. */
	end: number;
	/** The text it matched, as reported; looked for first, the offsets are the fallback. */
	match?: string;
}

/** A word in any script: letters, combining marks, digits and the leet symbols. */
const UNICODE_TOKEN = /[\p{L}\p{M}\p{N}@$!|]+/gu;

/** Where a reported match sits in `text`, as a half-open code-unit range, or `null` for none. */
function placeMatch(text: string, match: ProfanityMatch): [number, number] | null {
	const wanted = match.match?.trim().toLowerCase();
	const hay = text.toLowerCase();
	if (wanted && hay.length === text.length) {
		let best = -1;
		for (let at = hay.indexOf(wanted); at >= 0; at = hay.indexOf(wanted, at + 1)) {
			if (best < 0 || Math.abs(at - match.start) < Math.abs(best - match.start)) best = at;
		}
		if (best >= 0) return [best, best + wanted.length];
	}
	if (!Number.isInteger(match.start) || match.start < 0 || match.start >= text.length) return null;
	return [match.start, Math.min(text.length, Math.max(match.end, match.start + 1))];
}

/**
 * Mask every word another detector's matches touch, as {@link maskProfanity} masks a listed one: the
 * first character as written, every other character `*`, a trailing `!` or `|` kept. Each match is
 * placed by its reported text (the occurrence nearest its reported start) and, when that text is not in
 * the message, by its offsets. Any word overlapping the place is masked whole, so a span that is off by
 * one, or ends inclusively, still masks its word and nothing beside it. The code-point length never
 * changes, so a Delta can be respelt over the result. Text with no usable match comes back as written.
 */
export function maskProfanityMatches(
	text: string,
	matches: readonly ProfanityMatch[],
): ProfanityMaskResult {
	const ranges = matches.map((m) => placeMatch(text, m)).filter((r) => r !== null);
	if (ranges.length === 0) return { masked: text, words: 0 };
	let words = 0;
	const masked = text.replace(UNICODE_TOKEN, (token: string, offset: number) => {
		const core = token.replace(TRAILING, "");
		const chars = [...core];
		if (chars.length < 2) return token;
		const end = offset + core.length;
		if (!ranges.some(([start, stop]) => offset < stop && start < end)) return token;
		words++;
		return chars[0] + "*".repeat(chars.length - 1) + token.slice(core.length);
	});
	return { masked: words > 0 ? masked : text, words };
}
// #endregion
