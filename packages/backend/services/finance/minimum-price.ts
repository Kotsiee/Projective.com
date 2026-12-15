import type { FailureDetails, FieldErrors } from "../ServiceResult.ts";
import { belowMinimumSentence } from "./line-price.ts";

/**
 * minimum-price — the database's refusal of work priced below the lowest price it can be funded at
 * (`min_stage_price_minor`, finance-model.md §1), as a sentence its reader can act on. Two families of
 * door say it: `finance.fn_assert_min_stage_price` raises PC409 `below_minimum: …`, and the escrow holds
 * raise PF402 `Needs funding — the lowest price …`. Both carry `reason: "below_minimum"` in DETAIL, so
 * that is read first and the message only when a caller has no DETAIL to pass.
 */

/** The `details.reason` every below-minimum refusal carries. */
export const BELOW_MINIMUM_REASON = "below_minimum";

/** A below-minimum refusal, ready for a `ServiceResult` failure. */
export interface BelowMinimumRefusal {
	status: 409;
	message: string;
	details: FailureDetails;
}

/** A definer error as any of its callers holds it. */
export interface DefinerError {
	message?: string | null;
	details?: string | null;
	hint?: string | null;
}

/** The JSON object in a definer's DETAIL, or an empty one when it carries none. */
function detailOf(details: string | null | undefined): Record<string, unknown> {
	if (!details) return {};
	try {
		const parsed = JSON.parse(details);
		return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : {};
	} catch {
		return {};
	}
}

/** The price the refusal's own words name (`… is 5.00 GBP`), or `null`. */
function currencyIn(message: string): string | null {
	return /\bis [\d.,]+ ([A-Z]{3})\b/.exec(message)?.[1] ?? null;
}

/** {@link BelowMinimumRefusal} for a below-minimum error; `null` for any other. */
export function belowMinimumRefusal(
	error: DefinerError | null | undefined,
): BelowMinimumRefusal | null {
	if (!error) return null;
	const message = error.message ?? "";
	const detail = detailOf(error.details);
	const isBelow = detail.reason === BELOW_MINIMUM_REASON || error.hint === BELOW_MINIMUM_REASON ||
		message.startsWith(`${BELOW_MINIMUM_REASON}:`) ||
		(message.startsWith("Needs funding") && message.includes("the lowest price"));
	if (!isBelow) return null;
	const currency = typeof detail.currency === "string" && detail.currency
		? detail.currency.toUpperCase()
		: currencyIn(message);
	return {
		status: 409,
		message: currency
			? belowMinimumSentence(currency)
			: "This is priced below the lowest price work can be funded at.",
		details: { reason: BELOW_MINIMUM_REASON, currency },
	};
}

/** {@link belowMinimumRefusal} with its reason keyed to the field the caller was writing. */
export function belowMinimumFieldErrors(field: string | undefined): FieldErrors | undefined {
	return field ? { [field]: BELOW_MINIMUM_REASON } : undefined;
}
