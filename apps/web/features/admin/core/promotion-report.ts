import type { PromotionReport } from "@projective/types/catalogue";

/**
 * promotion-report — the words and sums of `/admin/promotions` (Decision #770). Pure, so the page's figures
 * are tested without a database: the read itself is `marketplace.read_promotion_report`, counts only.
 */

// #region Window
/** The windows the page offers, in days. */
export const REPORT_WINDOWS = [7, 28, 90] as const;
export type ReportWindow = (typeof REPORT_WINDOWS)[number];

/** `?days=` as one of {@link REPORT_WINDOWS}; anything else is 28. */
export function reportWindow(raw: string | null): ReportWindow {
	return REPORT_WINDOWS.find((days) => String(days) === raw) ?? 28;
}
// #endregion

// #region Labels
type Outcome = PromotionReport["slots"][number]["outcome"];

/** What came of a slot, as the page says it. */
export const OUTCOME_LABEL: Readonly<Record<Outcome, string>> = {
	match: "Filled: matched the search",
	related: "Filled: related to the search",
	personal: "Filled: from the viewer's activity",
	no_supply: "Empty: nobody promotes anything relevant",
	held: "Empty: a limit held the promotion back",
	suppressed: "Not offered: the search found nothing close",
};

/** A slot's reason for showing what it showed. */
export const TIER_LABEL: Readonly<Record<PromotionReport["tiers"][number]["tier"], string>> = {
	match: "Matched the search",
	related: "Related to the search",
	personal: "From the viewer's activity",
};

/** Why a click did not count towards its promotion. */
export const UNCOUNTED_LABEL: Readonly<
	Record<PromotionReport["uncounted"][number]["reason"], string>
> = {
	guest: "Signed out",
	repeat: "Same person within a week",
	own: "The seller or their team",
	ended: "After the promotion ended",
	paused: "While it was paused",
	credited: "Given back after a check",
};

/** Where a promotion has got to. */
export const STATE_LABEL: Readonly<Record<PromotionReport["flights"][number]["state"], string>> = {
	queued: "Waiting",
	live: "Running",
	paused: "Paused",
	delivered: "Delivered",
	ended: "Ran out of time",
	stopped: "Stopped",
};

/** What pays for a promotion. */
export const ALLOCATION_LABEL: Readonly<
	Record<PromotionReport["flights"][number]["allocation"], string>
> = {
	plan: "Plan",
	earned: "Standing",
	paid: "Bought clicks",
	sale_share: "Pay when it sells",
};

/** `service:branding` as "Branding, services". */
export function nicheLabel(niche: string): string {
	const [kind, ...rest] = niche.split(":");
	const name = rest.join(":").replace(/[_-]+/g, " ").trim() || "other";
	return `${name[0].toUpperCase()}${name.slice(1)}, ${kind}s`;
}
// #endregion

// #region Figures
/** `part` of `whole` as a percentage with one decimal under 10%; an em dash when there is no whole. */
export function share(part: number, whole: number): string {
	if (whole <= 0) return "—";
	const percent = (part / whole) * 100;
	return `${percent.toLocaleString("en-GB", { maximumFractionDigits: percent < 10 ? 1 : 0 })}%`;
}

/** How many slots could have held a promotion, and how many did: a suppressed one was never on offer. */
export function slotFill(slots: PromotionReport["slots"]): { offered: number; filled: number } {
	let offered = 0;
	let filled = 0;
	for (const { outcome, slots: count } of slots) {
		if (outcome === "suppressed") continue;
		offered += count;
		if (outcome in TIER_LABEL) filled += count;
	}
	return { offered, filled };
}

/** The three switches, each with whether it is on. */
export function switchLines(report: PromotionReport): Array<{ label: string; on: boolean }> {
	return [
		{ label: "Buying clicks", on: report.switches.paid },
		{ label: "Pay when it sells", on: report.switches.sale_share },
		{ label: "Choosing from activity", on: report.switches.personal },
	];
}
// #endregion
