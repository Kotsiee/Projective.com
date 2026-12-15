/**
 * Payment protection as the server renders it on `/features` (`flows/LANDING.md` §4.6; Decision #349
 * moved it off `/`): one landmark labelled by its one h2, its copy the deck's word for word, none of
 * the banned words (#281, #283), "escrow" once, every fee figure the server's schedule (never a literal),
 * and nothing in it a filled money control. Then the common questions' money answers (§4.10).
 */
import { assert, assertEquals, assertFalse, assertMatch } from "@std/assert";
import { renderToString } from "preact-render-to-string";
import {
	PaymentProtection,
	PROTECTION_COPY,
	PROTECTION_SECTION_ID,
	PROTECTION_TITLE_ID,
	protectionFlow,
} from "./PaymentProtection.tsx";
import { faqEntries } from "../core/faq.ts";
import { publishedFees } from "@features/marketing/core/fee-schedule.ts";
import { test } from "@projective/testing";

// #region Helpers
/** The text a reader gets: tags dropped, entities decoded, white space collapsed. */
function textOf(html: string): string {
	return html
		.replace(/<[^>]+>/g, " ")
		.replace(/&amp;/g, "&")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&#39;|&#x27;|&apos;/g, "'")
		.replace(/\s+/g, " ")
		.trim();
}

function count(haystack: string, needle: RegExp): number {
	return [...haystack.matchAll(new RegExp(needle.source, `${needle.flags.replace("g", "")}g`))]
		.length;
}

/** Words the page never says (#283 (D), #281, LANDING.md §4 "Banned in page copy", §5.1). */
const BANNED: readonly RegExp[] = [
	/\bsquads?\b/i,
	/micro-?agenc/i,
	/\bTVL\b/,
	/\bCREATE\b/,
	/\bKYC\b|\bKYB\b/,
	/\bIP\b/,
	/\brelease/i,
	/until you approve/i,
	/only paid when you approve/i,
	/\bflat\b/i,
	/no bidding/i,
	/virus/i,
	/instant payout/i,
	/next card/i,
	/card (processing )?fees?/i,
	/processing/i,
	/your work stays yours/i,
	/everyone who gets paid/i,
	/already works together/i,
];

const FEES = publishedFees();

