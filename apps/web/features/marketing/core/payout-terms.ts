/**
 * payout-terms — when a payment clears and what can be withdrawn, as the public pages state them
 * (`finance-model.md` §7), in one place so no page can restate a different figure. The parity test
 * (`payout-terms.test.ts`) pins every value to the seeded Standing ladder and platform parameters.
 *
 *   - Every payment clears in 7 days.
 *   - When the client presses Approve themselves, a payee with a higher Standing clears sooner
 *     (`finance.fn_clearing_days`): an automatic approval, a session, a ruling or a Fair Exit never does.
 *   - A withdrawal costs nothing and has a minimum, which does not apply to the last of a closing
 *     account's balance.
 */
import { displayPrice } from "@projective/types/finance/format";

/** How long a payment takes to clear, in days (the seeded `pending_release_days`). */
export const CLEARS_IN_DAYS = 7;

/** The Standing rungs that clear sooner after the client presses Approve (`org.standing_levels`). */
export const CLEARS_SOONER = [
	{ standing: "Trusted", days: 5 },
	{ standing: "Expert", days: 4 },
	{ standing: "Elite", days: 3 },
] as const;

/** The smallest withdrawal in GBP, in pence (the seeded `min_withdrawal_minor`). */
export const MIN_WITHDRAWAL_MINOR = 5_000;

/** "5 days at Trusted, 4 at Expert and 3 at Elite". */
export function soonerWords(): string {
	const [first, ...rest] = CLEARS_SOONER;
	const others = rest.map((rung) => `${rung.days} at ${rung.standing}`);
	return [`${first.days} days at ${first.standing}`, others.join(" and ")].join(", ");
}

/** The smallest withdrawal as a sentence writes it: "£50". */
export function minWithdrawalWords(): string {
	return displayPrice(MIN_WITHDRAWAL_MINOR, "GBP");
}
