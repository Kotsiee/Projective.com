import type { BatchOutcome } from "@projective/types/catalogue";
import { RESTRICTED_REFUSAL } from "@projective/types/auth";
import { AGE_RESTRICTED, isAgeRestricted } from "../../core/age-gate.ts";
import { isPayoutNotReady, payoutNotReadyRefusal } from "../../core/payout-gate.ts";
import { publicCopyRefusal } from "../../core/public-copy.ts";
import { fail, type ServiceResult } from "../ServiceResult.ts";

/**
 * catalogue-refusals — what the catalogue doors' refusals mean to a caller.
 *
 * Each `catalogue.*` door raises a SQLSTATE and, where a field is at fault, names it in the DETAIL.
 * This module turns those into {@link ServiceResult}s (one write) and {@link BatchOutcome}s (one row of
 * a batch). Pure, so the mapping is tested without a database.
 */

// #region Codes
/** A PostgREST error as the doors raise it. */
export interface DoorError {
	code?: string;
	message: string;
	details?: string | null;
	/** Who has to act, on the earning gate's refusal at publish (`self` · `team`). */
	hint?: string | null;
}

/** The sentence a stale save is answered with. */
export const LISTING_CONFLICT_MESSAGE = "This listing changed in another tab.";

/** The sentence a delete of a listing with buyer history is answered with. */
export const HISTORY_REFUSAL = "Buyers have engaged with this listing, so it can only be archived.";

const PUBLISH_GATE = "PG422";
const STALE = "PC409";
const NOT_FOUND = "PB404";
const NOT_ALLOWED = "42501";
const HAS_HISTORY = "PE409";
/** An operator's takedown hold stands (MARKETPLACE SC8, Decision #496 (B)). */
const TAKEDOWN_HOLD = "PT423";
/** A file the product delivers hasn't passed the sale-original check (MARKETPLACE SC9 phase 2, #658). */
const SALE_ORIGINAL = "PS422";
const INVALID = new Set(["22023", "23514", "23505", "22P02"]);

/**
 * The catalogue columns the editor names differently (PRD-D17, PRD-D18): a tag is one of the listing's
 * `tags`, and a collection's `name` is one of its `collections`. No other floored catalogue column is
 * called `tag` or `name`.
 */
const CATALOGUE_COPY_FIELDS: Readonly<Record<string, string>> = {
	tag: "tags",
	name: "collections",
};

/** `stage_template.2` → `stageTemplate.2`: the DETAIL's key, as a field path. */
function fieldOf(detail: string): string {
	const [head, ...rest] = detail.split(".");
	return [head.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()), ...rest].join(".");
}

function sentence(message: string, fallback: string): string {
	return message.replace(/\s+/g, " ").trim().slice(0, 200) || fallback;
}

/**
 * The earning gate's sentence at publish (`catalogue.trg_listings_publish_payout_gate`, Decision #337
 * ruling M4), with the team's unready handles when the database named them (to a team lead only).
 */
function payoutSentence(message: string, members: string | null | undefined): string {
	const named = members?.trim();
	return named ? `${message} Still to verify: ${named}.` : message;
}

/** What the publish gate's DETAIL (`a cover image|a price`) lists as missing. */
export function gateMissing(detail: string | null | undefined): string[] {
	return (detail ?? "").split("|").map((s) => s.trim()).filter(Boolean);
}
// #endregion

// #region One write
/**
 * A door refusal as the result a route returns. A stale `expected_updated_at` is a 409 carrying the
 * listing's CURRENT `updated_at`, so the editor can reload without a second read. A refusal the
 * caller cannot act on (the database being unavailable) is thrown, for the service's guard to answer
 * as a 503.
 */
