/**
 * fee-schedule — what Projective charges, as the public pages work it out and say it
 * (`finance-model.md` §1). The figures are the live schedule `PublicMetricsService` publishes
 * (`PublicMetrics.fees`); the arithmetic is the fee engine's own (`@projective/types/finance/fee`), so an
 * example on a page never promises a figure the product would not pay. Nothing here is typed as a number:
 * a rate, a bound or a cap in a sentence is read off the schedule and formatted.
 *
 * Pure and free of Zod, so an island may import it.
 */
import type { PublicFees } from "@projective/types/marketing";
import {
	CLIENT_FEE_BP,
	CLIENT_FEE_CAP_MINOR,
	clientFeeEarned,
	type FeeTerms,
	minorFor,
	platformFeeFor,
	publishedFeeTerms,
	stageFeeFor,
} from "@projective/types/finance/fee";
import { displayPrice, formatPercentBp } from "@projective/types/finance/format";

// #region Schedule
/** The published schedule from the fee engine's constants, for a page whose live read failed. */
export function publishedFees(currency = "GBP"): PublicFees {
	const terms = publishedFeeTerms(currency);
	return {
		currency,
		tiers: terms.tiers.map(([upper, rateBp]) => [upper, rateBp]),
		minFeeMinor: terms.minMinor,
		clientFeeBp: CLIENT_FEE_BP,
		clientFeeCapMinor: minorFor(CLIENT_FEE_CAP_MINOR, currency),
	};
}

/** The seller's side of a schedule as the fee engine takes it. */
function termsOf(fees: PublicFees): FeeTerms {
	return { negotiated: false, minMinor: fees.minFeeMinor, tiers: fees.tiers };
}
// #endregion

// #region One stage's money
/** One stage, from what the client pays to what the team receives. */
export interface StageMoney {
	/** The stage's price: what the team quotes, and what its commission is worked out on. */
	priceMinor: number;
	/** The client's service fee on that price. */
	serviceFeeMinor: number;
	/** What the client pays: the price with the service fee in it. */
	buyerMinor: number;
	/** The commission that comes out of the team's payment. */
	commissionMinor: number;
	/** What the team receives: the price less the commission. */
	receivesMinor: number;
}

/** The client's service fee on one stage: its rate, rounded down to the penny, up to the cap. */
export function serviceFeeOn(priceMinor: number, fees: PublicFees): number {
	const fee = platformFeeFor(priceMinor, fees.clientFeeBp);
	return Math.min(fee, fees.clientFeeCapMinor ?? fee);
}

/** The commission on releasing `shareMinor` to a team this client has already paid `paidMinor`. */
export function commissionOn(shareMinor: number, fees: PublicFees, paidMinor = 0): number {
	return stageFeeFor(shareMinor, paidMinor, termsOf(fees));
}

/**
 * The whole of one stage's money at `priceMinor`. `paidMinor` is what this client has already paid this
 * team for earlier stages, which is what moves the commission down its brackets; 0 is a first stage together.
 */
export function stageMoney(priceMinor: number, fees: PublicFees, paidMinor = 0): StageMoney {
	const serviceFeeMinor = serviceFeeOn(priceMinor, fees);
	const commissionMinor = commissionOn(priceMinor, fees, paidMinor);
	return {
		priceMinor,
		serviceFeeMinor,
		buyerMinor: priceMinor + serviceFeeMinor,
		commissionMinor,
		receivesMinor: priceMinor - commissionMinor,
	};
}

/** How much of a stage's service fee goes back to the client when the team earned `shareMinor` of its price. */
export function serviceFeeBack(shareMinor: number, priceMinor: number, fees: PublicFees): number {
	const held = serviceFeeOn(priceMinor, fees);
	return held - clientFeeEarned(held, shareMinor, priceMinor);
}
// #endregion

// #region Words
/** A schedule in the words a sentence needs. */
export interface FeeWords {
	/** "12% on the first £1,000 a client pays them, 10% from there to £4,000 and 8% above that". */
	commission: string;
	/** The first bracket's rate, "12%". */
	firstRate: string;
	/** The last bracket's rate, "8%". */
	lastRate: string;
	/** The smallest commission, "£1". */
	minimum: string;
	/** The client's rate, "3.5%". */
	serviceRate: string;
	/** "3.5% of the stage's price, up to £50 a stage". */
	serviceRule: string;
	/** "Service fee (3.5%, up to £50)", for a figure's label. */
	serviceLabel: string;
}

/** "a, b and c". */
function listOf(items: readonly string[]): string {
	if (items.length <= 1) return items.join("");
	return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * The commission's brackets as one clause: each rate with the part of the money it is charged on, the
 * first of them saying whose money counts (`payer`).
 */
function bracketWords(fees: PublicFees, payer: string): string {
	return listOf(fees.tiers.map(([upper, rateBp], index) => {
		const rate = formatPercentBp(rateBp);
		const bound = upper === null ? null : displayPrice(upper, fees.currency);
		if (index === 0) {
			return bound === null ? `${rate} of each stage` : `${rate} on the first ${bound} ${payer}`;
		}
		return bound === null ? `${rate} above that` : `${rate} from there to ${bound}`;
	}));
}

/**
 * The schedule's {@link FeeWords}. `payer` completes "on the first £1,000 …" in the page's own voice: a
 * page that speaks to clients says "you pay them".
 */
export function feeWords(fees: PublicFees, payer = "a client pays them"): FeeWords {
	const serviceRate = formatPercentBp(fees.clientFeeBp);
	const cap = fees.clientFeeCapMinor === null
		? null
		: displayPrice(fees.clientFeeCapMinor, fees.currency);
	return {
		commission: bracketWords(fees, payer),
		firstRate: formatPercentBp(fees.tiers[0][1]),
		lastRate: formatPercentBp(fees.tiers[fees.tiers.length - 1][1]),
		minimum: displayPrice(fees.minFeeMinor, fees.currency),
		serviceRate,
		serviceRule: `${serviceRate} of the stage's price${
			cap === null ? "" : `, up to ${cap} a stage`
		}`,
		serviceLabel: `Service fee (${serviceRate}${cap === null ? "" : `, up to ${cap}`})`,
	};
}
// #endregion
