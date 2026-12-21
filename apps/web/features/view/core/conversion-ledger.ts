import type { ProjectStage } from "@projective/types/explore";
import { toMinorUnits } from "@projective/types/finance";
import { buyerTotalFor, clientFeeFor } from "@projective/types/finance/fee";
import { DEADLINE_BONUS_RATE, deadlineBonusMinor } from "@projective/types/projects";

/**
 * conversion-ledger — the live line items and total a `/view` conversion dialog's offer column shows
 * (Decision #424). Pure: every dialog derives its column from the buyer's current selection through
 * one of these, so the figure the dialog states is computed once, the same way the page's own stage
 * ledger scales it (`toMinorUnits` against the listing's currency).
 *
 * Every amount is what the buyer pays, with the client's service fee in it, and the total names the fee
 * inside it (DMCC Act 2024 s.230, Decision #764). Work is held one stage, sitting or booking at a time and
 * each hold's fee is capped on its own, so a total's fee is the sum over its holds, as checkout charges it.
 * A total is stated only where the listing's own price determines it.
 */

// #region Shapes
/** A structured amount in minor units. */
export interface LedgerAmount {
	minor: number;
	currency: string;
}

/** The listing's headline price, as the page resolves it (`headlinePriceFor`). */
export interface LedgerPrice {
	amount: LedgerAmount | null;
	/** The service fee inside {@link amount}; `null` when there is none. */
	fee: LedgerAmount | null;
	fallback: string;
	unit?: string;
	isFloor: boolean;
}

/** One line of the offer column: a label, and either an amount or a plain fact. */
export interface LedgerLine {
	key: string;
	label: string;
	amount?: LedgerAmount;
	/** The service fee inside {@link amount}, in minor units. */
	feeMinor?: number;
	/** A range's floor — the line reads "from". */
	isFloor?: boolean;
	text?: string;
}

/** The figure the column ends on. */
export interface LedgerTotal {
	label: string;
	amount: LedgerAmount;
	/** The service fee inside {@link amount}; `null` when there is none. */
	fee: LedgerAmount | null;
	isFloor: boolean;
}

/** What the offer column renders. */
export interface ConversionLedger {
	lines: readonly LedgerLine[];
	total: LedgerTotal | null;
	/** Said under the total when there is none, or when the figure is only a floor. */
	note: string | null;
}
// #endregion

// #region Amounts
/** A fee as an amount, or `null` when nothing is charged. */
function feeOf(minor: number, currency: string): LedgerAmount | null {
	return minor > 0 ? { minor, currency } : null;
}

/** The seller's own price inside a headline: its total without the service fee. */
export function basePriceMinor(price: LedgerPrice): number {
	return (price.amount?.minor ?? 0) - (price.fee?.minor ?? 0);
}

/** What a buyer pays for holds at `prices` (the seller's, in minor units), each with a fee of its own. */
function holdsTotal(
	prices: readonly number[],
	currency: string,
): Pick<LedgerTotal, "amount" | "fee"> {
	const fee = prices.reduce((sum, minor) => sum + clientFeeFor(minor, currency), 0);
	return {
		amount: { minor: prices.reduce((sum, minor) => sum + minor, 0) + fee, currency },
		fee: feeOf(fee, currency),
	};
}

/** A stage's line: its price at its floor, as the page's stage ledger shows it, and the fee inside it. */
function stageLine(stage: ProjectStage, currency: string): LedgerLine {
	return {
		key: stage.id,
		label: `${stage.index}. ${stage.name}`,
		amount: { minor: toMinorUnits(stage.price.min, currency) ?? 0, currency },
		feeMinor: toMinorUnits(stage.price.serviceFee ?? 0, currency) ?? 0,
		isFloor: stage.price.max > stage.price.min,
	};
}
// #endregion

// #region Ledgers
/** The stages the buyer is funding now, each at its floor, summed. */
export function stageLedger(funded: readonly ProjectStage[], currency: string): ConversionLedger {
	const lines = funded.map((stage) => stageLine(stage, currency));
	if (lines.length === 0) return { lines, total: null, note: null };
	const isFloor = lines.some((line) => line.isFloor);
	return {
		lines,
		total: {
			label: funded.length === 1 ? "Due now" : `Due now · ${funded.length} stages`,
			amount: { minor: lines.reduce((sum, line) => sum + (line.amount?.minor ?? 0), 0), currency },
			fee: feeOf(lines.reduce((sum, line) => sum + (line.feeMinor ?? 0), 0), currency),
			isFloor,
		},
		note: isFloor ? "A ranged stage is priced within its range when the work is scoped." : null,
	};
}

