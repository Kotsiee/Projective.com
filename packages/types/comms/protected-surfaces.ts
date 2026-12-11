/**
 * @projective/types/comms/protected-surfaces — the Zod SSOT for the protected surfaces' doors (T&S P2c;
 * SEC L7; Decision #340, ruling T2).
 *
 * Beside messages, every text one side of a protected engagement writes for the other is masked while
 * the phase holds, and its financial details in every phase (`comms.tg_mask_protected_surface`,
 * 00001300; Decision #742 (a)): a group's name, a ticket, a submission and its review, a revision
 * request, a calendar entry and the sitting it mirrors, and what the engagement around them carries
 * (PRD-D21): a workload report's and a status change's reason, the terms' addendum, a service's brief
 * and intake answers, a sale request, a quote and its offers, a discovery call, an entry's location and
 * a note on it. Two doors serve the services:
 *  - `comms.fn_write_mask_scope(p_kind, p_container)`: Tier 1's question at a surface's write service,
 *    what Tier 2 masks there ({@link SurfaceMaskScope}), asked about the project the text is written
 *    about (or what leads to it) or a conversation;
 *  - `comms.attachment_names(p_file_ids)`: the names a reader is shown for files shared into an
 *    engagement, masked to anyone but the owner's side as the engagement's surfaces are.
 */

import { z } from "zod";

// #region Tier 1's door
/**
 * What `comms.fn_write_mask_scope` is asked about: a project, or one of its stages, tickets, cohorts
 * or cohort sittings (each leads to its project), or a conversation the caller is in; and (PRD-D21) a
 * person the caller writes to as a marketplace pair (a quote, a discovery call), a service the caller
 * is buying (its brief and intake answers), or a calendar entry the caller is on (its words and the
 * notes on it).
 */
export const SURFACE_PHASE_KINDS = [
	"project",
	"stage",
	"ticket",
	"cohort",
	"sitting",
	"thread",
	"person",
	"blueprint",
	"event",
] as const;
export const SurfacePhaseKindSchema = z.enum(SURFACE_PHASE_KINDS);
export type SurfacePhaseKind = z.infer<typeof SurfacePhaseKindSchema>;

/**
 * What Tier 2 masks on a surface, as `comms.fn_write_mask_scope` answers (Decision #742 (a), extending
 * #683's "Financial always, contact unlocks" beyond chat): `all`, every contact and financial category,
 * while the engagement is protected; `financial`, the financial ones (`PII_FINANCIAL_CATEGORIES`) in
 * every other phase, the Unlock included; `none` where no counterparty reads the text (a personal
 * project, an entity channel).
 */
export const SURFACE_MASK_SCOPES = ["all", "financial", "none"] as const;
export const SurfaceMaskScopeSchema = z.enum(SURFACE_MASK_SCOPES);
export type SurfaceMaskScope = z.infer<typeof SurfaceMaskScopeSchema>;
// #endregion

// #region Attachment names
/** At most this many files are named in one call (`comms.attachment_names`). */
export const ATTACHMENT_NAMES_MAX = 200;

/**
 * One row `comms.attachment_names` answers: a file the caller can read, under the names they may be
 * shown. Both names are masked (the extension kept) to anyone but the owner's side once the file was
 * shared into an engagement: every contact and financial detail while it is protected, the financial
 * ones in every phase (Decision #742 (a)); a file the caller cannot read has no row.
 */
export const AttachmentNameRowSchema = z.object({
	file_id: z.string().uuid(),
	display_name: z.string().nullable(),
	original_name: z.string().nullable(),
});
export type AttachmentNameRow = z.infer<typeof AttachmentNameRowSchema>;
// #endregion
