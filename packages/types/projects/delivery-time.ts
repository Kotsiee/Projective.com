/**
 * projects/delivery-time — how long a stage takes, as a number and a unit.
 *
 * `projects.project_stages.milestone` is one text column and stays one: the setup form writes the short
 * canonical phrase {@link formatDeliveryTime} makes ("2 weeks"), and every reader goes on showing the
 * text it is given. {@link parseDeliveryTime} reads that phrase back, and the looser ones people typed
 * while the field was free text ("2 wks", "a month").
 *
 * The column also holds text that is not a length of time at all: a stage started from a listing
 * carries its deliverables there ("Wireframes · Prototype"). Such text parses to `null`, which means
 * "keep it as it is", never "empty".
 */

// #region Units
/** Every unit a delivery time can be written in, shortest first. */
export const DELIVERY_UNITS = ["minute", "hour", "day", "week", "month"] as const;
export type DeliveryUnit = typeof DELIVERY_UNITS[number];

/** The units a stage or milestone is planned in. */
export const STAGE_DELIVERY_UNITS: readonly DeliveryUnit[] = ["day", "week", "month"];
/** The units one sitting lasts, on a session. */
export const SESSION_DURATION_UNITS: readonly DeliveryUnit[] = ["minute", "hour"];

/** The largest number of any unit the form takes. */
export const DELIVERY_AMOUNT_MAX = 999;

/** A length of time: a whole number of one unit. */
export interface DeliveryTime {
	amount: number;
	unit: DeliveryUnit;
}
// #endregion

// #region Reading
const UNIT_WORDS: Readonly<Record<DeliveryUnit, readonly string[]>> = {
	minute: ["minute", "minutes", "min", "mins"],
	hour: ["hour", "hours", "hr", "hrs", "h"],
	day: ["day", "days", "d"],
	week: ["week", "weeks", "wk", "wks", "w"],
	month: ["month", "months", "mo", "mos", "mth", "mths"],
};

const UNIT_BY_WORD: ReadonlyMap<string, DeliveryUnit> = new Map(
	DELIVERY_UNITS.flatMap((unit) =>
		UNIT_WORDS[unit].map((word): [string, DeliveryUnit] => [word, unit])
	),
);

/** "a week" and "an hour" are one of it; the rest are the numbers people write out. */
const NUMBER_WORDS: ReadonlyMap<string, number> = new Map([
	["a", 1],
	["an", 1],
	["one", 1],
	["two", 2],
	["three", 3],
	["four", 4],
	["five", 5],
	["six", 6],
	["seven", 7],
	["eight", 8],
	["nine", 9],
	["ten", 10],
	["eleven", 11],
	["twelve", 12],
]);

/**
 * The length of time `text` names, or `null` when it is anything else.
 *
 * Only an exact amount of one of `units` parses. A range ("2-3 weeks"), a fraction or a qualified day
 * ("10 working days") says more than a number and a unit can hold, so it is left alone rather than
 * rounded into a promise nobody made.
 */
export function parseDeliveryTime(
	text: string,
	units: readonly DeliveryUnit[] = DELIVERY_UNITS,
): DeliveryTime | null {
	const match = /^(\d{1,3}|[a-z]+)[\s-]*([a-z]+)\.?$/.exec(text.trim().toLowerCase());
	if (!match) return null;
	const [, count, word] = match;
	const unit = UNIT_BY_WORD.get(word);
	if (!unit || !units.includes(unit)) return null;
	const amount = NUMBER_WORDS.get(count) ?? Number(count);
	return Number.isInteger(amount) && amount >= 1 ? { amount, unit } : null;
}
// #endregion

// #region Writing
/** The unit's word for a count of it: "week" for one, "weeks" for the rest. */
export function deliveryUnitLabel(unit: DeliveryUnit, amount: number): string {
	return amount === 1 ? unit : `${unit}s`;
}

/** The phrase a length of time is stored and shown as: "1 week", "10 days". */
export function formatDeliveryTime({ amount, unit }: DeliveryTime): string {
	return `${amount} ${deliveryUnitLabel(unit, amount)}`;
}
// #endregion
