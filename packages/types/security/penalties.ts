/**
 * @projective/types/security/penalties — the Zod SSOT for `security.penalties` and the two moderation
 * penalty dials (T&S R4; Decisions #148 (d), #340 ruling T4, #625).
 *
 * A penalty is a record: it is issued, then it lapses (`expired`) or an operator reverses it; it is never
 * deleted. Every list here mirrors a CHECK in `00000012_tables_security.sql` or a literal in
 * `00001001_functions_security_context.sql`, value for value (`penalties.contract.test.ts`).
 */

import { z } from "zod";
import { REPORT_REASONS, ReportReason } from "../ops/reports.ts";

// #region Vocabulary
/** Who carries a penalty. A freelancer's is keyed by their user id, as their Standing row is. */
export const PENALTY_SUBJECT_TYPES = ["freelancer", "business", "user", "team"] as const;
export const PenaltySubjectType = z.enum(PENALTY_SUBJECT_TYPES);
export type PenaltySubjectType = z.infer<typeof PenaltySubjectType>;

/** What a penalty bears on: Standing (`trust_score`), the discovery rank, money or access. */
export const PENALTY_TYPES = [
	"discovery_rank",
	"trust_score",
	"monetary_fee",
	"suspension",
] as const;
export const PenaltyType = z.enum(PENALTY_TYPES);
export type PenaltyType = z.infer<typeof PenaltyType>;

/** What earned a penalty. `content_report` and `pii_violation` point `source_id` at an `ops.reports` row. */
export const PENALTY_SOURCE_TYPES = [
	"workload_report",
	"dispute",
	"no_show",
	"pii_violation",
	"manual",
	"content_report",
] as const;
export const PenaltySourceType = z.enum(PENALTY_SOURCE_TYPES);
export type PenaltySourceType = z.infer<typeof PenaltySourceType>;

/** A penalty's lifecycle: `active` → `expired` (its lapse) | `reversed` (an operator), both final. */
export const PENALTY_STATUSES = ["active", "expired", "reversed"] as const;
export const PenaltyStatus = z.enum(PENALTY_STATUSES);
export type PenaltyStatus = z.infer<typeof PenaltyStatus>;
// #endregion

// #region Row
/** One `security.penalties` row, column for column (00000012). */
export const PenaltyRowSchema = z.object({
	id: z.string().uuid(),
	subject_type: PenaltySubjectType,
	subject_id: z.string().uuid(),
	penalty_type: PenaltyType,
	source_type: PenaltySourceType,
	source_id: z.string().uuid().nullable(),
	severity: z.coerce.number().min(0),
	amount_cents: z.coerce.number().int().nullable(),
	currency: z.string().regex(/^[A-Z]{3}$/).nullable(),
	reason: z.string().nullable(),
	status: PenaltyStatus,
	issued_by: z.string().uuid().nullable(),
	issued_at: z.string(),
	expires_at: z.string().nullable(),
	reversed_at: z.string().nullable(),
});
export type PenaltyRow = z.infer<typeof PenaltyRowSchema>;
// #endregion

// #region Content penalties
/** The report reasons whose penalty is a `pii_violation`: contact or payment taken off the platform. */
export const PII_VIOLATION_REASONS = [
	"contact_leakage",
	"evasion_fragmentation",
] as const satisfies readonly ReportReason[];

/** The source an actioned report's penalty records (`security.fn_issue_content_penalty`). */
export function contentPenaltySource(reason: ReportReason): "pii_violation" | "content_report" {
	return (PII_VIOLATION_REASONS as readonly string[]).includes(reason)
		? "pii_violation"
		: "content_report";
}

/** One reason's default: Standing points off the 0–100 score, and days before it lapses (null: never). */
export const ModerationPenaltyDefaultSchema = z.object({
	severity: z.number().positive(),
	days: z.number().int().positive().nullable(),
});
export type ModerationPenaltyDefault = z.infer<typeof ModerationPenaltyDefaultSchema>;

/** `moderation_penalty_defaults`: every report reason has its default (00005001). */
export const ModerationPenaltyDefaultsSchema = z.record(
	ReportReason,
	ModerationPenaltyDefaultSchema,
);
export type ModerationPenaltyDefaults = z.infer<typeof ModerationPenaltyDefaultsSchema>;

/** `moderation_penalty_max`: the most a reviewer may set on one content penalty. */
export const ModerationPenaltyMaxSchema = z.object({
	severity: z.number().positive(),
	days: z.number().int().positive(),
});
export type ModerationPenaltyMax = z.infer<typeof ModerationPenaltyMaxSchema>;

/** The ceiling the writer applies when `moderation_penalty_max` is missing. */
export const MODERATION_PENALTY_MAX_FALLBACK: ModerationPenaltyMax = { severity: 50, days: 730 };

/** Every reason a default must cover: the whole report vocabulary, detector-only reasons included. */
export const MODERATION_PENALTY_REASONS = REPORT_REASONS;
// #endregion
