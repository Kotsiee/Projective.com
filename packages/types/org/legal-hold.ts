import { z } from "zod";

/**
 * The legal-hold vault and the erasure tombstone (IDENTITY ERA4, Decision #631; Decision #336, ruling
 * I1 (a) and the backup statement, ⚖️ pending counsel). Row schemas for `security.legal_hold_identities`,
 * `security.erasure_log` and `security.erasure_log_exports` (`00000012_tables_security.sql`), pinned to
 * their columns by `identity-tables.contract.test.ts`. No client reads them; the service role does, for
 * the restore runbook and the erasure sweep's off-database copy (Decision #610 (B)).
 */

// #region Rows
/**
 * One person's legal hold: the id of the Vault secret holding their identity set, the jurisdiction the
 * retention dials are read with, and the dates the classes run from. Never a computed purge date.
 */
export const LegalHoldIdentityRowSchema = z.object({
	id: z.string().uuid(),
	subject_id: z.string().uuid(),
	vault_secret_id: z.string().uuid(),
	jurisdiction: z.string().regex(/^[A-Z]{2}$/).nullable(),
	relationship_ended_at: z.string(),
	ledger_year_ended_at: z.string().nullable(),
	dispute_closed_at: z.string().nullable(),
	is_seller: z.boolean(),
	created_at: z.string(),
});
export type LegalHoldIdentityRow = z.infer<typeof LegalHoldIdentityRowSchema>;

/**
 * One completed erasure: who, which scope, when, and nothing else. `erased_at` stays the database's
 * own string (microseconds included), because the export confirmation matches it exactly.
 */
export const ErasureLogRowSchema = z.object({
	subject_id: z.string().uuid(),
	scope: z.enum(["freelancer_profile", "account"]),
	erased_at: z.string().min(1),
});
export type ErasureLogRow = z.infer<typeof ErasureLogRowSchema>;

/** A tombstone the external bucket confirmed. */
export const ErasureLogExportRowSchema = ErasureLogRowSchema.extend({
	exported_at: z.string(),
});
export type ErasureLogExportRow = z.infer<typeof ErasureLogExportRowSchema>;
// #endregion
