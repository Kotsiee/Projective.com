import { assert, assertEquals } from "@std/assert";
import {
	containsProfanity,
	foldProfanity,
	LEET_FROM,
	LEET_TO,
	maskProfanity,
	maskProfanityMatches,
	PROFANITY_WORDS,
} from "./profanity.ts";
import { PROFANITY_FIXTURES } from "./profanity.fixtures.ts";

// #region The corpus
Deno.test("the corpus: maskProfanity masks every positive case and leaves negatives as written", () => {
	const ids = new Set<string>();
	for (const fixture of PROFANITY_FIXTURES) {
		assert(!ids.has(fixture.id), `duplicate corpus id ${fixture.id}`);
		ids.add(fixture.id);
		const result = maskProfanity(fixture.text);
		assertEquals(result.masked, fixture.masked, fixture.id);
		assertEquals(result.words > 0, fixture.masked !== fixture.text, fixture.id);
		assertEquals(containsProfanity(fixture.text), fixture.masked !== fixture.text, fixture.id);
	}
});

Deno.test("the corpus: a masked text masks to itself (idempotent, as the triggers need on edit)", () => {
	for (const fixture of PROFANITY_FIXTURES) {
		assertEquals(maskProfanity(fixture.masked).words, 0, fixture.id);
	}
});

Deno.test("a masked word keeps its length, its first character and what follows it", () => {
	const { masked } = maskProfanity("Fucking wanker!");
	assertEquals(masked, "F****** w*****!");
	assertEquals(masked.length, "Fucking wanker!".length);
});
// #endregion

// #region The vocabulary the SQL twin copies
Deno.test("the leet table maps one character to one, onto lower-case letters", () => {
	assertEquals([...LEET_FROM].length, [...LEET_TO].length);
	assertEquals(new Set(LEET_FROM).size, [...LEET_FROM].length);
	assert(/^[a-z]+$/.test(LEET_TO));
});

Deno.test("every listed word is written folded: lower case, no letter doubled", () => {
	for (const word of PROFANITY_WORDS) {
		assert(!/[A-Z]/.test(word), word);
		assert(!/([a-z])\1/.test(word), `${word} has a doubled letter, which folding removes`);
	}
});

Deno.test("folding: case, leet and letter runs", () => {
	assertEquals(foldProfanity("SH1T"), "shit");
	assertEquals(foldProfanity("Bollocks"), "bolocks");
	assertEquals(foldProfanity("@$$hole"), "ashole");
});
// #endregion

// #region A hosted detector's matches
Deno.test("a reported match is placed by its text, nearest its reported start", () => {
	const text = "merde, et encore merde";
	assertEquals(
		maskProfanityMatches(text, [{ start: 17, end: 21, match: "merde" }]).masked,
		"merde, et encore m****",
	);
});

Deno.test("offsets place a match whose text is not in the message; an inclusive end masks one word", () => {
	const text = "you c0nnard ok";
	for (const end of [10, 11]) {
		assertEquals(
			maskProfanityMatches(text, [{ start: 4, end, match: "connard" }]).masked,
			"you c****** ok",
		);
	}
});

Deno.test("a word in another script is masked by code point; a one-letter word and nonsense offsets are not", () => {
	assertEquals(
		maskProfanityMatches("ты блядь", [{ start: 3, end: 8, match: "блядь" }]).masked,
		"ты б****",
	);
	assertEquals(maskProfanityMatches("a b", [{ start: 0, end: 1 }]).words, 0);
	assertEquals(maskProfanityMatches("hello", [{ start: 99, end: 120 }]).masked, "hello");
});
// #endregion
