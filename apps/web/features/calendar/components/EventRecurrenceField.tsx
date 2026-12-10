import type { JSX } from "preact";
import { type Signal, useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import {
	DatePicker,
	NumberInput,
	NumberStepper,
	Select,
	SelectButton,
	ToggleSwitch,
	WeekdayRail,
} from "@projective/ui/fields";
import type { CalendarEvent, IsoDate } from "@projective/types/scheduling";
import { addMonths, civilParts, isoDateOf } from "@projective/types/scheduling";
import {
	describeRepeat,
	fromRRule,
	isoWeekday,
	presetDraft,
	presetOf,
	repeatAnchor,
	type RepeatAnchor,
	type RepeatDraft,
	type RepeatFreq,
	type RepeatPreset,
	sameRepeatPattern,
	seriesOf,
	sundayWeekday,
	toRRule,
} from "../core/event-recurrence.ts";
import { useRepeatTemplates } from "../hooks/useRepeatTemplates.ts";

/**
 * EventRecurrenceField — whether an entry repeats, and how.
 *
 * **An entry's repeat is one Select** of the cadences people mean (Does not repeat · Daily · Every
 * weekday · Weekly on its own weekday · Monthly on its own date) and Custom…, which lays the rule out
 * the way the availability rule editor lays out its own (`RuleEditor`, Decision #379): `Every [n] [Day ·
 * Week · Month · Year]`, then for a weekly rule the days it falls `On` as a {@link WeekdayRail}, then how
 * the series ends. Beside it, **Import from Availability template** copies a saved template's days and
 * cadence onto the entry, so a host who already said "weekdays, 9 to 5" never says it twice. A repeat
 * never needs a routine.
 *
 * **A routine's cadence is a Repeats switch** (`cadenceOnly`): on, the same rule editor shows; off, the
 * routine's new entries happen once.
 *
 * Every control writes the same thing — `recurrenceRule` on the working copy — and reads it back, so
 * the fields can never disagree with the rule. The sentence under them is the rule read aloud, in the
 * Meta register and a polite live region, so a keyboard user hears what each change did.
 */
export interface EventRecurrenceFieldProps {
	event: CalendarEvent;
	/** IANA display zone — the series is anchored to the start's civil date here. */
	tz: string;
	onPatch: (patch: Partial<CalendarEvent>) => void;
	/** A cadence with no entry behind it (a routine's): a Repeats switch, and no occurrences to count. */
	cadenceOnly?: boolean;
	/** Offer the Availability tab's templates to import a pattern from. */
	withTemplates?: boolean;
}

/**
 * A CONTROLLED binding that follows `value` whenever `key` changes. A raw value would be read once
 * by `useControllable` and freeze (EventMetaBar's `useInstantBinding` records the same trap), so a
 * control would keep showing the rule before the last change.
 */
function useBound<T>(value: T, key: string): Signal<T> {
	const bound = useSignal(value);
	useEffect(() => {
		bound.value = value;
	}, [key]);
	return bound;
}

const UNITS: { value: RepeatFreq; label: string }[] = [
	{ value: "DAILY", label: "Day" },
	{ value: "WEEKLY", label: "Week" },
	{ value: "MONTHLY", label: "Month" },
	{ value: "YEARLY", label: "Year" },
];
const UNIT_WORD: Record<RepeatFreq, string> = {
	DAILY: "day",
	WEEKLY: "week",
	MONTHLY: "month",
	YEARLY: "year",
};
const MAX_INTERVAL = 99;
const CUSTOM = "custom";

/** The Repeats choices for an entry anchored at `a`, worded for its own weekday and date. */
function repeatOptions(a: RepeatAnchor, tz: string, startMs: number) {
	const weekday = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: tz })
		.format(startMs);
	const options: { value: RepeatPreset | typeof CUSTOM; label: string }[] = [
		{ value: "none", label: "Does not repeat" },
		{ value: "daily", label: "Daily" },
		{ value: "weekdays", label: "Every weekday (Mon–Fri)" },
		{ value: "weekly", label: `Weekly on ${weekday}` },
		{ value: "monthly", label: describeRepeat(presetDraft("monthly", a), a) },
		{ value: CUSTOM, label: "Custom…" },
	];
	return options;
}

function pickerDate(date: IsoDate): Date {
	const p = civilParts(date);
	return new Date(p.year, p.month - 1, p.day);
}