/** The section's landmark and heading contract: one h2, and the section labelled by it. */
function assertLandmark(html: string, sectionId: string, titleId: string): void {
	assertEquals(count(html, /<h2\b/), 1, "one h2");
	assertEquals(count(html, /<h1\b/), 0, "no h1 (the hero's alone)");
	assertMatch(html, new RegExp(`^<section id="${sectionId}"[^>]*aria-labelledby="${titleId}"`));
	assertMatch(html, new RegExp(`<h2 id="${titleId}"`));
	assertFalse(/\sstyle="/.test(html), "no inline styles");
	assertFalse(/lp-btn--accent|lp-btn--brand/.test(html), "no amber and no brand fill here");
}

function assertNoBanned(text: string): void {
	for (const word of BANNED) assertFalse(word.test(text), `banned: ${word}`);
}
// #endregion

// #region Why it's different
// #endregion

// #region Payment protection
test("PaymentProtection: one labelled band, the deck's copy, escrow once", () => {
	const html = renderToString(<PaymentProtection termsHref="/legal/escrow-terms" fees={FEES} />);
	const text = textOf(html);
	assertLandmark(html, PROTECTION_SECTION_ID, PROTECTION_TITLE_ID);
	assertMatch(html, /class="lp-section lp-section--band lp-protect"/);
	assertMatch(html, /lp-display--editorial/);
	for (const line of [PROTECTION_COPY.eyebrow, PROTECTION_COPY.title, PROTECTION_COPY.explainer]) {
		assert(text.includes(line), line);
	}
	assertEquals(PROTECTION_COPY.points.length, 8);
	assertEquals(count(html, /<h3\b/), 8);
	for (const point of PROTECTION_COPY.points) {
		assert(text.includes(point.title), point.title);
		assert(text.includes(point.body), point.body);
	}
	assertEquals(count(text, /escrow/i), 1, "the explainer line's one escrow");
	assertEquals(count(text, /team-as-a-service/i), 0);
	assertNoBanned(text);
});

test("PaymentProtection: the terms link only once the terms are served; help always", () => {
	const without = renderToString(<PaymentProtection termsHref={null} />);
	assertMatch(without, /<a class="lp-section__link" href="\/help">Get help with payments<\/a>/);
	assertFalse(without.includes(PROTECTION_COPY.termsLink));
	const withTerms = renderToString(<PaymentProtection termsHref="/legal/escrow-terms" />);
	assertMatch(
		withTerms,
		/<a class="lp-section__link" href="\/legal\/escrow-terms">Read the payment protection terms<\/a>/,
	);
});

test("PaymentProtection: the rail's fee and the Fair Exit figures follow the server's schedule", () => {
	const at = (fees: typeof FEES | null) =>
		textOf(renderToString(<PaymentProtection termsHref={null} fees={fees} />));
	// £2,050 paid = £880 to the team + £120 commission + £25 service fee earned + £1,025 back.
	const live = at(FEES);
	assert(live.includes("minus Projective's commission"));
	assert(live.includes("Fair Exit on a £2,000 stage you paid £2,050 for"));
	assert(
		live.includes(
			"At 50%: the team gets £880 after a £120 commission. You get back £1,025, £25 of it service fee, when the 48-hour contest window closes.",
		),
	);
	const other = at({ ...FEES, tiers: [[null, 250]], clientFeeBp: 100 });
	assert(other.includes("Fair Exit on a £2,000 stage you paid £2,020 for"));
	assert(
		other.includes(
			"At 50%: the team gets £975 after a £25 commission. You get back £1,010, £10 of it service fee, when the 48-hour contest window closes.",
		),
	);
	const none = at(null);
	assertFalse(none.includes("minus Projective's"), "no commission clause without the schedule");
	assertFalse(none.includes("Fair Exit on a"), "no Fair Exit figures without the schedule");
	assertFalse(none.includes("£"));
	assertEquals(protectionFlow(null).stops.map((stop) => stop.label), [
		"Held safely",
		"You approve",
		"Team paid",
		"Clears in 7 days",
		"Withdraw to bank",
	]);
	for (const label of protectionFlow(null).stops.map((stop) => stop.label)) {
		assert(none.includes(label));
	}
});
// #endregion

// #region Common questions
test("FAQ: the money answers, worked out from the server's schedule", () => {
	const answer = (id: string, fees: typeof FEES | null = FEES) =>
		faqEntries(fees).find((entry) => entry.id === id)!;
	assertEquals(answer("fee").question, "Who pays Projective's fees?");
	assertEquals(
		answer("fee").answer,
		"Both sides pay one. Your service fee is 3.5% of the stage's price, up to £50 a stage, and it's " +
			"already in every price you see. The team pays a commission out of their payment: 12% on the " +
			"first £1,000 you pay them, 10% from there to £4,000 and 8% above that. On a £2,000 stage you " +
			"pay £2,050, and a team new to you receives £1,780. If a stage is refunded, your service fee " +
			"comes back too.",
	);
	assertEquals(
		answer("fee", null).answer,
		"Both sides pay one. Your service fee is already in every price you see. The team pays a " +
			"commission out of their payment. If a stage is refunded, your service fee comes back too.",
	);
	assertEquals(
		answer("payday").answer,
		"When you approve, the team's money clears in 7 days. It's sooner for a team with a higher " +
			"Standing: 5 days at Trusted, 4 at Expert and 3 at Elite. Then they can withdraw it to their " +
			"bank through Stripe. There's no withdrawal fee, and the smallest withdrawal is £50.",
	);
	assert(
		answer("refunds").answer.endsWith(
			"The smallest withdrawal is £50, unless you're closing your account.",
		),
	);
	assert(
		answer("fair-exit").answer.includes(
			"The team is paid that share, minus Projective's commission. The rest comes back to you, with " +
				"its part of the service fee, when the 48-hour contest window closes.",
		),
	);
	for (const fees of [FEES, null]) {
		for (const entry of faqEntries(fees)) assertNoBanned(`${entry.question} ${entry.answer}`);
	}
});
// #endregion
