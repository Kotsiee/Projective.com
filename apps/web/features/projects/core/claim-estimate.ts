/**
 * claim-estimate — the claim dialog's delivery estimate as a day (PM-WP5b; Decision #597 (B)). The
 * freelancer picks a day; the estimate is the end of that day in their own time zone, and the earliest
 * day offered is tomorrow, so the estimate always falls after the claim that `projects.claim_ticket`
 * stamps now. Pure, so it is tested without a DOM.
 */

// #region Estimate
/** The first day the dialog offers: the day after `now`, at its start, in local time. */
export function firstEstimateDay(now: Date): Date {
	return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
}

/** The estimate a picked day stands for: the last millisecond of that day, local time, as an ISO instant. */
export function estimateFromDay(day: Date): string {
	return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59, 59, 999).toISOString();
}

/** "12 Dec 2026": the estimate's day, as the ticket's meta row shows it, or `null` for none. */
export function estimateDayLabel(
	estimatedDeliveryAt: string | null | undefined,
	locale = "en-GB",
): string | null {
	if (!estimatedDeliveryAt) return null;
	const at = new Date(estimatedDeliveryAt);
	if (Number.isNaN(at.getTime())) return null;
	return at.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });
}
// #endregion
