import type { SchedulerPricing } from "@ui/calendar/islands/availability-scheduler/types.ts";
import { DISPLAY_CURRENCIES } from "@projective/types/finance";
import type { ScheduleSettings } from "@projective/types/scheduling";

/**
 * The rule editor's price field (Decision #408): a paid call is priced at the rule it starts in
 * (`scheduling.fn_resolved_slot_fee`), which is what checkout charges (SCH-WP6). A rule is priced in the
 * call settings' currency — the platform base until one is set — and a rule without a price of its own
 * inherits their fee.
 */
export function schedulerPricing(
	schedule: Pick<ScheduleSettings, "callFee"> | null,
): SchedulerPricing {
	const fee = schedule?.callFee ?? null;
	return { currency: fee?.currency ?? DISPLAY_CURRENCIES[0].code, inherited: fee };
}