export function refusalOf<T>(error: DoorError): ServiceResult<T> {
	if (isAgeRestricted(error)) {
		return fail(AGE_RESTRICTED.status, { message: AGE_RESTRICTED.message });
	}
	// Publishing a product or session listing needs a payout-ready seller, every shareholder of a team
	// seller included. The details say who has to act and, when it is the caller, where they verify.
	if (isPayoutNotReady(error)) {
		const refusal = payoutNotReadyRefusal(error);
		return fail(refusal.status, {
			message: payoutSentence(refusal.message, refusal.details.members).slice(0, 240),
			details: refusal.details,
		});
	}
	// Public copy carrying a contact or payment detail (T&S P2a, #634), a tag or a collection name
	// included (PRD-D18): the field the author fixes, in the database's own sentence without its
	// column prefix.
	const publicCopy = publicCopyRefusal(error, CATALOGUE_COPY_FIELDS);
	if (publicCopy) {
		return fail(422, {
			message: publicCopy.message,
			errors: { [publicCopy.field]: publicCopy.message },
		});
	}
	const message = sentence(error.message, "That didn't save.");
	switch (error.code) {
		case STALE: {
			const current = (error.details ?? "").replace(/^stale:/, "");
			return fail(409, {
				message: LISTING_CONFLICT_MESSAGE,
				details: { current: current || null },
			});
		}
		case PUBLISH_GATE: {
			if (error.details === "tags_max") return fail(422, { message, errors: { tags: message } });
			return fail(422, { message, errors: { publish: gateMissing(error.details).join(", ") } });
		}
		case NOT_FOUND:
			return fail(404, { message: "No such listing." });
		case NOT_ALLOWED:
			return fail(403, { message });
		case HAS_HISTORY:
			return fail(409, { message: HISTORY_REFUSAL });
		case TAKEDOWN_HOLD:
			return fail(423, { message });
		case SALE_ORIGINAL:
			return fail(422, { message, errors: { attachments: message } });
	}
	if (error.code && INVALID.has(error.code)) {
		return fail(422, {
			message,
			errors: error.details ? { [fieldOf(error.details)]: message } : undefined,
		});
	}
	throw new Error(message);
}
// #endregion

// #region Batch
/** One row of `catalogue.set_listings_status`. */
export interface BatchRow {
	listing_id: string;
	ok: boolean;
	code: string | null;
	detail: string | null;
	message: string | null;
}

function batchMessage(row: BatchRow): string {
	// A collection name carrying a contact detail (PRD-D18): the floor's sentence, never its column.
	const publicCopy = publicCopyRefusal({
		code: row.code,
		message: row.message,
		details: row.detail,
	});
	if (publicCopy) return publicCopy.message;
	switch (row.code) {
		case PUBLISH_GATE: {
			const missing = gateMissing(row.detail);
			return missing.length
				? `Can't publish yet: add ${missing.join(", ")}.`
				: "This listing can't be published yet.";
		}
		case "PM403":
			return RESTRICTED_REFUSAL;
		case "PK403": {
			const error = { code: row.code, message: row.message ?? "" };
			if (!isPayoutNotReady(error)) {
				return sentence(row.message ?? "", "That change didn't apply.").slice(0, 240);
			}
			return payoutSentence(payoutNotReadyRefusal(error).message, row.detail).slice(0, 240);
		}
		case HAS_HISTORY:
			return HISTORY_REFUSAL;
		case NOT_ALLOWED:
			// The door says who may (a team's publish_listings holders, the creator or an admin for a
			// delete, Decision #500 (A)), so a teammate refused reads why, not a bare "can't".
			return sentence(row.message ?? "", "You can't change this listing").replace(/\.?$/, ".");
		case NOT_FOUND:
			return "This listing no longer exists.";
		default:
			return sentence(row.message ?? "", "That change didn't apply.").slice(0, 240);
	}
}

/**
 * The batch's per-row answer, addressed by slug (the console's listing address) and in the order the
 * caller sent them. A row the database did not answer for is reported as not applied, never as done.
 */
export function batchOutcomes(
	rows: readonly BatchRow[],
	requested: ReadonlyArray<{ slug: string; listingId: string | null }>,
): BatchOutcome[] {
	const byId = new Map(rows.map((r) => [r.listing_id, r]));
	return requested.map(({ slug, listingId }) => {
		const row = listingId ? byId.get(listingId) : undefined;
		if (!row) {
			return { id: slug, ok: false, code: NOT_FOUND, message: "This listing no longer exists." };
		}
		if (row.ok) return { id: slug, ok: true };
		return {
			id: slug,
			ok: false,
			code: (row.code ?? "unknown").slice(0, 40),
			message: batchMessage(row),
		};
	});
}
// #endregion
