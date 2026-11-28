import type {
	BalanceAmount,
	BalanceTxnRead,
	StripeBalanceRead,
	StripeCounterpart,
	StripeReadPort,
	StripeSourceRead,
} from "./stripe-rails.ts";

/**
 * stripe-read-fixture — a fixture adapter of the reconciliation's read-only Stripe port (FBP MR5):
 * an account's balance, its balance transactions and the objects that exist, held in memory. It
 * serves `StripeReconciliationService.test.ts`; stripe-mock is stateless, so it can prove the calls
 * (`scripts/stripe-smoke.ts`) but never an identity, which needs an account whose figures agree.
 */

/** What one fixture account holds. */
export interface StripeFixture {
	livemode?: boolean;
	available: BalanceAmount[];
	pending?: BalanceAmount[];
	txns: BalanceTxnRead[];
	/** Objects (`pi_`, `re_`, `du_`, `tr_`) Stripe has, each with the balance transaction it moved. */
	objects?: Record<string, string | null>;
	/** Connected accounts: their balance and bank payouts in flight. */
	connected?: Record<
		string,
		{ available: BalanceAmount[]; pending?: BalanceAmount[]; inTransit?: BalanceAmount[] }
	>;
}

/** The port over a fixture. Lists newest first, as Stripe does. */
export function fixtureStripeReadPort(fixture: StripeFixture): StripeReadPort {
	return {
		balance(account?: string): Promise<StripeBalanceRead> {
			if (account) {
				const c = fixture.connected?.[account];
				if (!c) {
					return Promise.reject(
						Object.assign(new Error("No such account"), {
							statusCode: 404,
							type: "StripeInvalidRequestError",
						}),
					);
				}
				return Promise.resolve({
					livemode: fixture.livemode ?? false,
					available: c.available,
					pending: c.pending ?? [],
				});
			}
			return Promise.resolve({
				livemode: fixture.livemode ?? false,
				available: fixture.available,
				pending: fixture.pending ?? [],
			});
		},
		async *balanceTransactions(range) {
			const rows = fixture.txns
				.filter((t) =>
					t.created >= range.createdGte &&
					(range.createdLt === undefined || t.created < range.createdLt)
				)
				.sort((a, b) => b.created - a.created);
			for (const t of rows) yield t;
		},
		counterpart(objectId: string): Promise<StripeCounterpart> {
			const objects = fixture.objects ?? {};
			if (objectId in objects) {
				const txn = objects[objectId];
				return Promise.resolve({ found: txn !== null, balanceTransactionId: txn });
			}
			const named = fixture.txns.find((t) =>
				t.source?.id === objectId || t.source?.paymentIntent === objectId ||
				t.source?.transfer === objectId
			);
			return Promise.resolve({
				found: named !== undefined,
				balanceTransactionId: named?.id ?? null,
			});
		},
		payoutsInTransit(account: string): Promise<BalanceAmount[]> {
			return Promise.resolve(fixture.connected?.[account]?.inTransit ?? []);
		},
	};
}

/** A balance transaction for a fixture: `net` is amount − fee, the source optional. */
export function txn(
	t:
		& Partial<BalanceTxnRead>
		& Pick<BalanceTxnRead, "id" | "type" | "amountMinor" | "currency" | "created">,
): BalanceTxnRead {
	const fee = t.feeMinor ?? 0;
	return {
		reportingCategory: null,
		balanceType: "payments",
		exchangeRate: null,
		source: null,
		...t,
		feeMinor: fee,
		netMinor: t.netMinor ?? t.amountMinor - fee,
	};
}

/** A source object for a fixture line. */
export function source(
	s: Partial<StripeSourceRead> & Pick<StripeSourceRead, "id" | "object">,
): StripeSourceRead {
	return {
		amountMinor: null,
		currency: null,
		paymentIntent: null,
		charge: null,
		transfer: null,
		...s,
	};
}