function unitWord(freq: RepeatFreq, interval: number): string {
	return interval > 1 ? `${UNIT_WORD[freq]}s` : UNIT_WORD[freq];
}

function isFreq(v: unknown): v is RepeatFreq {
	return UNITS.some((u) => u.value === v);
}

function isPreset(v: unknown): v is Exclude<RepeatPreset, "none"> {
	return v === "daily" || v === "weekdays" || v === "weekly" || v === "monthly";
}

export function EventRecurrenceField(props: EventRecurrenceFieldProps): JSX.Element {
	const { event, tz, onPatch } = props;
	const anchor = repeatAnchor(event.start, tz);
	const rule = event.recurrenceRule;
	const draft = (rule ? fromRRule(rule) : null) ?? presetDraft("weekly", anchor);
	const series = rule && !props.cadenceOnly ? seriesOf(event, tz) : null;
	const key = rule ?? "";
	const preset = presetOf(rule, anchor);

	/**
	 * Custom… was picked, so the rule editor shows even while the rule it holds is still a standard
	 * cadence. Cleared by picking a cadence; a rule no cadence describes always shows the editor.
	 */
	const customOpen = useSignal(preset === CUSTOM);
	const showCustom = !!rule && (customOpen.value || preset === CUSTOM);
	const choice = useBound<string>(showCustom ? CUSTOM : preset, `${key}|${showCustom}`);

	const on = useBound<boolean>(!!rule, key);
	const freq = useBound<string>(draft.freq, key);
	const interval = useBound<number | null>(draft.interval, key);
	const days = useBound<number[]>(draft.isoDays.map(sundayWeekday), key);
	const endType = useBound<string>(draft.end.type, key);
	const until = useBound<Date | null>(
		draft.end.type === "until" ? pickerDate(draft.end.date) : null,
		key,
	);
	const count = useBound<number | null>(draft.end.type === "count" ? draft.end.count : 10, key);

	const offered = useRepeatTemplates(props.withTemplates === true && !props.cadenceOnly);
	const templates = offered.templates ?? [];
	const followed = rule ? templates.find((t) => sameRepeatPattern(t.draft, draft))?.id : undefined;
	const imported = useBound<string>(followed ?? "", `${key}|${templates.length}`);
	const templateNote = offered.error ??
		(offered.skipped > 0
			? `${offered.skipped} ${
				offered.skipped === 1 ? "template repeats" : "templates repeat"
			} in a way one rule can't follow, so ${
				offered.skipped === 1 ? "it isn't" : "they aren't"
			} listed.`
			: null);

	function setRule(next: RepeatDraft | null): void {
		onPatch({ recurrenceRule: next ? toRRule(next, anchor) : undefined });
	}

	function edit(next: Partial<RepeatDraft>): void {
		setRule({ ...draft, ...next });
	}

	function choose(value: string): void {
		if (value === CUSTOM) {
			customOpen.value = true;
			// A rule to edit: the one in force, else the plainest series on the entry's own weekday.
			if (!rule) setRule(presetDraft("weekly", anchor));
			return;
		}
		customOpen.value = false;
		setRule(isPreset(value) ? presetDraft(value, anchor) : null);
	}

	/** Copy a template's cadence and days, keeping how the series ends. */
	function importTemplate(id: string | null): void {
		const template = templates.find((t) => t.id === id);
		if (!template) {
			imported.value = followed ?? "";
			return;
		}
		const { freq, interval, isoDays } = template.draft;
		const next: RepeatDraft = { freq, interval, isoDays, end: rule ? draft.end : { type: "never" } };
		customOpen.value = presetOf(toRRule(next, anchor), anchor) === CUSTOM;
		setRule(next);
	}

	// #region The rule editor
	const editor = (
		<div class="evm-repeat__custom">
			<div class="evm-repeat__row" role="group" aria-label="Frequency">
				<span class="evm-repeat__word" aria-hidden="true">Every</span>
				<NumberInput
					size="sm"
					class="evm-repeat__interval"
					value={interval}
					min={1}
					max={MAX_INTERVAL}
					step={1}
					maxFractionDigits={0}
					aria-label={`Every how many ${UNIT_WORD[draft.freq]}s`}
					onValueChange={(n) => {
						if (n === null) return;
						const next = Math.min(MAX_INTERVAL, Math.max(1, Math.round(n)));
						if (next !== draft.interval) edit({ interval: next });
					}}
				/>
				<Select
					size="sm"
					value={freq}
					options={UNITS}
					panelWidth="auto"
					valueTemplate={(opt) =>
						isFreq(opt.value) ? unitWord(opt.value, draft.interval) : String(opt.label)}
					aria-label="Repeats every"
					onValueChange={(f) => {
						if (!isFreq(f) || f === draft.freq) return;
						edit({ freq: f, isoDays: f === "WEEKLY" ? [anchor.isoDay] : [] });
					}}
				/>
			</div>

			{draft.freq === "WEEKLY"
				? (
					<div class="evm-repeat__row">
						<span class="evm-repeat__k" aria-hidden="true">On</span>
						<WeekdayRail
							size="sm"
							value={days}
							min={1}
							aria-label="Repeats on"
							onValueChange={(next) => edit({ isoDays: next.map(isoWeekday).sort((a, b) => a - b) })}
						/>
					</div>
				)
				: null}

			<div class="evm-repeat__row">
				<span class="evm-repeat__k">Ends</span>
				<SelectButton
					size="sm"
					value={endType}
					aria-label="Ends"
					options={[
						{ value: "never", label: "Never" },
						{ value: "until", label: "On a date" },
						{ value: "count", label: "After" },
					]}
					onValueChange={(t) =>
						edit({
							end: t === "until"
								? { type: "until", date: addMonths(anchor.date, 3) }
								: t === "count"
								? { type: "count", count: 10 }
								: { type: "never" },
						})}
				/>
				{draft.end.type === "until"
					? (
						<DatePicker
							size="sm"
							value={until}
							minDate={pickerDate(anchor.date)}
							aria-label="Last date"
							onValueChange={(d) => {
								if (d instanceof Date) {
									edit({
										end: {
											type: "until",
											date: isoDateOf(d.getFullYear(), d.getMonth() + 1, d.getDate()),
										},
									});
								}
							}}
						/>
					)
					: null}
				{draft.end.type === "count"
					? (
						<NumberStepper
							size="sm"
							value={count}
							min={1}
							max={999}
							unit="times"
							aria-label="Number of occurrences"
							onValueChange={(n) => {
								if (n) edit({ end: { type: "count", count: n } });
								else count.value = draft.end.type === "count" ? draft.end.count : 10;
							}}
						/>
					)
					: null}
			</div>
		</div>
	);
	// #endregion

	const sentence = (
		<p class="evm-repeat__sentence" aria-live="polite">
			{rule ? describeRepeat(draft, anchor) : ""}
			{series?.clipped ? ` · the first ${series.events.length} are added now` : ""}
		</p>
	);

	if (props.cadenceOnly) {
		return (
			<div class="evm-repeat">
				<ToggleSwitch
					size="sm"
					label="Repeats"
					value={on}
					// Switched on, a cadence starts from the plainest series, every week on its own weekday,
					// so the fields that appear show the rule in force rather than a preview of one.
					onValueChange={(next: boolean) => setRule(next ? presetDraft("weekly", anchor) : null)}
				/>
				{rule ? editor : null}
				{sentence}
			</div>
		);
	}

	return (
		<div class="evm-repeat">
			<div class="evm-repeat__head">
				<Select
					size="sm"
					value={choice}
					options={repeatOptions(anchor, tz, event.start)}
					panelWidth="auto"
					aria-label="Repeats"
					class="evm-repeat__preset"
					onValueChange={(v) => {
						if (typeof v === "string") choose(v);
					}}
				/>
				{props.withTemplates && templates.length > 0
					? (
						<Select
							size="sm"
							value={imported}
							options={templates.map((t) => ({ value: t.id, label: t.name }))}
							placeholder="Import from Availability template"
							panelWidth="auto"
							aria-label="Import from Availability template"
							class="evm-repeat__import"
							valueTemplate={(opt) => `Following ${String(opt.label)}`}
							onValueChange={(id) => importTemplate(typeof id === "string" ? id : null)}
						/>
					)
					: null}
			</div>
			{props.withTemplates && templateNote ? <p class="evm-room__note">{templateNote}</p> : null}
			{showCustom ? editor : null}
			{sentence}
		</div>
	);
}
