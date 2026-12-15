/**
 * faq — the landing's common questions as data (`flows/LANDING.md` §4.10): the section's words, and
 * the eight questions with their answers as one string each, so the visible `<details>` list
 * (`components/Faq.tsx`) and the FAQPage JSON-LD (`routes/LandingPage.tsx`) print the SAME text,
 * word for word (Decision #283 (C): "escrow" lives here, in question 1 and its answer).
 *
 * Every fee figure is computed from the server's schedule (`PublicMetrics.fees`), never written down:
 * the rates through `feeWords`, the example through `stageMoney`, which rounds down like SQL. With the
 * schedule unavailable (`fees` `null`) the rates and the example drop (§4) and who pays what still
 * stands. The clearing days and the withdrawal minimum are `payout-terms.ts`'s. Each sentence carries its
 * §5 claims tag in the comments.
 *
 * Pure and dependency-light, so the page controller, the section and the tests share it.
 */
import type { PublicFees } from "@projective/types/marketing";
import { feeWords, stageMoney } from "@features/marketing/core/fee-schedule.ts";
import {
	CLEARS_IN_DAYS,
	minWithdrawalWords,
	soonerWords,
} from "@features/marketing/core/payout-terms.ts";
import { contestWindowPhrase, tierList } from "./fair-exit-rule.ts";

// #region Copy
/** The section's anchor: the questions' id (`#faq`, §4.10). */
export const FAQ_SECTION_ID = "faq";

/** The h2's id: the section is labelled by its one h2. */
export const FAQ_TITLE_ID = "faq-title";

/** The section's fixed words (§2.1 note 23, §4.10). */
export const FAQ_COPY = {
	/** The section header. */
	eyebrow: "FAQ",
	title: "Common questions.",
	/** The link under the list. */
	more: "More answers in Help",
	moreHref: "/help",
} as const;

/** The worked example's stage price, in pence: £2,000 (§4.10 question 2, §5 C4). */
export const FAQ_EXAMPLE_MINOR = 200_000;
// #endregion

// #region Money
/**
 * An amount in pence as the copy prints it: GBP, en-GB, whole pounds with no pence ("£1,780"), the
 * pence only when there are some ("£1,933.40").
 */
export function faqMoney(minor: number): string {
	const whole = minor % 100 === 0;
	return new Intl.NumberFormat("en-GB", {
		style: "currency",
		currency: "GBP",
		minimumFractionDigits: whole ? 0 : 2,
		maximumFractionDigits: whole ? 0 : 2,
	}).format(minor / 100);
}

/** Question 2's rates and example for the live schedule; its two sides in words alone without one. */
function feeAnswer(fees: PublicFees | null): string {
	const back = "If a stage is refunded, your service fee comes back too.";
	if (fees === null) {
		return "Both sides pay one. Your service fee is already in every price you see. The team pays a " +
			`commission out of their payment. ${back}`;
	}
	const words = feeWords(fees, "you pay them");
	const money = stageMoney(FAQ_EXAMPLE_MINOR, fees);
	return `Both sides pay one. Your service fee is ${words.serviceRule}, and it's already in every ` +
		`price you see. The team pays a commission out of their payment: ${words.commission}. On a ` +
		`${faqMoney(money.priceMinor)} stage you pay ${
			faqMoney(money.buyerMinor)
		}, and a team new to ` +
		`you receives ${faqMoney(money.receivesMinor)}. ${back}`;
}
// #endregion

// #region Questions
/** One question and its answer, exactly as the page and the FAQPage JSON-LD print them. */
export interface FaqEntry {
	/** A stable key, and the `<details>` element's id suffix. */
	id: string;
	question: string;
	/** The answer as one paragraph of plain text. */
	answer: string;
}

/**
 * The eight questions (§4.10) for the schedule the server read, in order. The first is the one that
 * carries "escrow" for search (Decision #283 (C)) and never opens with an unconditional "Yes"
 * (§5.1).
 */
export function faqEntries(fees: PublicFees | null): FaqEntry[] {
	return [
		{
			id: "safe",
			question: "Is my money safe? (How escrow works)",
			// [B5] [B3] [B2] [F1]
			answer:
				"Projective uses payment protection (escrow). When you pay for a stage, the money is " +
				"held safely. Work can't start until it is. The team is paid when you accept their work or " +
				"approve the stage. If work stops, Fair Exit lets you end the stage fairly.",
		},
		{
			id: "fee",
			question: "Who pays Projective's fees?",
			// [C3] [C4] [C7]
			answer: feeAnswer(fees),
		},
		{
			id: "fair-exit",
			question: "What if the work stops halfway?",
			// [F1] [F2] [F3] [F4] — the rule from `fair-exit-rule.ts` (Decisions #338 P1, #594).
			answer: "End the stage with Fair Exit. The time passed and the work sent in set the least " +
				`the team has earned, and you can pick more: ${tierList()}. ` +
				"The team is paid that share, minus Projective's commission. " +
				"The rest comes back to you, with its part of the service fee, when " +
				`${contestWindowPhrase()} closes.`,
		},
		{
			id: "payday",
			question: "When does the team get paid?",
			// [E1] [E2] [E3]
			answer:
				`When you approve, the team's money clears in ${CLEARS_IN_DAYS} days. It's sooner for a ` +
				`team with a higher Standing: ${soonerWords()}. Then they can withdraw it to their bank ` +
				`through Stripe. There's no withdrawal fee, and the smallest withdrawal is ${minWithdrawalWords()}.`,
		},
		{
			id: "refunds",
			question: "Where do refunds go?",
			// [G1] [G2] [E4] [E3]
			answer: "Refunds go straight back into your Projective wallet, and your service fee comes " +
				"back with them. Use the money again, or withdraw it to your bank. Withdrawing needs a " +
				`bank account set up through Stripe. The smallest withdrawal is ${minWithdrawalWords()}, ` +
				"unless you're closing your account.",
		},
		{
			id: "id-check",
			question: "Do I need to show ID to hire?",
			// [H2] [H3] [H1] [H4]
			answer:
				"No. Clients pay by card or from their wallet, with no ID check. People who take on " +
				"project work are checked instead. Stripe checks a person's photo ID and bank details " +
				"first. Only then can they take paid project work, join a team or withdraw earnings. A " +
				"business must be verified before it can spend from its shared business wallet.",
		},
		{
			id: "teams",
			question: "How do ready-made teams work?",
			// [A5] [A4] [A6] [N1]
			answer: "A ready-made team applies for a stage of your project as one unit. They work " +
				"together and get paid together. Every team that applies has at least two members, and " +
				"everyone paid from it is verified. When you approve a stage, the team's pay splits " +
				"automatically into each member's agreed share.",
		},
		{
			id: "no-show",
			question: "What if a live session doesn't happen?",
			// [J3] [J4] [J5] [J6] [J7]
			answer: "Report a no-show once the session has started, and within 24 hours of it ending. " +
				"The expert has 48 hours to reply. Then a Projective reviewer decides: pay the expert, " +
				"refund you, or split the payment. Cancel more than 24 hours before the session (for a " +
				"group, before its first session) and you get a full refund. Cancel later and the expert " +
				"keeps the payment.",
		},
	];
}
// #endregion
