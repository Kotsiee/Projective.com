/**
 * Explore — an article card's excerpt, without the title it repeats (Decision #669).
 *
 * Editorial summaries are often written as "<title> — <standfirst>", and the seed generates exactly
 * that shape. On a card the title sits one line above the summary, so the reader met the same words
 * twice before reaching anything new. This strips a leading copy of the title (case- and
 * whitespace-insensitive), then the separator that joined them, and capitalises what is left.
 *
 * A summary that is nothing but its title comes back empty, and the card omits the line. A summary
 * that does not open with its title comes back trimmed and otherwise untouched.
 */

/** The joiners a summary uses between a repeated title and its standfirst. */
const LEADING_JOINERS = /^[\s—–\-:.,;|·]+/u;

/**
 * The summary with any leading repeat of `title` removed.
 *
 * Matching walks both strings together, comparing letters case-insensitively and treating any run of
 * whitespace in either as one space, so "How  to Scope" still matches "how to scope".
 */
export function distinctExcerpt(title: string, summary: string): string {
	const text = summary.trim();
	const head = title.trim();
	if (!head) return text;

	const end = matchedPrefix(head, text);
	if (end === null) return text;

	const rest = text.slice(end).replace(LEADING_JOINERS, "").trim();
	if (!rest) return "";
	return rest.charAt(0).toLocaleUpperCase() + rest.slice(1);
}

/** Where `text` stops repeating `head`, or `null` when it does not open with it. */
function matchedPrefix(head: string, text: string): number | null {
	let i = 0;
	let j = 0;
	while (i < head.length) {
		if (j >= text.length) return null;
		const a = head[i];
		const b = text[j];
		if (/\s/.test(a)) {
			if (!/\s/.test(b)) return null;
			while (i < head.length && /\s/.test(head[i])) i++;
			while (j < text.length && /\s/.test(text[j])) j++;
			continue;
		}
		if (a.toLocaleLowerCase() !== b.toLocaleLowerCase()) return null;
		i++;
		j++;
	}
	// A whole-word repeat only: "Pricing" must not eat the front of "Pricingly explained".
	if (
		j < text.length && /[\p{L}\p{N}]/u.test(text[j]) && /[\p{L}\p{N}]/u.test(head[head.length - 1])
	) {
		return null;
	}
	return j;
}
