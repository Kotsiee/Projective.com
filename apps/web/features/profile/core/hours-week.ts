import type { AvailabilityRule } from "@projective/types/scheduling";
import { minuteLabel } from "./hours.ts";

/**
 * hours-week — the availability block's Mon–Sun grid (Decision #688): one row per weekday, Monday
 * first, each the day's published working bands as shares of the 24-hour day (what the row's track
 * draws) and the day's outer span as words (what the row reads). Pure and clock-free; the caller
 * says which weekday is "today" in the seller's zone.
 */

const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const DAY_LONG = [
	"Sunday",
	"Monday",
	"Tuesday",
	"Wednesday",
	"Thursday",
	"Friday",
	"Saturday",
] as const;
const DAY_MINUTES = 1440;

/** One working band on a row's track, as percentages of the day. */
export interface WeekBand {
	from: number;
	to: number;
}

/** One weekday of the grid. */
export interface WeekRow {
	/** 0 = Sunday, as the rules store it. */
	weekday: number;
	/** `Mon`. */
	day: string;
	/** `Monday` — the row's name to a screen reader. */
	name: string;
	/** The day's bands, merged where they touch or overlap, in order. */
	bands: WeekBand[];
	/** `9:00 AM – 5:30 PM` (the outer span), or `null` for a day off. */
	times: string | null;
	today: boolean;
}

const pct = (minute: number) =>
	Math.round((Math.max(0, Math.min(DAY_MINUTES, minute)) / DAY_MINUTES) * 1000) / 10;

/** The seven rows, Monday first; `today` is the seller-zone weekday (0 = Sunday), or `null`. */
export function weekRows(rules: readonly AvailabilityRule[], today: number | null): WeekRow[] {
	const byDay = new Map<number, Array<[number, number]>>();
	for (const rule of rules) {
		if ((rule.kind ?? "working_hours") !== "working_hours") continue;
		if (rule.endMinute <= rule.startMinute) continue;
		const list = byDay.get(rule.weekday) ?? [];
		list.push([rule.startMinute, rule.endMinute]);
		byDay.set(rule.weekday, list);
	}
	return [1, 2, 3, 4, 5, 6, 0].map((weekday) => {
		const spans = (byDay.get(weekday) ?? []).sort((a, b) => a[0] - b[0]);
		const merged: Array<[number, number]> = [];
		for (const [start, end] of spans) {
			const last = merged[merged.length - 1];
			if (last && start <= last[1]) last[1] = Math.max(last[1], end);
			else merged.push([start, end]);
		}
		const first = merged[0];
		const last = merged[merged.length - 1];
		return {
			weekday,
			day: DAY_SHORT[weekday],
			name: DAY_LONG[weekday],
			bands: merged.map(([start, end]) => ({ from: pct(start), to: pct(end) })),
			times: first && last ? `${minuteLabel(first[0])} – ${minuteLabel(last[1])}` : null,
			today: today === weekday,
		};
	});
}

/** Where "now" sits on today's track, as a percentage of the day. */
export function nowShare(minute: number): number {
	return pct(minute);
}
