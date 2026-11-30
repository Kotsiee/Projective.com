import { assert, assertEquals } from "@std/assert";
import {
	type ReconciliationLedgerPort,
	type RecordAnswer,
	runReconciliation,
	StripeReconciliationService,
	toLedgerView,
	toReconciliationRead,
} from "./StripeReconciliationService.ts";
import { fixtureStripeReadPort, source, type StripeFixture, txn } from "./stripe-read-fixture.ts";
import { BALANCE_TRANSACTION_TREATMENT, treatmentOf } from "./stripe-reconcile.ts";
import type { LedgerView, Positions } from "./stripe-reconcile.ts";
import { balanceReadOf, balanceTxnOf, fromStripeAmount } from "./stripe-rails.ts";

/**
 * The external reconciliation over a fixture Stripe port and an in-memory ledger (FBP MR5; Decision
 * #460). stripe-mock is stateless, so an identity is proved here, on an account whose figures agree;
 * `stripe_reconciliation.sql` proves the doors and the view on the real database.
 */

// #region Fixtures
const T0 = Date.parse("2026-11-01T00:00:00Z") / 1000;
const NOW = new Date("2026-11-02T12:00:00Z");
const WINDOW_END = Date.parse("2026-11-02T11:00:00Z") / 1000;

/** An in-memory ledger: the given facts, the runs it recorded, the same window replayed. */
function memoryLedger(view: Partial<LedgerView>) {
	const runs = new Map<string, { answer: RecordAnswer; run: Record<string, unknown> }>();
	let last: { windowEnd: string; positions: Positions | null } = {
		windowEnd: new Date(0).toISOString(),
		positions: null,
	};
	const port: ReconciliationLedgerPort = {
		window: () => Promise.resolve(last),
		ledger: (_livemode, start, end) =>
			Promise.resolve({
				payments: [],
				subscriptionPayments: [],
				refunds: [],
				disputes: [],
				payouts: [],
				expected: [],
				connected: [],
				...view,
				windowFacts: (view.windowFacts ?? []).filter((f) =>
					Date.parse(f.at) >= Date.parse(start) && Date.parse(f.at) < Date.parse(end)
				),
			}),
		record(run) {
			const key = `${run.livemode}:${run.window_start}`;
			const seen = runs.get(key);
			if (seen) return Promise.resolve({ ...seen.answer, replayed: true });
			const identities = run.identities as { balanced: boolean }[];
			const items = run.items as unknown[];
			const gapCount = identities.filter((i) => !i.balanced).length;
			const answer: RecordAnswer = {
				runId: crypto.randomUUID(),
				replayed: false,
				status: gapCount > 0 ? "gaps" : items.length > 0 ? "items" : "clean",
				itemCount: items.length,
				gapCount,
			};
			runs.set(key, { answer, run });
			last = { windowEnd: String(run.window_end), positions: run.positions as Positions };
			return Promise.resolve(answer);
		},
	};
	return { port, runs };
}

const payment = (pi: string, currency: string, minor: number) => ({
	id: crypto.randomUUID(),
	providerRef: pi,
	status: "succeeded",
	currency,
	amountMinor: minor,
	receivedMinor: minor,
	credited: true,
	refundedMinor: 0,
	refundedUnledgeredMinor: 0,
});

const payout = (tr: string, currency: string, minor: number) => ({
	id: crypto.randomUUID(),
	providerRef: tr,
	amountMinor: minor,
	currency,
	status: "paid",
	reversedMinor: 0,
	destinationAccount: "acct_seller1",
});