/**
 * A pipeline's stages at their own prices, with no total: adding one to Projects charges nothing, and
 * each stage is bought later, one ticket at a time (`PRODUCT_SPEC.md` §Creation & Purchasing Gate).
 */
export function pipelineLedger(stages: readonly ProjectStage[], currency: string): ConversionLedger {
	return {
		lines: stages.map((stage) => stageLine(stage, currency)),
		total: null,
		note: "Nothing is charged now. You buy each stage per ticket once the project is under way.",
	};
}

/**
 * What an application to a project stage asks for: the stage, the role (or any open role), the
 * ticket price the chosen opening pays, and the seats still open. Nothing is charged.
 */
export function applyLedger(
	stage: ProjectStage | null,
	roleId: string,
	currency: string,
): ConversionLedger {
	if (!stage) return { lines: [], total: null, note: null };
	const role = stage.roles.find((r) => r.id === roleId) ?? null;
	const price = role?.price ?? stage.price;
	const open = !role && stage.unlimitedSeats
		? "Any number"
		: `${role?.openSeats ?? stage.openSeats} open`;
	const lines: LedgerLine[] = [{ key: "stage", label: "Stage", text: stage.name }];
	if (stage.roles.some((r) => r.id)) {
		lines.push({ key: "role", label: "Role", text: role?.name ?? "Any open role" });
	}
	lines.push({
		key: "ticket",
		label: "Per ticket",
		amount: { minor: toMinorUnits(price.min, currency) ?? 0, currency },
		isFloor: price.max > price.min,
	});
	lines.push({ key: "open", label: "Open seats", text: open });
	if (stage.turnaround) lines.push({ key: "turnaround", label: "Turnaround", text: stage.turnaround });
	return {
		lines,
		total: null,
		note: "Nothing is charged. The client reviews every proposal before seating anyone.",
	};
}

/**
 * A ledger with the deadline bonus a buyer adds to a bought One-Off or Task (Decision #468 (B), FBP
 * DB13b): one line, each priced line's own floored bonus summed (`deadlineBonusMinor` on its price without
 * the service fee, as each milestone's escrow floors its own and checkout charges), folded into the total.
 * The bonus itself carries no service fee. Unchanged when `on` is false or nothing is priced.
 */
export function withDeadlineBonus(ledger: ConversionLedger, on: boolean): ConversionLedger {
	if (!on || !ledger.total) return ledger;
	const currency = ledger.total.amount.currency;
	const bonus = ledger.lines.reduce(
		(sum, line) => sum + deadlineBonusMinor((line.amount?.minor ?? 0) - (line.feeMinor ?? 0)),
		0,
	);
	if (bonus <= 0) return ledger;
	return {
		lines: [...ledger.lines, {
			key: "deadline-bonus",
			label: `Deadline bonus (+${Math.round(DEADLINE_BONUS_RATE * 100)}%)`,
			amount: { minor: bonus, currency },
			isFloor: ledger.total.isFloor,
		}],
		total: { ...ledger.total, amount: { minor: ledger.total.amount.minor + bonus, currency } },
		note: ledger.note ??
			"The bonus is held with the escrow: it is paid if the work you approve was sent by the " +
				"target date, and comes back to you if not.",
	};
}

/** One fixed-scope deliverable at the listing's headline price. */
export function flatLedger(price: LedgerPrice, label: string): ConversionLedger {
	return {
		lines: [{
			key: "deliverable",
			label,
			...(price.amount
				? { amount: price.amount, feeMinor: price.fee?.minor ?? 0, isFloor: price.isFloor }
				: { text: price.fallback }),
		}],
		total: price.amount
			? { label: "Due now", amount: price.amount, fee: price.fee, isFloor: price.isFloor }
			: null,
		note: price.amount ? null : "The provider confirms the price before you pay.",
	};
}

/**
 * The sessions the buyer has picked, by label, and the price. A single session totals at its own price; a
 * block states its per-session figure and totals its sittings, each at that price. A listing sold by the hour
 * passes each sitting's price without the service fee (`sittings`, minor units, `sittingPricesMinor`, the
 * rule checkout prices by, SC10): the column then states the hourly rate and totals the sittings.
 */
