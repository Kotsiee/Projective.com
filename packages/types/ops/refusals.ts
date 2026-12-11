/**
 * @projective/types/ops/refusals — the Zod SSOT for `ops.refusal_counts`, the Tier 1 refusal tally
 * (T&S P1d; Decision #340, ruling T4; Decision #147 (b)).
 *
 * When the send door's pre-filter refuses a protected-phase message, the refusal is counted per person,
 * UTC day, surface and category, and nothing else is kept: no text, no message, no counterpart. The one
 * writer is `ops.fn_count_refusal` (00001665), which counts only for `auth.uid()`; a person reads their
 * own rows and operators read all (00002019). Every list here mirrors a CHECK in
 * `00000013_tables_ops.sql`, value for value.
 */

import { z } from "zod";
import { PiiCategorySchema } from "../comms/pii.ts";

// #region Vocabulary
/**
 * Where a refusal happened: the one message send door, a hiring request's intro / cover note, or a
 * protected surface's write (T&S P2c): a ticket (its due-date note too), a submission or its review,
 * a paid revision request, a calendar entry (a cohort sitting's title, an entry's words and location, a
 * seat's or a proposed time's note), a group conversation's name; and (PRD-D21) a workload report's
 * reason, a status change's reason, the terms' addendum, a service's brief and intake answers, a sale
 * request, a quote or its offer, a discovery call.
 */
export const REFUSAL_SURFACES = [
	"message",
	"request",
	"ticket",
	"submission",
	"revision",
	"event",
	"conversation",
	"workload_report",
	"status_change",
	"project_terms",
	"service_intake",
	"sale_request",
	"quote",
	"discovery_call",
] as const;
export const RefusalSurface = z.enum(REFUSAL_SURFACES);
export type RefusalSurface = z.infer<typeof RefusalSurface>;
// #endregion

// #region Rows
/** One `ops.refusal_counts` row as PostgREST returns it. */
export const RefusalCountRowSchema = z.object({
	user_id: z.string().uuid(),
	day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
	surface: RefusalSurface,
	category: PiiCategorySchema,
	refusals: z.number().int().positive(),
});
export type RefusalCountRow = z.infer<typeof RefusalCountRowSchema>;

/** One day's count of one person's refusals on one surface for one category. */
export const RefusalCountSchema = z.object({
	userId: z.string().uuid(),
	/** The UTC day, `YYYY-MM-DD`. */
	day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
	surface: RefusalSurface,
	category: PiiCategorySchema,
	refusals: z.number().int().positive(),
});
export type RefusalCount = z.infer<typeof RefusalCountSchema>;

/** Map a stored row to its camel-case shape; a row that does not parse is refused, never guessed. */
export function refusalCountFromRow(row: unknown): RefusalCount | null {
	const parsed = RefusalCountRowSchema.safeParse(row);
	if (!parsed.success) return null;
	const r = parsed.data;
	return {
		userId: r.user_id,
		day: r.day,
		surface: r.surface,
		category: r.category,
		refusals: r.refusals,
	};
}
// #endregion