/** A GBP charge of 1000 (fee 50), a transfer of 400 to a seller, and a Stripe fee of 10. */
function completeWindow(): { fixture: StripeFixture; view: Partial<LedgerView> } {
	const pay = payment("pi_a", "GBP", 1000);
	const po = payout("tr_a", "GBP", 400);
	return {
		fixture: {
			available: [{ currency: "GBP", minor: 540 }],
			txns: [
				txn({
					id: "txn_charge",
					type: "charge",
					amountMinor: 1000,
					feeMinor: 50,
					currency: "GBP",
					created: T0 + 60,
					source: source({
						id: "ch_a",
						object: "charge",
						amountMinor: 1000,
						currency: "GBP",
						paymentIntent: "pi_a",
					}),
				}),
				txn({
					id: "txn_transfer",
					type: "transfer",
					amountMinor: -400,
					currency: "GBP",
					created: T0 + 120,
					source: source({ id: "tr_a", object: "transfer", amountMinor: 400, currency: "GBP" }),
				}),
				txn({
					id: "txn_fee",
					type: "stripe_fee",
					amountMinor: -10,
					currency: "GBP",
					created: T0 + 180,
				}),
			],
		},
		view: {
			payments: [pay],
			payouts: [po],
			windowFacts: [
				{
					table: "inbound_payments",
					id: pay.id,
					ref: "pi_a",
					amountMinor: 1000,
					currency: "GBP",
					at: "2026-11-01T00:01:05Z",
				},
				{
					table: "payouts",
					id: po.id,
					ref: "tr_a",
					amountMinor: -400,
					currency: "GBP",
					at: "2026-11-01T00:02:00Z",
				},
			],
			expected: [{ currency: "GBP", expectedMinor: 600, heldMinor: 600 }],
		},
	};
}
// #endregion

// #region Acceptance
Deno.test("a complete window balances both identities, fees accounted", async () => {
	const { fixture, view } = completeWindow();
	const ledger = memoryLedger(view);
	const out = await runReconciliation({
		stripe: fixtureStripeReadPort(fixture),
		ledger: ledger.port,
	}, {
		livemode: false,
		now: NOW,
	});
	assertEquals(out.status, "clean");
	assertEquals(out.itemCount, 0);
	assertEquals(out.activityCount, 3);
	const gbp = out.identities.find((i) => i.currency === "GBP")!;
	assert(gbp.balanced);
	assertEquals(gbp.openingMinor, 0);
	assertEquals(gbp.activityNetMinor, 540);
	assertEquals(gbp.stripeEndMinor, 540);
	assertEquals(gbp.completenessGapMinor, 0);
	assertEquals(gbp.ledgerMinor, 600);
	assertEquals(gbp.feesMinor, -60, "the charge's fee and the Stripe fee, both out of the balance");
	assertEquals(gbp.expectedMinor, 540);
	assertEquals(gbp.expectedGapMinor, 0);
	assertEquals(out.windowEnd, new Date(WINDOW_END * 1000).toISOString());
});

Deno.test("a charge Stripe has and the ledger lacks (a lost payment_intent.succeeded) is one stripe_only item and a gap", async () => {
	const { fixture, view } = completeWindow();
	fixture.txns.push(txn({
		id: "txn_lost",
		type: "charge",
		amountMinor: 500,
		feeMinor: 20,
		currency: "GBP",
		created: T0 + 240,
		source: source({
			id: "ch_lost",
			object: "charge",
			amountMinor: 500,
			currency: "GBP",
			paymentIntent: "pi_lost",
		}),
	}));
	fixture.available = [{ currency: "GBP", minor: 1020 }];
	const ledger = memoryLedger(view);
	const out = await runReconciliation({
		stripe: fixtureStripeReadPort(fixture),
		ledger: ledger.port,
	}, {
		livemode: false,
		now: NOW,
	});
	assertEquals(out.status, "gaps");
	assertEquals(out.gapCount, 1);
	const items = [...ledger.runs.values()][0].run.items as Record<string, unknown>[];
	assertEquals(items.length, 1);
	assertEquals(items[0].kind, "stripe_only");
	assertEquals(items[0].detail, "no_ledger_payment");
	assertEquals(items[0].stripe_object_id, "ch_lost");
	assertEquals(items[0].stripe_amount_minor, 500);
	const gbp = out.identities.find((i) => i.currency === "GBP")!;
	assertEquals(gbp.completenessGapMinor, 0, "the activity list is still whole");
	assertEquals(gbp.expectedGapMinor, 500, "Stripe holds the lost charge the ledger never recorded");
	assert(!gbp.balanced);
});

