import type { StripeReconciliationItem } from "@projective/types/finance";
import { apiFetch } from "@web/utils/api-client.ts";

/** The soft envelope a resolve resolves to — a failure is a sentence, never a throw. */
export interface ResolveResult {
	ok: boolean;
	message?: string;
	errors?: Record<string, string>;
	data?: StripeReconciliationItem;
}

/**
 * ReconciliationClient — the dumb client service behind `/admin/ledger`'s Stripe section (FBP MR5,
 * Decision #460). It posts an operator's note to `/api/finance/reconciliation/items/:id/resolve`; who
 * may resolve, and that it moves no money, are the door's.
 */
export const ReconciliationClient = {
	/** Resolve one line with a note. */
	async resolve(itemId: string, note: string): Promise<ResolveResult> {
		try {
			const res = await apiFetch(
				`/api/finance/reconciliation/items/${encodeURIComponent(itemId)}/resolve`,
				{
					method: "POST",
					headers: { accept: "application/json", "content-type": "application/json" },
					body: JSON.stringify({ note }),
				},
			);
			const body = await res.json().catch(() => null);
			if (body && typeof body.ok === "boolean") return body as ResolveResult;
			return { ok: false, message: "Unexpected response from the reconciliation service." };
		} catch {
			return { ok: false, message: "Network error — please try again." };
		}
	},
};
