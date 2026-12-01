import type { SupabaseClient } from "supabaseClient";
import { SALE_ORIGINAL_POLICY } from "@projective/types/catalogue";
import type { MalwareScanOutcome } from "../files/malware-scan.ts";

/**
 * sale-original-verdict — what a check of a sale original concludes, shared by the in-memory check
 * (`sale-original.ts`) and the large-file one (`sale-original-large.ts`, Decision #659): the seller's
 * sentences, the verdict a malware scan gives, and the recorder of `catalogue.sale_original_checks`.
 */

// #region Verdicts
/** A verdict on one file's bytes. */
export interface SaleOriginalJudgement {
	admitted: boolean;
	format: string;
	reason: string | null;
	scan: Record<string, unknown>;
}

// #endregion

// #region Sentences
/** The seller's sentence for a file that matched a malware signature. */
export const SALE_ORIGINAL_INFECTED =
	"This file matched a known malware signature, so it can't be sold.";

/** The seller's sentence for a file past the scanner's limit. */
export const SALE_ORIGINAL_SCAN_TOO_LARGE =
	"This file is too large to be checked for malware, so it can't be sold.";

/** The seller's sentence when the scan could not run: nothing was decided, so try again. */
export const SALE_ORIGINAL_SCAN_UNAVAILABLE =
	"We couldn't check these files for malware just now, so nothing was saved. Try again in a moment.";

/** The seller's sentence for a document the scan flags as carrying macros. */
export const SALE_ORIGINAL_MACROS =
	"This document contains macros, which a product file can't carry. Save it without them.";

/** The sentence for a file past what the malware scan reads in full (2147483645 bytes). */
export const SALE_ORIGINAL_TOO_LARGE =
	"This file is larger than 2 GB, the most a product file can be. Split it into parts.";

/**
 * The seller's sentence for a file over 64 MB with no verdict for its current bytes (the whitelist
 * changed since it was uploaded): it is being checked again in the background (Decision #659).
 */
export const SALE_ORIGINAL_CHECKING =
	"This file is still being checked for sale. Try again in a few minutes.";

// #endregion

// #region From a scan
/**
 * The verdict a scan outcome gives a file whose format passed: admitted when clean (or skipped in
 * development), refused when infected, past the scanner's limit or carrying macros, and
 * admitted with its `encrypted` flag kept on the record when it is password-protected (#662), and
 * `"unavailable"` when the scan could not run, which is never a verdict. Shared by the in-memory check
 * and the large-file one (`sale-original-large.ts`).
 */
export function judgementOfScan(
	format: string,
	outcome: MalwareScanOutcome,
): SaleOriginalJudgement | "unavailable" {
	switch (outcome.kind) {
		case "unavailable":
			return "unavailable";
		case "too_large":
			return {
				admitted: false,
				format,
				reason: SALE_ORIGINAL_SCAN_TOO_LARGE,
				scan: { outcome: "too_large" },
			};
		case "infected":
			return {
				admitted: false,
				format,
				reason: SALE_ORIGINAL_INFECTED,
				scan: { outcome: "infected", ...outcome.record },
			};
		case "skipped":
			return { admitted: true, format, reason: null, scan: { outcome: "skipped" } };
		case "clean":
			if (outcome.record.flags?.includes("macros")) {
				return {
					admitted: false,
					format,
					reason: SALE_ORIGINAL_MACROS,
					scan: { outcome: "clean", ...outcome.record },
				};
			}
			return {
				admitted: true,
				format,
				reason: null,
				scan: { outcome: "clean", ...outcome.record },
			};
	}
}
// #endregion

// #region Recording
/**
 * Record a verdict on one file's bytes in `catalogue.sale_original_checks` (service role), under the
 * current whitelist revision. Answers whether it was written.
 */
export async function recordSaleOriginalVerdict(
	service: SupabaseClient,
	fileId: string,
	contentHash: string,
	judgement: SaleOriginalJudgement,
): Promise<boolean> {
	const { error } = await service.schema("catalogue").from("sale_original_checks").upsert({
		file_id: fileId,
		content_hash: contentHash,
		admitted: judgement.admitted,
		format: judgement.format.slice(0, 40),
		reason: judgement.reason?.slice(0, 300) ?? null,
		scan: judgement.scan,
		policy: SALE_ORIGINAL_POLICY,
		checked_at: new Date().toISOString(),
	}, { onConflict: "file_id,content_hash" });
	if (error) console.error("[catalogue:sale-original] verdict not recorded", error.code);
	return !error;
}

// #endregion
