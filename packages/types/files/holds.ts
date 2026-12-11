import { z } from "zod";

/**
 * Files kept for preservation (T&S H1, Decision #731; Decision #340, ruling T5 ⚖️ pending counsel).
 *
 * A picture the known-image match holds is never promoted and never deleted: its quarantine object is
 * kept, because preserving it may be a legal duty, and one `files.item_holds` row says so. The row is
 * the server's alone. RLS is on with no policy, so no client reads it, and the uploader sees only the
 * generic refusal; `files.fn_item_bytes_held` reads it, so the 30-day purge, an account erasure and the
 * `/contact` sweep and Remove all leave the bytes where they are. `HASH_MATCH_LIVE` stays off until
 * counsel names the provider, the reporting body and who may open held material, for how long.
 *
 * @module
 */

// #region The hold record (`files.item_holds`)
/** Why a file is held: the CHECK on `files.item_holds.reason`. */
export const FILE_HOLD_REASONS = ["known_hash_match"] as const;
export const FileHoldReasonSchema = z.enum(FILE_HOLD_REASONS);
export type FileHoldReason = z.infer<typeof FileHoldReasonSchema>;

/** A matcher's name as `files.item_holds.matcher` stores it: its provider, never a hash or a byte. */
export const HoldMatcherNameSchema = z.string().regex(/^[a-z0-9_]{1,40}$/);

/** One `files.item_holds` row, column for column. Written only by `files.hold_known_image`. */
export const FileHoldSchema = z.object({
	item_id: z.uuid(),
	reason: FileHoldReasonSchema,
	matcher: HoldMatcherNameSchema,
	held_at: z.iso.datetime({ offset: true }),
});
export type FileHold = z.infer<typeof FileHoldSchema>;
// #endregion

// #region Operators' alert
/** The `ops.log_entries.scope` of the one `error` row a hold writes (ids and the matcher only). */
export const HASH_MATCH_LOG_SCOPE = "files.hash_match";
// #endregion
