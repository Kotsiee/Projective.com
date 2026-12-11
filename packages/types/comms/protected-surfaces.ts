/**
 * @projective/types/comms/protected-surfaces — the Zod SSOT for the protected surfaces' doors (T&S P2c;
 * SEC L7; Decision #340, ruling T2).
 *
 * Beside messages, every text one side of a protected engagement writes for the other is masked while
 * the phase holds (`comms.tg_mask_protected_surface`, 00001300): a group's name, a ticket, a submission
 * and its review, a revision request, a calendar entry and the sitting it mirrors. Two doors serve the
 * services:
 *  - `comms.fn_write_is_protected(p_kind, p_container)`: Tier 1's question at a surface's write service,
 *    asked about the project the text is written about (or what leads to it) or a conversation;
 *  - `comms.attachment_names(p_file_ids)`: the names a reader is shown for files shared into an
 *    engagement, masked to anyone but the owner's side while the engagement is protected.
 */

import { z } from "zod";

// #region Tier 1's door
/**
 * What `comms.fn_write_is_protected` is asked about: a project, or one of its stages, tickets, cohorts
 * or cohort sittings (each leads to its project), or a conversation the caller is in.
 */
export const SURFACE_PHASE_KINDS = [
	"project",
	"stage",
	"ticket",
	"cohort",
	"sitting",
	"thread",
] as const;
export const SurfacePhaseKindSchema = z.enum(SURFACE_PHASE_KINDS);
export type SurfacePhaseKind = z.infer<typeof SurfacePhaseKindSchema>;
// #endregion

// #region Attachment names
/** At most this many files are named in one call (`comms.attachment_names`). */
export const ATTACHMENT_NAMES_MAX = 200;

/**
 * One row `comms.attachment_names` answers: a file the caller can read, under the names they may be
 * shown. Both names are masked (the extension kept) to anyone but the owner's side once the file was
 * shared into a protected engagement; a file the caller cannot read has no row.
 */
export const AttachmentNameRowSchema = z.object({
	file_id: z.string().uuid(),
	display_name: z.string().nullable(),
	original_name: z.string().nullable(),
});
export type AttachmentNameRow = z.infer<typeof AttachmentNameRowSchema>;
// #endregion