export function sessionLedger(
	price: LedgerPrice,
	picked: readonly string[],
	sessionCount: number,
	sittings: readonly number[] | null = null,
): ConversionLedger {
	const lines: LedgerLine[] = picked.length > 0
		? picked.map((when, i) => ({
			key: `pick-${i}`,
			label: sessionCount > 1 ? `Session ${i + 1}` : "Session",
			text: when,
		}))
		: [{ key: "pick-none", label: "Session", text: "No time picked yet" }];
	if (sessionCount > 1 && picked.length < sessionCount) {
		const later = sessionCount - picked.length;
		lines.push({
			key: "later",
			label: later === 1 ? "1 more session" : `${later} more sessions`,
			text: "Booked later",
		});
	}
	if (!price.amount) {
		return { lines, total: null, note: "The provider confirms the price before you pay." };
	}
	if (sittings) {
		lines.push({ key: "rate", label: "Per hour", amount: price.amount, isFloor: false });
		return {
			lines,
			total: {
				label: sessionCount > 1 ? "Block total" : "Due now",
				...holdsTotal(sittings, price.amount.currency),
				isFloor: false,
			},
			note: null,
		};
	}
	if (sessionCount > 1) {
		lines.push({ key: "rate", label: "Per session", amount: price.amount, isFloor: price.isFloor });
		return {
			lines,
			total: {
				label: "Block total",
				...holdsTotal(Array(sessionCount).fill(basePriceMinor(price)), price.amount.currency),
				isFloor: price.isFloor,
			},
			note: null,
		};
	}
	return {
		lines,
		total: { label: "Due now", amount: price.amount, fee: price.fee, isFloor: price.isFloor },
		note: null,
	};
}

/**
 * A discovery call: its kind and length, the picked time, and its price only where one is set (`callFee`,
 * the host's own, to which the service fee is added).
 */
export function callLedger(
	kind: "courtesy" | "paid",
	minutes: number,
	picked: string | null,
	callFee: LedgerAmount | null,
): ConversionLedger {
	const lines: LedgerLine[] = [
		{ key: "call", label: kind === "paid" ? "Paid consult" : "Free intro", text: `${minutes} min` },
		{ key: "when", label: "Time", text: picked ?? "No time picked yet" },
	];
	if (kind === "courtesy") return { lines, total: null, note: "An intro call is free." };
	// Paid at checkout and held until after the call; a decline or no answer refunds it in full
	// (Decision #343, ruling C1). Checkout prices it at the time picked (Decision #408).
	const held = "Held until after the call, and refunded in full if it isn't accepted.";
	if (!callFee) return { lines, total: null, note: `The fee is set at checkout. ${held}` };
	const total = holdsTotal([callFee.minor], callFee.currency);
	return { lines, total: { label: "Paid at checkout", ...total, isFloor: false }, note: held };
}

/**
 * Seats on a cohort at the listing's per-seat price. One booking's seats are held together, so their service
 * fee is capped once. A listing sold by the hour passes each sitting's price without the fee
 * (`sittingPrices`, SC10): one seat is their sum, and the column states the hourly rate.
 */
export function seatLedger(
	price: LedgerPrice,
	seats: number,
	sittings: string | null,
	sittingPrices: readonly number[] | null = null,
): ConversionLedger {
	const lines: LedgerLine[] = [];
	if (sittings) lines.push({ key: "sittings", label: "Cohort", text: sittings });
	lines.push({ key: "seats", label: "Seats", text: `× ${seats}` });
	if (!price.amount) {
		return { lines, total: null, note: "The provider confirms the price before you pay." };
	}
	if (sittingPrices) {
		const currency = price.amount.currency;
		const seatMinor = sittingPrices.reduce((sum, m) => sum + m, 0);
		const seat = { minor: buyerTotalFor(seatMinor, currency), currency };
		lines.push({ key: "rate", label: "Per hour", amount: price.amount, isFloor: false });
		lines.push({ key: "seat", label: "Per seat", amount: seat, isFloor: false });
		return {
			lines,
			total: {
				label: "Due now",
				...holdsTotal([seatMinor * seats], currency),
				isFloor: false,
			},
			note: null,
		};
	}
	const perSeat = price.unit === "seat";
	if (perSeat) {
		lines.push({ key: "rate", label: "Per seat", amount: price.amount, isFloor: price.isFloor });
	}
	return {
		lines,
		total: {
			label: "Due now",
			...(perSeat
				? holdsTotal([basePriceMinor(price) * seats], price.amount.currency)
				: { amount: price.amount, fee: price.fee }),
			isFloor: price.isFloor,
		},
		note: null,
	};
}
// #endregion