Deno.test("a plan's paid invoice (SBP S4) matches its charge by PaymentIntent: no item, no gap", async () => {
	const { fixture, view } = completeWindow();
	fixture.txns.push(txn({
		id: "txn_plan",
		type: "charge",
		amountMinor: 500,
		feeMinor: 20,
		currency: "GBP",
		created: T0 + 240,
		source: source({
			id: "ch_plan",
			object: "charge",
			amountMinor: 500,
			currency: "GBP",
			paymentIntent: "pi_plan",
		}),
	}));
	fixture.available = [{ currency: "GBP", minor: 1020 }];
	const ledger = memoryLedger({
		...view,
		subscriptionPayments: [{
			id: "6f1f0d7e-2b0a-4c1e-9d6a-3b8e5f2a1c90",
			providerRef: "pi_plan",
			invoiceRef: "in_plan",
			currency: "GBP",
			amountMinor: 500,
		}],
		expected: (view.expected ?? []).map((e) =>
			e.currency === "GBP" ? { ...e, expectedMinor: e.expectedMinor + 500 } : e
		),
	});
	const out = await runReconciliation({
		stripe: fixtureStripeReadPort(fixture),
		ledger: ledger.port,
	}, {
		livemode: false,
		now: NOW,
	});
	assertEquals(out.gapCount, 0);
	const items = [...ledger.runs.values()][0].run.items as Record<string, unknown>[];
	assertEquals(items.length, 0);
	const gbp = out.identities.find((i) => i.currency === "GBP")!;
	assertEquals(gbp.expectedGapMinor, 0, "the books expect the plan's revenue Stripe holds");
	assert(gbp.balanced);
});

Deno.test("a payout whose transfer Stripe lacks is a ledger_only item", async () => {
	const { fixture, view } = completeWindow();
	const ghost = payout("tr_ghost", "GBP", 300);
	view.payouts = [...view.payouts!, ghost];
	view.windowFacts = [
		...view.windowFacts!,
		{
			table: "payouts",
			id: ghost.id,
			ref: "tr_ghost",
			amountMinor: -300,
			currency: "GBP",
			at: "2026-11-01T01:00:00Z",
		},
	];
	view.expected = [{ currency: "GBP", expectedMinor: 300, heldMinor: 300 }];
	fixture.objects = { tr_ghost: null };
	const ledger = memoryLedger(view);
	const out = await runReconciliation({
		stripe: fixtureStripeReadPort(fixture),
		ledger: ledger.port,
	}, {
		livemode: false,
		now: NOW,
	});
	const items = [...ledger.runs.values()][0].run.items as Record<string, unknown>[];
	assertEquals(
		items.map((i) => [i.kind, i.detail, i.ledger_table, i.ledger_id, i.stripe_object_id]),
		[
			["ledger_only", "no_stripe_transfer", "payouts", ghost.id, "tr_ghost"],
		],
	);
	assertEquals(
		out.identities[0].expectedGapMinor,
		300,
		"Stripe still holds what the ledger says it sent",
	);
});

