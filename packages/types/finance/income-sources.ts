import { z } from "zod";
import { currency, minorUnits, minorUnitsNonNeg } from "./common.ts";
import { MoneyAggregateSchema } from "./wallet.ts";

/**
 * finance income sources: where a wallet's earned money came from over a window (Decision #680, the
 * Analytics tab's revenue mix), from `finance.ledger_income_sources` (00001210).
 *
 * "Earned" is a credit under a reason `finance.fn_is_income_reason` names: money that has cleared its
 * pending window, net of the fee or commission withheld before it was credited. Each line is classed by
 * what the record says it was paid for, never apportioned:
 * - a product sale or royalty is `digital_products`;
 * - an escrow release whose project was bought from a listing (`projects.source_blueprint_id`) is
 *   `services`, and one whose project was not is `staged_projects`;
 * - a host's paid-call rail (`session_kind = 'consultation'`), or a line whose escrow, stage or project
 *   cannot be found, is `other`.
 */

// #region Income sources
/** What an earned line was paid for. */
export const IncomeSource = z.enum(["staged_projects", "services", "digital_products", "other"]);
export type IncomeSource = z.infer<typeof IncomeSource>;

/** One row of `finance.ledger_income_sources`, column for column (`bigint` arrives as a string). */
export const IncomeSourceRowSchema = z.object({
	source: IncomeSource,
	currency,
	total_cents: z.coerce.number().pipe(minorUnits),
	line_count: z.coerce.number().pipe(minorUnitsNonNeg),
});
export type IncomeSourceRow = z.infer<typeof IncomeSourceRowSchema>;

/** One source's earnings over the window, converted once into the viewer's currency. */
export const IncomeSourceSliceSchema = z.object({
	source: IncomeSource,
	amount: MoneyAggregateSchema,
	lines: minorUnitsNonNeg,
});
export type IncomeSourceSlice = z.infer<typeof IncomeSourceSliceSchema>;

/**
 * A wallet's earnings by source since `firstDay` (the viewer's local midnight).
 *
 * - `slices` lists only the sources that earned anything, in {@link IncomeSource} order.
 * - `total` is every source together. An origin currency no rate converts is left out of both and
 *   named in `total.excluded`.
 */
export const IncomeSourcesViewSchema = z.object({
	firstDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
	timezone: z.string().max(64),
	slices: z.array(IncomeSourceSliceSchema).max(IncomeSource.options.length),
	total: MoneyAggregateSchema,
});
export type IncomeSourcesView = z.infer<typeof IncomeSourcesViewSchema>;
// #endregion
