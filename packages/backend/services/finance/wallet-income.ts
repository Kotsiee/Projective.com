import {
	IncomeSource,
	type IncomeSourceRow,
	IncomeSourceRowSchema,
	type IncomeSourceSlice,
	type IncomeSourcesView,
} from "@projective/types/finance";
import { getUserClient } from "../../core/supabase.ts";
import { addGrain, localDay } from "./wallet-ledger.ts";
import { sumOf, type WalletContext } from "./wallet-scope.ts";

/**
 * wallet-income — where the wallet's earned money came from (Decision #680, the Home Analytics tab's
 * revenue mix), read by `finance.ledger_income_sources` (00001210) as the signed-in viewer.
 *
 * The database classes each earned line by what its record says it was paid for. This module only
 * converts each source's per-currency sums once into the viewer's currency, as the Activity
 * projection converts its buckets.
 */

// #region Window
/** The days the revenue mix covers: today and the twenty-nine before it, as the Activity `30d` window. */
export const INCOME_WINDOW_DAYS = 30;

/** The first calendar day of a window of `days` ending today in `timeZone`. Pure. */
export function incomeFirstDay(now: number, timeZone: string, days = INCOME_WINDOW_DAYS): string {
	return addGrain(localDay(now, timeZone), "day", -(Math.max(1, Math.trunc(days)) - 1));
}
// #endregion

// #region Projection
/**
 * The rows grouped by source, in {@link IncomeSource} order, with every source that earned nothing
 * left out. Pure.
 */
export function incomeSlicesOf(
	ctx: Pick<WalletContext, "money">,
	rows: readonly IncomeSourceRow[],
): { slices: IncomeSourceSlice[]; total: IncomeSourcesView["total"] } {
	const slices = IncomeSource.options.flatMap((source) => {
		const mine = rows.filter((r) => r.source === source && r.total_cents !== 0);
		if (mine.length === 0) return [];
		return [{
			source,
			amount: sumOf(ctx.money, mine.map((r) => ({ minor: r.total_cents, currency: r.currency }))),
			lines: mine.reduce((n, r) => n + r.line_count, 0),
		}];
	});
	const total = sumOf(ctx.money, rows.map((r) => ({ minor: r.total_cents, currency: r.currency })));
	return { slices, total };
}
// #endregion

// #region Read
function walletsInView(ctx: WalletContext): string[] {
	const accounts = ctx.target === "aggregate" ? ctx.accounts : [ctx.target];
	return [...new Set(accounts.flatMap((a) => a.rows.map((row) => row.id)))];
}

/**
 * The viewer's earnings by source over the last {@link INCOME_WINDOW_DAYS} days in their zone. A
 * wallet the viewer may not view contributes nothing (the function's own gate).
 */
export async function incomeSourcesOf(
	ctx: WalletContext,
	now: number = Date.now(),
): Promise<IncomeSourcesView> {
	const firstDay = incomeFirstDay(now, ctx.timezone);
	const ids = walletsInView(ctx);
	let rows: IncomeSourceRow[] = [];
	if (ids.length > 0) {
		const { data, error } = await getUserClient(ctx.actor.accessToken).schema("finance").rpc(
			"ledger_income_sources",
			{ p_wallet_ids: ids, p_first_day: firstDay, p_tz: ctx.timezone },
		);
		if (error) throw new Error(`finance.ledger_income_sources failed: ${error.message}`);
		rows = ((data ?? []) as unknown[]).map((raw) => IncomeSourceRowSchema.parse(raw));
	}
	return { firstDay, timezone: ctx.timezone, ...incomeSlicesOf(ctx, rows) };
}
// #endregion
