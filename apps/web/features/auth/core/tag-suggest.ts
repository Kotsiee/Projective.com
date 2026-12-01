/**
 * tag-suggest — how the onboarding tag pickers (Purpose, Skills, Departments) choose what to offer.
 *
 * Two lists, one ranking. The RESTING list is the short row of suggestions under the field before the
 * reader types: the entries an earlier step points at come first, then the ones that pair with what
 * is already chosen, then the taxonomy's own order. The MATCH list is what the combobox offers while
 * the reader types: entries whose label or keywords match the query, best text match first and the
 * same affinity breaking ties, led by the typed text itself when it is new. Chosen entries are never
 * offered. Pure and synchronous; the picker wraps {@link matchSuggestions} in the promise the
 * combobox expects.
 */

// #region Shapes
/** One entry of an onboarding taxonomy. */
export interface TagEntry {
	/** What is stored (a stable key such as `ui-design`). */
	value: string;
	/** What the reader sees ("UI Design"). */
	label: string;
	/** Other words a reader might type for it ("figma", "interface"). */
	keywords?: readonly string[];
	/** Entries that pair with this one; once either is chosen, the other ranks up. */
	related?: readonly string[];
}

/** What the ranking knows about the reader. */
export interface SuggestContext {
	/** The tags already chosen: never offered, and their {@link TagEntry.related} rank up. */
	selected: readonly string[];
	/** Entries an earlier step points at (the reader's intent, their purpose), ranked up. */
	boost?: readonly string[];
	/** Entries an earlier step rules out for this reader (a freelancer-only purpose for a client). */
	demote?: readonly string[];
}
// #endregion

// #region Weights
/** An entry an earlier step points at (and, negated, one it rules out). */
const BOOST_WEIGHT = 2;
/** Each chosen entry whose own `related` names it. */
const PAIR_WEIGHT = 3;
/** Each chosen entry it names in its `related`, when the chosen one does not name it back. */
const REVERSE_PAIR_WEIGHT = 2;
// #endregion

// #region Helpers
const fold = (s: string) => s.trim().toLocaleLowerCase();

/** Whether `tags` already holds `entry`, by its key or by its label typed as free text. */
function isChosen(entry: TagEntry, chosen: ReadonlySet<string>): boolean {
	return chosen.has(fold(entry.value)) || chosen.has(fold(entry.label));
}

/**
 * How strongly an entry suits the reader: what earlier steps point at or rule out, plus what it pairs
 * with — a chosen entry's own pairings count for more than entries that merely name it.
 */
function affinity(entry: TagEntry, pool: readonly TagEntry[], ctx: SuggestContext): number {
	let score = ctx.boost?.includes(entry.value) ? BOOST_WEIGHT : 0;
	if (ctx.demote?.includes(entry.value)) score -= BOOST_WEIGHT;
	for (const tag of ctx.selected) {
		const picked = pool.find((e) => e.value === tag);
		if (!picked) continue;
		if (picked.related?.includes(entry.value)) score += PAIR_WEIGHT;
		else if (entry.related?.includes(picked.value)) score += REVERSE_PAIR_WEIGHT;
	}
	return score;
}

/**
 * How well an entry's words answer the query: 3 when the label starts with it, 2 when a word of the
 * label or a keyword starts with it, 1 when either merely contains it, 0 for no match.
 */
export function textScore(entry: TagEntry, query: string): number {
	const q = fold(query);
	if (q === "") return 0;
	const label = fold(entry.label);
	if (label.startsWith(q)) return 3;
	const words = [...label.split(/[\s&/,-]+/), ...(entry.keywords ?? []).map(fold)];
	if (words.some((w) => w !== "" && w.startsWith(q))) return 2;
	if (label.includes(q) || (entry.keywords ?? []).some((k) => fold(k).includes(q))) return 1;
	return 0;
}
// #endregion

// #region The two lists
/** The resting suggestions: the best-suited unchosen entries, at most `limit`. */
export function restingSuggestions(
	pool: readonly TagEntry[],
	ctx: SuggestContext,
	limit: number,
): TagEntry[] {
	const chosen = new Set(ctx.selected.map(fold));
	return pool
		.map((entry, index) => ({ entry, index, score: affinity(entry, pool, ctx) }))
		.filter(({ entry }) => !isChosen(entry, chosen))
		.sort((a, b) => b.score - a.score || a.index - b.index)
		.slice(0, limit)
		.map(({ entry }) => entry);
}

/**
 * The combobox's suggestions for `query`, as stored values: the typed text first when no entry and no
 * chosen tag already reads that way, then the matching unchosen entries — best text match first,
 * affinity next, taxonomy order last. Nothing at all once `max` tags are chosen.
 */
export function matchSuggestions(
	pool: readonly TagEntry[],
	query: string,
	ctx: SuggestContext,
	options: { max: number; limit: number },
): string[] {
	const q = query.trim();
	if (q === "" || ctx.selected.length >= options.max) return [];
	const chosen = new Set(ctx.selected.map(fold));
	const matches = pool
		.map((entry, index) => ({
			entry,
			index,
			text: textScore(entry, q),
			score: affinity(entry, pool, ctx),
		}))
		.filter(({ entry, text }) => text > 0 && !isChosen(entry, chosen))
		.sort((a, b) => b.text - a.text || b.score - a.score || a.index - b.index)
		.slice(0, options.limit)
		.map(({ entry }) => entry.value);
	const known = chosen.has(fold(q)) || pool.some((e) => fold(e.label) === fold(q));
	return known ? matches : [q, ...matches];
}
// #endregion

// #region Reading and storing
/** How a stored tag reads: its entry's label, or the tag itself for free text. */
export function tagLabel(pool: readonly TagEntry[], tag: string): string {
	return pool.find((e) => e.value === tag)?.label ?? tag;
}

/**
 * The tags as they are stored: free text that spells an entry's label (any case) becomes that entry's
 * key, and a tag that then repeats one already in the list is dropped, so "hire talent" typed beside
 * a picked `hire-talent` is one tag, not two.
 */
export function canonicalTags(pool: readonly TagEntry[], tags: readonly string[]): string[] {
	const out: string[] = [];
	for (const tag of tags) {
		const entry = pool.find((e) => e.value === tag || fold(e.label) === fold(tag));
		const value = entry ? entry.value : tag;
		if (!out.some((t) => fold(t) === fold(value))) out.push(value);
	}
	return out;
}
// #endregion
