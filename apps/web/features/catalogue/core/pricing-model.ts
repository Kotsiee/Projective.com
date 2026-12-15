import {
	buyerTotalFor,
	clientFeeFor,
	displayPrice,
	publishedFeeTerms,
	saleCommissionFor,
	stageFeeFor,
	toMajorUnits,
	toMinorUnits,
} from "@projective/types/finance";
import {
	extraRevisionCap,
	type FormArchetype,
	type ListingPricing,
	revisionsUnlimited,
	sellsRevisions,
} from "@projective/types/catalogue";

/**
 * pricing-model — the pure rules under the Pricing section and the revision fields. A listing's
 * pricing is stored in whole units of its currency, the units its money fields edit; the ticket range
 * is worked in minor units, converted here, exponent-aware (a JPY figure has no minor digits).
 */

// #region Units
/** A stored whole-unit price in minor units. */
export function minorOf(whole: number | null, currency: string): number | null {
	return toMinorUnits(whole, currency);
}

/**
 * A signed minor-unit amount in whole units, for a money field that edits a minor-unit value (a
 * buyer question's guide price per unit, which may lower the guide as well as raise it).
 */
export function signedMajorOf(minor: number | null, currency: string): number | null {
	if (minor === null || !Number.isFinite(minor)) return null;
	const whole = toMajorUnits(Math.abs(minor), currency);
	return whole === null ? null : Math.sign(minor) * whole;
}

/** The inverse of {@link signedMajorOf}: a signed whole-unit amount in minor units. */
export function signedMinorOf(whole: number | null, currency: string): number | null {
	if (whole === null || !Number.isFinite(whole)) return null;
	const minor = toMinorUnits(Math.abs(whole), currency);
	return minor === null ? null : Math.sign(whole) * minor;
}

/** A picked currency as the ISO-4217 code a listing stores, or `null` when it is not one. */
export function currencyOf(code: unknown): string | null {
	if (typeof code !== "string") return null;
	const upper = code.trim().toUpperCase();
	return /^[A-Z]{3}$/.test(upper) ? upper : null;
}
// #endregion

// #region Both sides of a price
/**
 * What a price means to each side, in one line under the field: the total a buyer is shown, the service fee
 * included, and what reaches the seller after Projective's commission (Decision #764). Work from a client new
 * to the seller is charged the first bracket; a product sale is charged the flat marketplace rate.
 */
export function priceSplitNote(minor: number, currency: string, product: boolean): string {
	if (product) {
		const kept = minor - saleCommissionFor(minor, currency);
		return `You receive ${displayPrice(kept, currency)} a sale, after Projective's commission.`;
	}
	const kept = minor - stageFeeFor(minor, 0, publishedFeeTerms(currency));
	const sees = clientFeeFor(minor, currency) > 0
		? `Buyers see ${
			displayPrice(buyerTotalFor(minor, currency), currency)
		}, the service fee included. `
		: "";
	return `${sees}You receive ${
		displayPrice(kept, currency)
	} from a client new to you, and a larger share as they come back.`;
}
// #endregion

// #region Fields
/** The price a form archetype asks for, by its `ListingPricing` key. */
export type PriceField = "amount" | "ticketPrice" | "sessionPrice";

/** What the Pricing section asks a seller for, per archetype. */
export interface PriceAsk {
	field: PriceField;
	label: string;
	hint: string;
}

/**
 * The price a form archetype is sold at: a fixed fee for a product or a One-Off, the baseline
 * ticket for a Pipeline (buyers see a range around it), a fee per session, or per seat for a cohort.
 * A session listing sold by the hour (SC10) asks for an hourly rate instead.
 */
export function priceAsk(archetype: FormArchetype, perHour = false): PriceAsk {
	if (perHour && archetype === "session") {
		return {
			field: "sessionPrice",
			label: "Price per hour",
			hint: "Each session costs this rate for its own length, rounded down to the penny.",
		};
	}
	if (perHour && archetype === "cohort") {
		return {
			field: "sessionPrice",
			label: "Price per hour, per seat",
			hint:
				"One seat costs this rate for every hour of the cohort's sessions, rounded down per session.",
		};
	}
	switch (archetype) {
		case "pipeline":
			return {
				field: "ticketPrice",
				label: "Baseline ticket price",
				hint: "The price of one ticket. With tiered intensity it is the Standard price, and buyers pick Low (0.75×) to High (1.5×).",
			};
		case "session":
			return { field: "sessionPrice", label: "Price per session", hint: "What one sitting costs." };
		case "cohort":
			return {
				field: "sessionPrice",
				label: "Price per seat",
				hint: "What one attendee pays for a seat, every session of the cohort included.",
			};
		default:
			return { field: "amount", label: "Price", hint: "The price before any fee." };
	}
}

/**
 * What Pricing's Per session · Per hour choice means for a timed archetype (Decision #642 (a)): a 1-1
 * Session charges the price for every session; a Group Session seat is charged once for its whole
 * cohort, so per hour a seat covers every hour of the cohort's sessions.
 */
export function chargeHint(archetype: "session" | "cohort"): string {
	return archetype === "cohort"
		? "Per session: one seat costs the price, every session of the cohort included. Per hour: the price is an hourly rate, and one seat costs it for every hour of the cohort's sessions."
		: "Per session: every session costs the price. Per hour: the price is an hourly rate, and each session costs it for its own length.";
}

/** The asked price, in whole units; `0` reads as unpriced for the fixed fee, as it does on the card. */
export function askedPrice(pricing: ListingPricing, field: PriceField): number | null {
	if (field === "amount") return pricing.amount > 0 ? pricing.amount : null;
	return pricing[field];
}

/** `pricing` with the asked price set; clearing the fixed fee stores `0`, its unpriced value. */
export function withAskedPrice(
	pricing: ListingPricing,
	field: PriceField,
	whole: number | null,
): ListingPricing {
	if (field === "amount") return { ...pricing, amount: whole ?? 0 };
	return { ...pricing, [field]: whole };
}

// #endregion

// #region Revisions
/**
 * `pricing` with unlimited revisions switched on (extra rounds free, `0`) or off (extra rounds
 * unpriced again, `null`, until the seller prices them). The free count is kept either way, so
 * switching back restores it.
 */
export function withUnlimitedRevisions(pricing: ListingPricing, on: boolean): ListingPricing {
	if (on) return { ...pricing, extraRevisionPrice: 0 };
	return revisionsUnlimited(pricing) ? { ...pricing, extraRevisionPrice: null } : pricing;
}

/**
 * `pricing` with its extra-round price held inside the cap its price sets (Decision #525): lowered
 * to half the price when the price drops below twice it, cleared when there is no price left to
 * halve. A free round, an unpriced one and an archetype that sells no revisions are left alone.
 */
export function withRevisionCap(
	pricing: ListingPricing,
	archetype: FormArchetype,
	currency: string,
): ListingPricing {
	const extra = pricing.extraRevisionPrice;
	if (extra === null || extra === 0 || !sellsRevisions(archetype)) return pricing;
	const cap = extraRevisionCap(pricing, archetype, currency);
	if (cap === null) return { ...pricing, extraRevisionPrice: null };
	return extra > cap ? { ...pricing, extraRevisionPrice: cap } : pricing;
}
// #endregion
