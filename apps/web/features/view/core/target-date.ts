import { DEADLINE_BONUS_RATE } from "@projective/types/projects";

/** What the "?" beside the optional target date explains (Decision #457). */
export const TARGET_DATE_HINT =
	"When you'd like the final delivery by. It becomes the soft deadline on the last milestone and the provider sees it.";

/** The switch that adds a deadline bonus to a bought One-Off or Task (Decision #468 (B), FBP DB13b). */
export const DEADLINE_BONUS_TOGGLE_LABEL = `Add a deadline bonus (+${
	Math.round(DEADLINE_BONUS_RATE * 100)
}%)`;

/**
 * What the bonus switch explains, worded as ruled (Decision #468 (A)): held with each funded
 * milestone's escrow, paid when the work you approve was sent by the target date, else returned.
 */
export const DEADLINE_BONUS_NOTE_CHECKOUT =
	`Pick a target date to offer it. Each funded milestone holds an extra ${
		Math.round(DEADLINE_BONUS_RATE * 100)
	}% of its price, paid to the provider if the work you approve was sent by the target date, and returned to you with no fee if not.`;

/**
 * The earliest target date a buyer may pick: tomorrow, in their own calendar. Never behind the date
 * checkout judges "passed" by (UTC), whatever the buyer's zone, and a same-day delivery is not a
 * scoped engagement.
 */
export function earliestTargetDate(now: Date = new Date()): Date {
	return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
}

/** The `YYYY-MM-DD` the configure payload carries, from what the date picker holds; `null` for none. */
export function targetDateOf(value: Date | readonly Date[] | null): string | null {
	const date = Array.isArray(value) ? value[0] ?? null : value;
	if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
