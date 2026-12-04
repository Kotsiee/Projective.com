import type { ToastMessage } from "../types/mod.ts";

/**
 * toast-store — how one pushed message joins the shared toast stack.
 *
 * Kept apart from `islands/Toast.tsx` because that module imports its stylesheet, and a module graph
 * that reaches CSS cannot be loaded by `deno test`.
 */

// #region Upsert
/**
 * Put `next` into the stack. A new id is appended; an id already showing is swapped IN PLACE, keeping
 * its slot in the stack, so a caller that names its toast (a refusal pressed twice in a row) renews
 * one toast instead of stacking identical copies. The row notices the swap and restarts its
 * countdown (`Toast.tsx`, `ToastRow`).
 */
export function upsertToast(
	stack: readonly ToastMessage[],
	next: ToastMessage,
): ToastMessage[] {
	const at = stack.findIndex((t) => t.id === next.id);
	if (at === -1) return [...stack, next];
	return stack.map((t, i) => (i === at ? next : t));
}
// #endregion
