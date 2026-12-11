import { assert, assertEquals } from "@std/assert";
import {
	CF_RANGES,
	CONFUSABLES_FROM,
	CONFUSABLES_TO,
	containsPii,
	FOLD_FROM,
	FOLD_TO,
	ibanValid,
	luhnValid,
	maskPii,
	normalizePii,
	PII_CATEGORIES,
	piiCategories,
	piiRefusalMessage,
} from "./pii.ts";
import { PII_FIXTURES } from "./pii.fixtures.ts";

// #region The corpus
Deno.test("the corpus: maskPii masks every category Tier 1 refuses, and leaves negatives as written", () => {
	const ids = new Set<string>();
	for (const fixture of PII_FIXTURES) {
		assert(!ids.has(fixture.id), `duplicate corpus id ${fixture.id}`);
		ids.add(fixture.id);
		const result = maskPii(fixture.text);
		for (const category of fixture.categories) {
			assert(result.categories.includes(category), `${fixture.id}: ${category} not masked`);
		}
		if (fixture.categories.length === 0) {
			assertEquals(result, { masked: fixture.text, categories: [] }, `${fixture.id} was changed`);
		} else {
			assert(result.masked !== fixture.text, `${fixture.id}: nothing was masked`);
		}
		assertEquals(piiCategories(fixture.text), result.categories);
		assertEquals(containsPii(fixture.text), result.categories.length > 0);
	}
});

Deno.test("the corpus: a masked text masks to itself (idempotent, as the triggers need on edit)", () => {
	for (const fixture of PII_FIXTURES) {
		const once = maskPii(fixture.text).masked;
		assertEquals(maskPii(once).categories, [], `${fixture.id} re-masks`);
	}
});

Deno.test("categories are reported in pass order, each once", () => {
	for (const fixture of PII_FIXTURES) {
		const order = maskPii(fixture.text).categories.map((c) => PII_CATEGORIES.indexOf(c));
		assertEquals(order, [...order].sort((a, b) => a - b), fixture.id);
		assertEquals(new Set(order).size, order.length, fixture.id);
	}
});
// #endregion

// #region The rules behind the corpus
Deno.test("an ISO date is not a phone (#147 (e)); a phone after one still is", () => {
	assertEquals(maskPii("Delivered 2026-10-29").categories, []);
	assertEquals(maskPii("2026-10-29 07700 900123").masked, "2026-10-29 [phone hidden]");
});

Deno.test("a card is told from a long reference by Luhn, and a card beside an expiry is still found", () => {
	assertEquals(maskPii("4111 1111 1111 1111").masked, "[card hidden]");
	assertEquals(maskPii("Reference 4111111111111112").categories, []);
	assertEquals(maskPii("4111 1111 1111 1111 12/28").masked, "[card hidden] 12/28");
});

Deno.test("a placeholder is never read as a bank word (PRD-D25)", () => {
	assertEquals(
		maskPii("sort code 01-04-35 32644353, or ring +44 7700 900123"),
		{
			masked: "sort code [bank details hidden], or ring [phone hidden]",
			categories: ["bank_account", "phone"],
		},
	);
	assertEquals(
		maskPii("GB82WEST12345698765432, or ring 07700 900123").masked,
		"[iban hidden], or ring [phone hidden]",
	);
	// A placeholder already stored (an edited ticket) leaves the reference after it alone.
	assertEquals(maskPii("sort code [bank details hidden]; order 123456").categories, []);
	// A bank word the writer wrote still reads the number after it.
	assertEquals(
		maskPii("[bank details hidden] or account no 12345678").masked,
		"[bank details hidden] or account no [bank details hidden]",
	);
});

Deno.test("the bare words paypal and zelle are not links; their link shapes are", () => {
	assertEquals(maskPii("I prefer paypal; zelle is slow").categories, []);
	assertEquals(maskPii("paypal.me/hannah and zelle.com").masked, "[link hidden] and [link hidden]");
});

Deno.test("a Russian sentence keeps its letters; a lookalike inside a link is folded", () => {
	assertEquals(normalizePii("Привет, как дела?"), "Привет, как дела?");
	assertEquals(normalizePii("pаypal.me"), "paypal.me");
});
// #endregion

// #region The vocabularies the SQL twin copies
Deno.test("CF_RANGES is exactly \\p{Cf}", () => {
	const inRanges = (cp: number) => CF_RANGES.some(([a, b]) => cp >= a && cp <= b);
	for (let cp = 0; cp <= 0x10ffff; cp++) {
		if (cp >= 0xd800 && cp <= 0xdfff) continue;
		const ch = String.fromCodePoint(cp);
		assertEquals(inRanges(cp), /\p{Cf}/u.test(ch), `U+${cp.toString(16)}`);
	}
});

Deno.test("the fold tables map one character to one, and are stable under NFKC", () => {
	assertEquals([...FOLD_FROM].length, [...FOLD_TO].length);
	assertEquals([...CONFUSABLES_FROM].length, [...CONFUSABLES_TO].length);
	for (const ch of [...FOLD_FROM, ...CONFUSABLES_FROM]) assertEquals(ch.normalize("NFKC"), ch);
	assertEquals(new Set(CONFUSABLES_FROM).size, [...CONFUSABLES_FROM].length);
	assert(/^[A-Za-z]+$/.test(CONFUSABLES_TO));
});

Deno.test("the check digits", () => {
	assert(luhnValid("4111111111111111"));
	assert(!luhnValid("4111111111111112"));
	assert(ibanValid("GB82WEST12345698765432"));
	assert(!ibanValid("GB82WEST12345698765433"));
	assert(!ibanValid("GB82WEST1234"));
});
// #endregion

// #region The refusal's words
Deno.test("a refusal names the categories in plain words", () => {
	assertEquals(
		piiRefusalMessage(["phone"]),
		"Phone numbers can't be shared until the project is complete.",
	);
	assertEquals(
		piiRefusalMessage(["email", "card", "phone"]),
		"Email addresses, card numbers and phone numbers can't be shared until the project is complete.",
	);
	assertEquals(
		piiRefusalMessage(["social_handle", "handle"]),
		"Social media handles and payment handles can't be shared until the project is complete.",
	);
});
// #endregion
