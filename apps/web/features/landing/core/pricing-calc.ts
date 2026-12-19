/**
 * pricing-calc — the Pricing section's arithmetic and words (`flows/LANDING.md` §4.9; claims C1–C7,
 * E1, N9): what a client pays for one stage, service fee included, and what the team receives once its
 * commission comes off, computed exactly as the database computes it. Pure and deterministic: no
 * clock, no locale, no network.
 *
 * No fee is hard-coded. Every figure takes the live schedule (`PublicMetrics.fees`) and runs through
 * {@link stageMoney}, the fee engine's own arithmetic: the hold's service fee
 * (`finance.fn_client_fee_minor`) and the commission a release charges by this client's earlier
 * payments to the same team (`finance.fn_stage_fee_minor`), each rounded down to the penny once.
 *
 * The calculator island imports this module, so it stays a leaf, never reaching a Zod barrel. The
 * rates in its labels are formatted on the server and handed in ({@link FeeWords}).
 */
import type { PublicFees } from "@projective/types/marketing";
import { minStagePriceFor } from "@projective/types/finance/fee";
import {
	type FeeWords,
	type StageMoney,
	stageMoney,
} from "@features/marketing/core/fee-schedule.ts";

// #region Limits
/** The calculator's starting price: £2,000, the worked example's stage (§4.9). */
export const DEFAULT_PRICE_MINOR = 200_000;

/** What one press of a stepper adds or takes away: £100. */
export const PRICE_STEP_MINOR = 10_000;

/**
 * The largest stage price the calculator works out: £10,000,000. A sanity bound for an example,
 * well inside exact integer arithmetic (× 10,000 basis points stays under 2^53).
 */
export const PRICE_MAX_MINOR = 1_000_000_000;

/** The lowest price a stage can be paid for at (`min_stage_price_minor`). */
export const PRICE_MIN_MINOR = minStagePriceFor("GBP") ?? 0;

/** The quick picks under the field: £500, £2,000 and £5,000 (§2.1 note 22). */
export const QUICK_PICKS_MINOR: readonly number[] = [50_000, 200_000, 500_000];
// #endregion

// #region Arithmetic
/** The price after one stepper press, held between nothing and {@link PRICE_MAX_MINOR}. */
export function stepPrice(priceMinor: number | null, direction: 1 | -1): number {
	const next = (priceMinor ?? 0) + direction * PRICE_STEP_MINOR;
	return Math.min(PRICE_MAX_MINOR, Math.max(0, next));
}
// #endregion

// #region Parsing
/** What the field holds: nothing yet, something that is not a price, one too low to pay for, or a price in pence. */
export type PriceInput =
	| { kind: "empty" }
	| { kind: "invalid" }
	| { kind: "low" }
	| { kind: "ok"; minor: number };

/**
 * Whole pounds — plain (`2000`) or grouped in threes (`2,000`) — with up to two decimal places
 * (`2000.5`, `2000.50`); a trailing point is allowed while typing, and pence alone (`.50`) too.
 */
const PRICE_PATTERN = /^(?:(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{0,2}))?|\.(\d{1,2}))$/;

/**
 * The field's text as a price in pence. A leading "£" and any spaces are ignored. A negative, a
 * letter, a third decimal place, misplaced grouping or anything over {@link PRICE_MAX_MINOR} is
 * `invalid`; a price under {@link PRICE_MIN_MINOR} is `low`; whitespace alone is `empty`. String
 * arithmetic only, so `2000.10` is exactly 200010.
 */
export function parseStagePrice(text: string): PriceInput {
	const compact = text.replace(/\s+/g, "").replace(/^£/, "");
	if (compact === "") return { kind: "empty" };
	const match = PRICE_PATTERN.exec(compact);
	if (!match) return { kind: "invalid" };
	const whole = (match[1] ?? "0").replace(/,/g, "").replace(/^0+(?=\d)/, "");
	if (whole.length > String(PRICE_MAX_MINOR / 100).length) return { kind: "invalid" };
	const pence = (match[2] ?? match[3] ?? "").padEnd(2, "0");
	const minor = Number(whole) * 100 + Number(pence);
	if (!Number.isSafeInteger(minor) || minor > PRICE_MAX_MINOR) return { kind: "invalid" };
	return minor < PRICE_MIN_MINOR ? { kind: "low" } : { kind: "ok", minor };
}
// #endregion