Deno.test("a USD charge settled as GBP reconciles in GBP, with its rate recorded", async () => {
	const pay = payment("pi_usd", "USD", 1000);
	const fixture: StripeFixture = {
		available: [{ currency: "GBP", minor: 750 }],
		txns: [txn({
			id: "txn_usd",
			type: "charge",
			amountMinor: 790,
			feeMinor: 40,
			currency: "GBP",
			exchangeRate: 0.79,
			created: T0 + 60,
			source: source({
				id: "ch_usd",
				object: "charge",
				amountMinor: 1000,
				currency: "USD",
				paymentIntent: "pi_usd",
			}),
		})],
	};
	const ledger = memoryLedger({
		payments: [pay],
		windowFacts: [{
			table: "inbound_payments",
			id: pay.id,
			ref: "pi_usd",
			amountMinor: 1000,
			currency: "USD",
			at: "2026-11-01T00:01:05Z",
		}],
		expected: [{ currency: "USD", expectedMinor: 1000, heldMinor: 1000 }],
	});
	const out = await runReconciliation({
		stripe: fixtureStripeReadPort(fixture),
		ledger: ledger.port,
	}, {
		livemode: false,
		now: NOW,
	});
	assertEquals(out.status, "clean");
	assertEquals(
		out.identities.map((i) => i.currency),
		["GBP"],
		"USD is a ledger currency here, not a balance",
	);
	const gbp = out.identities[0];
	assert(gbp.balanced);
	assertEquals(gbp.ledgerMinor, 790, "the USD ledger money, carried at what it settled as");
	assertEquals(gbp.feesMinor, -40);
	assertEquals(gbp.rates, [{ from: "USD", rate: 0.79 }]);
	assertEquals(gbp.expectedGapMinor, 0);
});

Deno.test("re-running a window adds nothing", async () => {
	const { fixture, view } = completeWindow();
	const ledger = memoryLedger(view);
	const ports = { stripe: fixtureStripeReadPort(fixture), ledger: ledger.port };
	const first = await runReconciliation(ports, { livemode: false, now: NOW });
	const again = await runReconciliation(ports, {
		livemode: false,
		now: NOW,
		windowStart: first.windowStart,
		windowEnd: first.windowEnd,
	});
	assertEquals(ledger.runs.size, 1);
	assert(again.replayed);
	assertEquals(again.runId, first.runId);
});
// #endregion

// #region The chain, the tail, the types
Deno.test("the next window opens at the last one's end and balance; activity after the window waits for the next", async () => {
	const { fixture, view } = completeWindow();
	const ledger = memoryLedger(view);
	const ports = { stripe: fixtureStripeReadPort(fixture), ledger: ledger.port };
	await runReconciliation(ports, { livemode: false, now: NOW });
	// A refund of 100 lands after the first window: it is in the balance now, and in the next window.
	const refundId = crypto.randomUUID();
	view.refunds = [{
		id: refundId,
		providerRef: "re_late",
		paymentId: view.payments![0].id,
		paymentIntent: "pi_a",
		amountMinor: 100,
		currency: "GBP",
		status: "succeeded",
		reversed: false,
		paymentCredited: true,
	}];
	view.expected = [{ currency: "GBP", expectedMinor: 500, heldMinor: 500 }];
	fixture.txns.push(txn({
		id: "txn_refund",
		type: "refund",
		amountMinor: -100,
		currency: "GBP",
		created: WINDOW_END + 600,
		source: source({
			id: "re_late",
			object: "refund",
			amountMinor: 100,
			currency: "GBP",
			paymentIntent: "pi_a",
		}),
	}));
	fixture.available = [{ currency: "GBP", minor: 440 }];
	const second = await runReconciliation(ports, {
		livemode: false,
		now: new Date("2026-11-03T12:00:00Z"),
	});
	const gbp = second.identities[0];
	assertEquals(gbp.openingMinor, 540);
	assertEquals(gbp.activityNetMinor, -100);
	assertEquals(gbp.stripeEndMinor, 440);
	assert(gbp.balanced, "the refund matched card_refunds and both identities hold");
	assertEquals(second.itemCount, 0);
});

Deno.test("a window's balance excludes what came after it, while (b) compares now with now", async () => {
	const { fixture, view } = completeWindow();
	fixture.txns.push(txn({
		id: "txn_tail_fee",
		type: "stripe_fee",
		amountMinor: -5,
		currency: "GBP",
		created: WINDOW_END + 60,
	}));
	fixture.available = [{ currency: "GBP", minor: 535 }];
	const ledger = memoryLedger(view);
	const out = await runReconciliation({
		stripe: fixtureStripeReadPort(fixture),
		ledger: ledger.port,
	}, {
		livemode: false,
		now: NOW,
	});
	const gbp = out.identities[0];
	assertEquals(gbp.stripeEndMinor, 540);
	assertEquals(gbp.stripeNowMinor, 535);
	assertEquals(gbp.completenessGapMinor, 0);
	assertEquals(gbp.expectedGapMinor, 0);
	assertEquals(out.activityCount, 3, "the tail is the next window's");
});

