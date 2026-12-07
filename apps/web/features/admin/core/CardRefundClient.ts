import { invalidateWalletCache } from "@features/wallet/core/wallet-invalidate.ts";
import type { CardRefundInput, CardRefundQuote, CardRefundView } from "@projective/types/finance";
import { apiFetch } from "@web/utils/api-client.ts";

/** The soft envelope every refund call resolves to — a failure is a sentence, never a throw. */
export interface RefundResult<T> {
	ok: boolean;
	message?: string;
	errors?: Record<string, string>;
	details?: Record<string, string | number | boolean | null>;
	data?: T;
}

async function call<T>(path: string, init?: RequestInit): Promise<RefundResult<T>> {
	try {
		const res = await apiFetch(path, {
			...init,
			headers: {
				accept: "application/json",
				...(init?.body ? { "content-type": "application/json" } : {}),
			},
		});
		const body = await res.json().catch(() => null);
		if (body && typeof body.ok === "boolean") {
			// A refund moves money: the wallet's cached reads are re-read next time.
			if (body.ok && init?.method && init.method !== "GET") invalidateWalletCache();
			return body as RefundResult<T>;
		}
		return { ok: false, message: "Unexpected response from the refunds service." };
	} catch {
		return { ok: false, message: "Network error — please try again." };
	}
}

/**
 * CardRefundClient — the dumb client service behind `/admin/ledger`'s refund dialog (FBP MR3). It builds
 * a URL or a JSON body and calls `/api/finance/payments/:id/refund`; who may refund, how much and what
 * the wallet gives back are the database's.
 */
export const CardRefundClient = {
	/** Where a payment's refund stands: by its id or its PaymentIntent (`pi_…`). */
	quote(payment: string): Promise<RefundResult<CardRefundQuote>> {
		return call(`/api/finance/payments/${encodeURIComponent(payment.trim())}/refund`);
	},

	/** Ask for a refund. The same attempt key never asks twice. */
	refund(paymentId: string, input: CardRefundInput): Promise<RefundResult<CardRefundView>> {
		return call(`/api/finance/payments/${encodeURIComponent(paymentId)}/refund`, {
			method: "POST",
			body: JSON.stringify(input),
		});
	},
};
