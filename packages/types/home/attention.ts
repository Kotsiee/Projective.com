import type { HomeAttentionItem, HomeUrgency } from "./view-model.ts";

/**
 * `home` attention — how pressing an item is, and the order the queue shows them in.
 *
 * One rule for every kind: an item past its deadline is overdue, an item whose deadline falls inside
 * the next {@link DUE_SOON_MS} is due soon, and everything else is open. The deadline is always one the
 * product already enforces (a submission's 14-day auto-approval, a claim's TTL, a report's 48-hour
 * window); nothing here invents one. Urgency is decided against the SERVER's clock and shipped, so
 * a client with a wrong clock cannot repaint the queue.
 */

// #region Urgency
/** How far ahead a deadline makes an item "due soon": one day. */
export const DUE_SOON_MS = 24 * 60 * 60 * 1000;

const URGENCY_RANK: Readonly<Record<HomeUrgency, number>> = { overdue: 0, due_soon: 1, open: 2 };

/** The urgency of an item with deadline `dueAt` (ISO, or `null` for none) at `now` (epoch ms). */
export function urgencyOf(dueAt: string | null, now: number): HomeUrgency {
	if (!dueAt) return "open";
	const due = Date.parse(dueAt);
	if (!Number.isFinite(due)) return "open";
	if (due <= now) return "overdue";
	return due - now <= DUE_SOON_MS ? "due_soon" : "open";
}
// #endregion

// #region Order
function instant(value: string | null): number {
	if (!value) return Number.POSITIVE_INFINITY;
	const at = Date.parse(value);
	return Number.isFinite(at) ? at : Number.POSITIVE_INFINITY;
}

/**
 * The queue's order: overdue, then due soon, then open; inside a band the nearest deadline first, then
 * whatever has waited longest, then the id — so two reads of the same rows always agree.
 */
export function compareAttention(a: HomeAttentionItem, b: HomeAttentionItem): number {
	return URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency] ||
		instant(a.dueAt) - instant(b.dueAt) ||
		instant(a.since) - instant(b.since) ||
		(a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/**
 * Stamp every item's urgency at `now`, drop repeats of one id (the first wins), and sort the queue.
 * Returns a new array; the input is not touched.
 */
export function rankAttention(
	items: readonly Omit<HomeAttentionItem, "urgency">[],
	now: number,
): HomeAttentionItem[] {
	const seen = new Set<string>();
	const ranked: HomeAttentionItem[] = [];
	for (const item of items) {
		if (seen.has(item.id)) continue;
		seen.add(item.id);
		ranked.push({ ...item, urgency: urgencyOf(item.dueAt, now) });
	}
	return ranked.sort(compareAttention);
}
// #endregion