Deno.test("a missing balance transaction breaks completeness", async () => {
	const { fixture, view } = completeWindow();
	fixture.available = [{ currency: "GBP", minor: 600 }];
	const out = await runReconciliation(
		{ stripe: fixtureStripeReadPort(fixture), ledger: memoryLedger(view).port },
		{ livemode: false, now: NOW },
	);
	assertEquals(out.identities[0].completenessGapMinor, 60);
	assert(!out.identities[0].balanced);
});

Deno.test("an unknown or unexpected type is an unclassified item, never skipped", async () => {
	const { fixture, view } = completeWindow();
	fixture.txns.push(
		txn({
			id: "txn_climate",
			type: "contribution",
			amountMinor: -7,
			currency: "GBP",
			created: T0 + 300,
		}),
		txn({
			id: "txn_new",
			type: "some_future_type",
			amountMinor: 3,
			currency: "GBP",
			created: T0 + 301,
		}),
	);
	fixture.available = [{ currency: "GBP", minor: 536 }];
	const ledger = memoryLedger(view);
	const out = await runReconciliation({
		stripe: fixtureStripeReadPort(fixture),
		ledger: ledger.port,
	}, {
		livemode: false,
		now: NOW,
	});
	const items = [...ledger.runs.values()][0].run.items as Record<string, unknown>[];
	assertEquals(items.map((i) => [i.kind, i.balance_transaction_id]).sort(), [
		["unclassified", "txn_climate"],
		["unclassified", "txn_new"],
	]);
	assertEquals(
		out.identities[0].expectedGapMinor,
		-4,
		"unexplained money is a gap, not part of the expected side",
	);
});

Deno.test("a connected account with a failed bank payout is compared with what the ledger says sits there", async () => {
	const { fixture, view } = completeWindow();
	view.connected = [{ account: "acct_seller1", currency: "GBP", expectedMinor: 400, payouts: 1 }];
	fixture.connected = {
		acct_seller1: {
			available: [{ currency: "GBP", minor: 250 }],
			inTransit: [{ currency: "GBP", minor: 100 }],
		},
	};
	const ledger = memoryLedger(view);
	await runReconciliation({ stripe: fixtureStripeReadPort(fixture), ledger: ledger.port }, {
		livemode: false,
		now: NOW,
	});
	const run = [...ledger.runs.values()][0].run;
	const items = run.items as Record<string, unknown>[];
	assertEquals(
		items.map((
			i,
		) => [i.kind, i.detail, i.stripe_object_id, i.stripe_amount_minor, i.ledger_amount_minor]),
		[
			["amount_mismatch", "connected_account", "acct_seller1", 350, 400],
		],
	);
	const snaps = run.snapshots as Record<string, unknown>[];
	assertEquals(snaps.map((s) => [s.account, s.currency, s.available_minor, s.in_transit_minor]), [
		[null, "GBP", 540, 0],
		["acct_seller1", "GBP", 250, 100],
	]);
});

Deno.test("a key's mode must be the balance's: a test run never reads a live balance", async () => {
	const { fixture, view } = completeWindow();
	fixture.livemode = true;
	let threw = false;
	try {
		await runReconciliation({
			stripe: fixtureStripeReadPort(fixture),
			ledger: memoryLedger(view).port,
		}, {
			livemode: false,
			now: NOW,
		});
	} catch {
		threw = true;
	}
	assert(threw);
});

