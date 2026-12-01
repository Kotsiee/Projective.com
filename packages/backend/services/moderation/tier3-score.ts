/**
 * Tier 3's scoring, pure (T&S SN6; EPI §6.2; Decision #340, ruling T2.2): what one message's Presidio
 * findings weigh, and how a sender's fragmentation window is joined so a contact detail split across
 * messages is read whole. No I/O; `ModerationBackendService.drainQueue` sends the texts this builds and
 * scores what comes back. Nothing here keeps a span's text: a finding is reduced to its entity and score.
 */
import { normalizePii } from "@projective/types/comms";
import type { RecognizerResult } from "@projective/types/comms/pii-recognizers";
import type { Tier3CategoryWeights } from "@projective/types/ops";

// #region Leakage
/** One finding set, weighed: the leakage, and the entities and scores a reviewer's evidence holds. */
export interface Leakage {
	/** The highest score times its entity's weight; 0 when nothing weighs. */
	leakage: number;
	/** The entities that weighed, highest weighted score first. */
	categories: string[];
	/** Each weighed entity's highest raw score, to three places. */
	scores: Record<string, number>;
}

/** Round a score to three places: evidence holds a figure, not the analyzer's noise. */
function round3(n: number): number {
	return Math.round(n * 1000) / 1000;
}

/**
 * Weigh Presidio's findings: leakage = max(score × the entity's weight). An entity with no weight (or
 * weight 0) counts for nothing and is left out of the evidence.
 */
export function leakageOf(
	results: readonly RecognizerResult[],
	weights: Tier3CategoryWeights,
): Leakage {
	const best = new Map<string, { score: number; weighted: number }>();
	for (const r of results) {
		const weight = (weights as Record<string, number | undefined>)[r.entity_type] ?? 0;
		if (weight <= 0) continue;
		const weighted = r.score * weight;
		const prior = best.get(r.entity_type);
		if (!prior || weighted > prior.weighted) best.set(r.entity_type, { score: r.score, weighted });
	}
	const ranked = [...best.entries()].sort((a, b) => b[1].weighted - a[1].weighted);
	return {
		leakage: ranked.length ? round3(ranked[0][1].weighted) : 0,
		categories: ranked.map(([entity]) => entity),
		scores: Object.fromEntries(ranked.map(([entity, v]) => [entity, round3(v.score)])),
	};
}
// #endregion

// #region The text a message is scored as
/** One message as the analyzer reads it: P1d's normaliser (NFKC, format characters, confusables, at/dot). */
export function tier3Text(body: string): string {
	return normalizePii(body);
}
// #endregion

// #region The fragmentation window
/** A window joined into one text, with the message each code point came from. */
export interface FragmentJoin {
	text: string;
	/** Per code point of `text`: the index of its message in the window, or -1 for a joining space. */
	owner: number[];
}

/** Marks that join an address across a message break: `hannah` + `@gmail` + `.com`. */
const ADDRESS_JOINERS = new Set(["@", "."]);
const DIGIT = /^[0-9]$/;
/** Whitespace, including line breaks, and every punctuation or symbol character but `+`. */
const SEPARATORS = /[\s\p{P}\p{S}]/gu;
const LETTER = /\p{L}/u;

/**
 * One message's part of the join. A fragment with no letter (`07700`, `- 900 -`, `1 2 3`) is a digit
 * run: its whitespace and punctuation go, a leading `+` stays, so split numbers rejoin as one run.
 * Anything else keeps its words, its line breaks read as spaces, so context words ("my number is")
 * still stand before what follows.
 */
function fragmentOf(body: string): string {
	const text = tier3Text(body).replace(/\s+/g, " ").trim();
	if (LETTER.test(text)) return text;
	const plus = text.startsWith("+") ? "+" : "";
	return plus + text.replace(SEPARATORS, "");
}

/**
 * Join a window (oldest first) into one text for the analyzer (T2.2). Two neighbouring fragments
 * meet with no space when both sides are digits or either side is `@` or `.`; otherwise one space.
 * `owner` maps every code point back to its message, so a finding can be told apart by whether it
 * crosses a message break. Empty fragments are skipped.
 */
export function fragmentJoin(bodies: readonly string[]): FragmentJoin {
	const chars: string[] = [];
	const owner: number[] = [];
	bodies.forEach((body, index) => {
		const piece = [...fragmentOf(body)];
		if (!piece.length) return;
		const last = chars[chars.length - 1];
		if (last !== undefined) {
			const first = piece[0];
			const glued = (DIGIT.test(last) && DIGIT.test(first)) || ADDRESS_JOINERS.has(last) ||
				ADDRESS_JOINERS.has(first);
			if (!glued) {
				chars.push(" ");
				owner.push(-1);
			}
		}
		for (const ch of piece) {
			chars.push(ch);
			owner.push(index);
		}
	});
	return { text: chars.join(""), owner };
}

/** The messages (window indices) a finding's span covers, in order. */
export function messagesUnder(result: RecognizerResult, join: FragmentJoin): number[] {
	const seen = new Set<number>();
	for (let i = result.start; i < Math.min(result.end, join.owner.length); i++) {
		const o = join.owner[i];
		if (o >= 0) seen.add(o);
	}
	return [...seen].sort((a, b) => a - b);
}

/**
 * The findings that only the join reveals: each spans two or more messages, and one of them is the
 * subject, the message whose arrival completed it. A finding inside one message is that message's
 * own (scored alone); one that ends before the subject was the earlier drain's to file.
 */
export function crossingResults(
	results: readonly RecognizerResult[],
	join: FragmentJoin,
	subject: number,
): RecognizerResult[] {
	return results.filter((r) => {
		const under = messagesUnder(r, join);
		return under.length >= 2 && under.includes(subject);
	});
}
// #endregion