// #region Formatting
/** Whole units grouped in threes, en-GB (`2000000` → `2,000,000`), independent of the runtime's ICU. */
function grouped(units: number): string {
	return String(units).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** Pence as two digits. */
function pad2(n: number): string {
	return String(n).padStart(2, "0");
}

/** A calculator figure: pounds and pence, always two places (`£2,000.00`, `£0.52`). */
export function formatPounds(minor: number): string {
	const abs = Math.abs(Math.trunc(minor));
	return `£${grouped(Math.floor(abs / 100))}.${pad2(abs % 100)}`;
}

/**
 * A figure in a sentence: whole pounds without pence (`£2,000`), pounds and pence when there are
 * some (`£9.98`), and pence alone under a pound (`52p`).
 */
export function formatPoundsShort(minor: number): string {
	const abs = Math.abs(Math.trunc(minor));
	if (abs < 100) return `${abs}p`;
	const pence = abs % 100;
	const pounds = `£${grouped(Math.floor(abs / 100))}`;
	return pence === 0 ? pounds : `${pounds}.${pad2(pence)}`;
}

/** A price as the field shows it: grouped, pence only when there are some (`2,000`, `2,000.50`). */
export function formatPriceInput(minor: number): string {
	const pence = minor % 100;
	const pounds = grouped(Math.floor(minor / 100));
	return pence === 0 ? pounds : `${pounds}.${pad2(pence)}`;
}
// #endregion

// #region Copy
/** How many stages the falling commission is shown over: the first and the next two. */
const REPEAT_STAGES = [1, 2] as const;

/**
 * The section's words (§4.9; rows C1–C5), each rate and bound read off the live schedule
 * ({@link FeeWords}); "flat" never appears (#281 flag j). With no schedule every rate drops: the lead
 * says who pays what in words alone, and the examples are omitted.
 */
export const PRICING_COPY = {
	eyebrow: "Pricing",
	/** The h2's two sentences — C2, then C1. */
	headingPrice: "You pay the price you see.",
	headingFee: "Our fee is already in it.",
	/**
	 * The section's one way on to the plans: `/pricing` compares them, so this section states the fee
	 * and restates no plan price (SBP S7; rollup, not restatement).
	 */
	plansLink: "Compare plans",
	plansHref: "/pricing",
	/** C2 · C3 · C7: the client's fee, the team's commission, refunds. */
	body: (words: FeeWords | null) => [
		words === null
			? "Every price we show you includes our service fee."
			: `Every price we show you includes our service fee: ${words.serviceRule}.`,
		words === null
			? "The team pays a commission out of their payment."
			: `The team pays a commission out of their payment: ${words.commission}.`,
		"A refund gives you the service fee back too.",
	],
	/** C4: "On a £2,000 stage you pay £2,050, with a £50 service fee in it. A team new to you receives £1,780 after a £220 commission." */
	workedExample: (fees: PublicFees) => {
		const s = stageMoney(DEFAULT_PRICE_MINOR, fees);
		return `On a ${formatPoundsShort(s.priceMinor)} stage you pay ${
			formatPoundsShort(s.buyerMinor)
		}, with a ${
			formatPoundsShort(s.serviceFeeMinor)
		} service fee in it. A team new to you receives ${formatPoundsShort(s.receivesMinor)} after a ${
			formatPoundsShort(s.commissionMinor)
		} commission.`;
	},
	/** C4: the brackets at work — "Pay the same team for two more £2,000 stages and their commission falls to £200, then £160." */
	repeatExample: (fees: PublicFees) => {
		const commission = (stagesBefore: number) =>
			formatPoundsShort(
				stageMoney(DEFAULT_PRICE_MINOR, fees, stagesBefore * DEFAULT_PRICE_MINOR).commissionMinor,
			);
		const [second, third] = REPEAT_STAGES.map(commission);
		return `Pay the same team for two more ${
			formatPoundsShort(DEFAULT_PRICE_MINOR)
		} stages and their commission is ${second}, then ${third}.`;
	},
	/**
	 * The calculator's notes: C4 · E1 · C6 · N9, then P9 — the panel is an example (the wireframes'
	 * "Example only"): its figures are exact for the first stage this client pays this team for, taken as
	 * one payment, while the database works out both fees once per ticket's payment.
	 */
	notes: (words: FeeWords) => [
		"This is your first stage with the team. The commission falls as you pay them for more.",
		`The commission is at least ${words.minimum}. We round both fees down to the nearest penny.`,
		"Clears in 7 days, or sooner for a team with a higher Standing when you press Approve. Then they can withdraw it.",
		"Paying a team? The team's vault share comes off, then the rest splits into each member's share.",
		"Example only.",
	],
} as const;

/** The calculator's own words (§4.9): its field, rows, states and live region. */
export const CALCULATOR_COPY = {
	label: "Stage price",
	prefix: "£",
	/** The empty field's hint: a figure, never a word (Decision #776). */
	placeholder: "0.00",
	hint: "Type what one stage costs.",
	picks: "Try:",
	stepDown: `Take ${formatPoundsShort(PRICE_STEP_MINOR)} off the stage price`,
	stepUp: `Add ${formatPoundsShort(PRICE_STEP_MINOR)} to the stage price`,
	youPay: "You pay",
	stagePrice: "Stage price",
	fromTeam: "From the stage price:",
	commission: "Projective commission",
	teamReceives: "The team receives",
	empty: "Type a stage price to see who gets what.",
	invalid: "Use numbers only, like 2000 or 2000.50.",
	low: `Stages start at ${formatPoundsShort(PRICE_MIN_MINOR)}.`,
	/** The polite live region: "You pay £2,050, with a £50 service fee in it. The team receives £1,780." */
	live: (money: StageMoney) =>
		`You pay ${formatPoundsShort(money.buyerMinor)}, with a ${
			formatPoundsShort(money.serviceFeeMinor)
		} service fee in it. The team receives ${formatPoundsShort(money.receivesMinor)}.`,
} as const;

/**
 * What the calculator's polite live region says once the field rests: the figures for a price, or the
 * message for a field that holds none — the same words the panel shows, so a screen reader hears every
 * state a sighted visitor sees.
 */
export function calculatorAnnouncement(input: PriceInput, fees: PublicFees): string {
	return input.kind === "ok"
		? CALCULATOR_COPY.live(stageMoney(input.minor, fees))
		: CALCULATOR_COPY[input.kind];
}
// #endregion