Deno.test("every documented balance transaction type has a treatment", () => {
	assertEquals(Object.keys(BALANCE_TRANSACTION_TREATMENT).length, 52);
	assertEquals(treatmentOf("charge"), "charge");
	assertEquals(treatmentOf("payout"), "own_payout");
	assertEquals(treatmentOf("issuing_transaction"), "unclassified");
	assertEquals(treatmentOf("not_a_type"), "unclassified");
});
// #endregion

// #region Mapping and units
Deno.test("Stripe amounts read back into ledger minor units", () => {
	assertEquals(fromStripeAmount(500, "GBP"), 500);
	assertEquals(fromStripeAmount(500, "JPY"), 500);
	assertEquals(fromStripeAmount(-50000, "ISK"), -500);
	assertEquals(fromStripeAmount(12340, "KWD"), 12340);
});

Deno.test("an SDK balance and balance transaction reduce to the port's shapes", () => {
	assertEquals(
		balanceReadOf({
			livemode: false,
			available: [{ currency: "gbp", amount: 540 }],
			pending: [{ currency: "usd", amount: 10 }],
		}),
		{
			livemode: false,
			available: [{ currency: "GBP", minor: 540 }],
			pending: [{ currency: "USD", minor: 10 }],
		},
	);
	const t = balanceTxnOf({
		id: "txn_1",
		type: "charge",
		amount: 790,
		fee: 40,
		net: 750,
		currency: "gbp",
		exchange_rate: 0.79,
		created: 1,
		reporting_category: "charge",
		balance_type: "payments",
		source: { id: "ch_1", object: "charge", amount: 1000, currency: "usd", payment_intent: "pi_1" },
	});
	assertEquals(t.currency, "GBP");
	assertEquals(t.netMinor, 750);
	assertEquals(t.source, {
		id: "ch_1",
		object: "charge",
		amountMinor: 1000,
		currency: "USD",
		paymentIntent: "pi_1",
		charge: null,
		transfer: null,
	});
	assertEquals(
		balanceTxnOf({ id: "txn_2", type: "payout", amount: -5, currency: "gbp", source: "po_1" })
			.source?.id,
		"po_1",
	);
});

Deno.test("the door jsonb maps onto the ledger view and the operator read", () => {
	const view = toLedgerView({
		payments: [{
			id: "p",
			provider_ref: "pi_a",
			status: "succeeded",
			currency: "GBP",
			amount_minor: 5,
			received_minor: 5,
			credited: true,
			refunded_minor: 0,
			refunded_unledgered_minor: 0,
		}],
		expected: [{ currency: "GBP", expected_minor: 5, held_minor: 5 }],
	});
	assertEquals(view.payments[0].receivedMinor, 5);
	assertEquals(view.expected, [{ currency: "GBP", expectedMinor: 5, heldMinor: 5 }]);
	const read = toReconciliationRead({
		as_of: "2026-11-02T00:00:00Z",
		latest: {
			id: "r",
			livemode: false,
			window_start: "a",
			window_end: "b",
			status: "gaps",
			activity_count: 3,
			matched_count: 2,
			item_count: 1,
			gap_count: 1,
			created_at: "c",
			identities: [{
				currency: "GBP",
				balanced: false,
				expected_gap_minor: 500,
				rates: [],
				unconverted: [],
			}],
		},
		runs: [],
		snapshots: [],
		items: [{
			id: "i",
			run_id: "r",
			kind: "stripe_only",
			detail: "no_ledger_payment",
			stripe_object_id: "ch_lost",
			stripe_amount_minor: 500,
			stripe_currency: "GBP",
			created_at: "c",
		}],
		open_count: 1,
		resolved_count: 0,
	});
	assertEquals(read.latest?.identities[0].expectedGapMinor, 500);
	assertEquals(read.items[0].stripeAmountMinor, 500);
	assertEquals(read.items[0].ledgerAmountMinor, null);
});

Deno.test("the cron bearer: a wrong or missing token is refused", () => {
	assert(!StripeReconciliationService.isCronAuthorised(null));
	assert(!StripeReconciliationService.isCronAuthorised("Bearer wrong"));
});
// #endregion
