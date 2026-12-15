/**
 * Pricing as the server renders it (`flows/LANDING.md` §2.1 notes 21–22, §4.9; claims C1–C7, E1,
 * N9): the h2 "You pay the price you see. Our fee is already in it."; with the schedule, the lead and its
 * rates, the two worked examples and the calculator panel with its notes; without it, every rate, both
 * examples and the panel drop. Then the calculator's own body in each state.
 * `Pricing` itself mounts the island, whose stylesheets cannot load under `deno test`, so the
 * section is rendered from the parts it composes, with a stand-in where the island goes.
 */
import { assert, assertEquals, assertFalse, assertMatch } from "@std/assert";
import { renderToString } from "preact-render-to-string";
import type { PublicFees } from "@projective/types/marketing";
import { feeWords, publishedFees, stageMoney } from "@features/marketing/core/fee-schedule.ts";
import { CALCULATOR_COPY, PRICING_COPY } from "../core/pricing-calc.ts";
import {
	CALC_IDS,
	type CalculatorState,
	PRICING_TITLE_ID,
	PricingCalculatorView,
	PricingSection,
} from "./PricingView.tsx";
import { test } from "@projective/testing";

// #region Fixtures
const STAND_IN = <div class="stand-in" data-island="PricingCalculator" />;

const FEES = publishedFees();

/** Another schedule, to prove no figure on the section is a literal. */
const OTHER: PublicFees = {
	currency: "GBP",
	tiers: [[100_000, 1000], [null, 500]],
	minFeeMinor: 50,
	clientFeeBp: 200,
	clientFeeCapMinor: 3_000,
};

function section(fees: PublicFees | null): string {
	const fee = fees === null ? null : { fees, words: feeWords(fees, "you pay them") };
	return renderToString(<PricingSection fee={fee} calculator={STAND_IN} />);
}

function calculator(state: CalculatorState, text = "2,000", live = true): string {
	return renderToString(
		<PricingCalculatorView
			serviceLabel={feeWords(FEES).serviceLabel}
			text={text}
			state={state}
			money={stageMoney(200_000, FEES)}
			live={live}
			announcement=""
		/>,
	);
}

/** The text of an HTML fragment: inline tags dropped, block tags as spaces, whitespace folded. */
function text(html: string): string {
	return html
		.replace(/<\/?span\b[^>]*>/g, "")
		.replace(/<[^>]+>/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}
// #endregion

// #region Section
test("with the schedule: one labelled h2, the rates, both examples and the panel", () => {
	const html = section(FEES);
	assertMatch(
		html,
		new RegExp(`<section id="pricing" class="lp-pricing" aria-labelledby="${PRICING_TITLE_ID}">`),
	);
	assertEquals(html.match(/<h2\b/g)?.length, 1);
	const words = text(html);
	assert(words.includes("You pay the price you see. Our fee is already in it."));
	assert(
		words.includes(
			"Every price we show you includes our service fee: 3.5% of the stage's price, up to £50 a stage. " +
				"The team pays a commission out of their payment: 12% on the first £1,000 you pay them, " +
				"10% from there to £4,000 and 8% above that. A refund gives you the service fee back too.",
		),
	);
	assert(
		words.includes(
			"On a £2,000 stage you pay £2,050, with a £50 service fee in it. " +
				"A team new to you receives £1,780 after a £220 commission.",
		),
	);
	assert(
		words.includes(
			"Pay the same team for two more £2,000 stages and their commission is £200, then £160.",
		),
	);
	assertMatch(
		html,
		/<div class="lp-calc"><div class="stand-in" data-island="PricingCalculator"><\/div>/,
	);
	for (const note of PRICING_COPY.notes(feeWords(FEES))) assert(words.includes(note), note);
	assertMatch(html, /lp-pricing__inner lp-pricing__inner--calc/);
});

test("the plans live on /pricing: one link there, and no plan price restated here (SBP S7)", () => {
	for (const html of [section(FEES), section(null)]) {
		assertMatch(html, /<a class="lp-section__link" href="\/pricing">Compare plans<\/a>/);
		assertFalse(/£12\.99|£29|£39|£89|a month/.test(text(html)), "no plan price on /features");
	}
});

test("the schedule is read, never assumed: another one changes every figure", () => {
	const words = text(section(OTHER));
	assert(words.includes("2% of the stage's price, up to £30 a stage."));
	assert(words.includes("10% on the first £1,000 you pay them and 5% above that."));
	// 10% of £1,000 and 5% of £1,000; then the whole £2,000 at 5%.
	assert(words.includes("you pay £2,030, with a £30 service fee in it."));
	assert(words.includes("receives £1,850 after a £150 commission."));
	assert(words.includes("their commission is £100, then £100."));
	assert(words.includes("The commission is at least £0.50."));
	assertFalse(/\b(12|3\.5)%/.test(words));
});

test("without the schedule: no rate, no examples, no panel — the island still mounts", () => {
	const html = section(null);
	const words = text(html);
	assert(words.includes("You pay the price you see. Our fee is already in it."));
	assertFalse(/\d%/.test(words), "no percentage anywhere");
	assertFalse(words.includes("£"), "no figure anywhere");
	assertFalse(words.includes("On a £"), "no worked or rounding example");
	assertFalse(html.includes('lp-calc"'), "no panel");
	assertFalse(html.includes("lp-calc__notes"), "no notes");
	assertFalse(html.includes("lp-pricing__inner--calc"));
	assert(html.includes('data-island="PricingCalculator"'), "the stylesheet carrier stays");
	// Who pays what still stands in words alone.
	assert(words.includes("Every price we show you includes our service fee."));
	assert(words.includes("The team pays a commission out of their payment."));
});

test("no banned or omitted wording, and nothing in amber (§4.9 'must not show', #281)", () => {
	for (const html of [section(FEES), section(null), calculator("ok")]) {
		const words = text(html).toLowerCase();
		for (
			const banned of [
				"flat",
				"until you approve",
				"no bidding",
				"processing",
				"card fee",
				"instant",
				"nothing on top",
				"nothing added",
			]
		) {
			assertFalse(words.includes(banned), banned);
		}
		assertFalse(html.includes("amber") || html.includes("lp-btn--accent"));
	}
});
// #endregion

// #region Calculator
test("the calculator's rows at £2,000: the total with the fee broken out, then the team's side", () => {
	const html = calculator("ok");
	assertEquals(
		text(html).replace(/^.*?You pay/, "You pay"),
		"You pay £2,050.00 Stage price £2,000.00 Service fee (3.5%, up to £50) £50.00 " +
			"From the stage price: Projective commission −£220.00 The team receives £1,780.00",
	);
	assertMatch(html, /<div class="lp-calc__results" data-state="ok">/);
	assertFalse(html.includes(CALCULATOR_COPY.empty));
	assertFalse(html.includes(CALCULATOR_COPY.invalid));
	assertMatch(
		html,
		/<p class="ui-visually-hidden" role="status" aria-live="polite" aria-atomic="true">/,
	);
});

test("the field: labelled, decimal keyboard, described by its prefix and hint", () => {
	const html = calculator("ok");
	assertMatch(
		html,
		new RegExp(`<label class="lp-calc__label" for="${CALC_IDS.input}">Stage price</label>`),
	);
	assertMatch(html, /inputmode="decimal"/);
	assertMatch(html, new RegExp(`aria-describedby="${CALC_IDS.prefix} ${CALC_IDS.hint}"`));
	assertMatch(html, /value="2,000"/);
	assert(text(html).includes("Type what one stage costs."));
	assert(text(html).includes("Try: £500 · £2,000 · £5,000"));
	assertFalse(html.includes("aria-invalid"));
});

test("before hydration the controls are not shown, the default price is text (gate 11)", () => {
	const before = calculator("ok", "2,000", false);
	assertMatch(before, /<div class="lp-calc__controls"\s*>/);
	assertMatch(
		before,
		/<div class="lp-calc__static"\s*><p class="lp-calc__label">Stage price<\/p><p class="lp-calc__static-price">£2,000<\/p><\/div>/,
	);
	assertFalse(/\sdisabled\b/.test(before), "never a dead control, disabled or not");
	const after = calculator("ok", "2,000", true);
	// Either serialisation: `precompile` writes `data-live=""`, the automatic runtime a bare
	// `data-live` (#756 (G)(4)(a)).
	assertMatch(after, /<div class="lp-calc__controls" data-live(="")?>/);
	assertMatch(after, /<div class="lp-calc__static" aria-hidden="true">/);
	assertFalse(/\sdisabled\b/.test(after));
});

test("empty: the rows hold their room, hidden, and the empty message shows", () => {
	const html = calculator("empty", "");
	assertMatch(html, /<div class="lp-calc__results" data-state="empty">/);
	assertMatch(html, /<div class="lp-calc__rows" aria-hidden="true">/);
	assert(text(html).includes("Type a stage price to see who gets what."));
	assertFalse(html.includes("aria-invalid"));
	assertMatch(
		html,
		new RegExp(`aria-describedby="${CALC_IDS.prefix} ${CALC_IDS.hint} ${CALC_IDS.state}"`),
		"the field is described by the prompt it shows",
	);
});

test("invalid: the field is marked invalid and described by the message", () => {
	const html = calculator("invalid", "20o0");
	assertMatch(html, /aria-invalid="true"/);
	assertMatch(
		html,
		new RegExp(`aria-describedby="${CALC_IDS.prefix} ${CALC_IDS.hint} ${CALC_IDS.state}"`),
	);
	assertMatch(
		html,
		new RegExp(
			`<p id="${CALC_IDS.state}" class="lp-calc__state">Use numbers only, like 2000 or 2000.50.</p>`,
		),
	);
	assertMatch(html, /<div class="lp-calc__rows" aria-hidden="true">/);
});

test("too low: the field is marked invalid and the message says where stages start", () => {
	const html = calculator("low", "3");
	assertMatch(html, /aria-invalid="true"/);
	assertMatch(
		html,
		new RegExp(`<p id="${CALC_IDS.state}" class="lp-calc__state">Stages start at £5.</p>`),
	);
	assertMatch(html, /<div class="lp-calc__rows" aria-hidden="true">/);
});

test("no commission shows no minus on a zero", () => {
	const none: PublicFees = { ...FEES, tiers: [[null, 0]], minFeeMinor: 0 };
	const html = renderToString(
		<PricingCalculatorView
			serviceLabel={feeWords(none).serviceLabel}
			text="2,000"
			state="ok"
			money={stageMoney(200_000, none)}
			live
			announcement=""
		/>,
	);
	assertMatch(html, /<dt>Projective commission<\/dt><dd>£0\.00<\/dd>/);
});
// #endregion
