import {
	ResolveReconciliationItemSchema,
	type StripeReconciliationIdentity,
	type StripeReconciliationItem,
	type StripeReconciliationOutcome,
	type StripeReconciliationRead,
} from "@projective/types/finance";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import type { ReadActor } from "../read-actor.ts";
import { getServiceClient, getUserClient, isFinanceBackendLive } from "../../core/supabase.ts";
import { getStripe, isPaymentsLive, stripeSettings } from "../../core/stripe.ts";
import { isBearerAuthorised } from "../../core/bearer.ts";
import { serverEnv } from "../../core/env.ts";
import {
	type BalanceTxnRead,
	classifyStripeError,
	type StripeReadPort,
	stripeReadPort,
} from "./stripe-rails.ts";
import {
	classify,
	computeIdentities,
	connectedItem,
	ledgerOnlyItem,
	type LedgerView,
	type Positions,
	type ReconciliationItem,
	refsOf,
	unseenFacts,
} from "./stripe-reconcile.ts";

/**
 * StripeReconciliationService — the external reconciliation (FBP MR5; Decision #460; audits/finance.md L6).
 * Once a day (`POST /api/finance/cron/stripe-reconcile`, job `finance-stripe-reconcile`) it reads what
 * the platform's Stripe balance holds and every balance transaction since the last run, through a
 * READ-ONLY port ({@link StripeReadPort}: no method can create, update or delete anything), asks the
 * ledger what it says (`finance.stripe_reconciliation_ledger`), matches the two line by line and in
 * total (`stripe-reconcile.ts`), checks the connected accounts with money waiting (Decision #337, ruling
 * M9), and records the run (`finance.record_stripe_reconciliation`), which writes one
 * `finance.stripe_reconciliation` error per currency with a gap for MR4's alerts (#507). Nothing is
 * ever corrected: an operator resolves an item with a note on `/admin/ledger`.
 *
 * A run reconciles the mode its key belongs to: a test key reconciles test mode only, and
 * `core/stripe.ts` refuses a live key outside production.
 */

// #region Ports
/** The ledger's three service doors, as the run uses them. */
export interface ReconciliationLedgerPort {
	/** Where the next window of a mode starts, and the positions the last run left. */
	window(livemode: boolean): Promise<{ windowEnd: string; positions: Positions | null }>;
	/** What the ledger says about one window and the Stripe ids its activity named. */
	ledger(
		livemode: boolean,
		windowStart: string,
		windowEnd: string,
		refs: ReturnType<typeof refsOf>,
	): Promise<LedgerView>;
	/** Record a run, all of it or none; the same window replays. */
	record(run: Record<string, unknown>): Promise<RecordAnswer>;
}

/** `finance.record_stripe_reconciliation`'s answer. */
export interface RecordAnswer {
	runId: string;
	replayed: boolean;
	status: "clean" | "items" | "gaps";
	itemCount: number;
	gapCount: number;
}

/** The two ports a run reads and writes through. */
export interface ReconciliationPorts {
	stripe: StripeReadPort;
	ledger: ReconciliationLedgerPort;
}

/** Options of one run. */
export interface ReconcileOptions {
	livemode: boolean;
	/** The clock (tests). The window ends an hour before it. */
	now?: Date;
	/** An explicit window: re-running one that was recorded replays it and adds nothing. */
	windowStart?: string;
	windowEnd?: string;
	/** Where a ledger currency settles before any line shows where: the platform's own (GB, #423 (B)). */
	defaultCurrency?: string;
}
// #endregion

// #region Mapping (door jsonb ⇄ TS)
type Raw = Record<string, unknown>;
const n = (v: unknown): number => Number(v ?? 0);
const s = (v: unknown): string => String(v ?? "");
const sn = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const arr = (v: unknown): Raw[] => (Array.isArray(v) ? v as Raw[] : []);

/** `finance.stripe_reconciliation_ledger`'s jsonb onto {@link LedgerView} (pure). */
export function toLedgerView(raw: unknown): LedgerView {
	const r = (raw ?? {}) as Raw;
	return {
		payments: arr(r.payments).map((p) => ({
			id: s(p.id),
			providerRef: s(p.provider_ref),
			status: s(p.status),
			currency: s(p.currency).trim(),
			amountMinor: n(p.amount_minor),
			receivedMinor: p.received_minor === null || p.received_minor === undefined
				? null
				: n(p.received_minor),
			credited: p.credited === true,
			refundedMinor: n(p.refunded_minor),
			refundedUnledgeredMinor: n(p.refunded_unledgered_minor),
		})),
		subscriptionPayments: arr(r.subscription_payments).map((x) => ({
			id: s(x.id),
			providerRef: s(x.provider_ref),
			invoiceRef: s(x.invoice_ref),
			currency: s(x.currency).trim(),
			amountMinor: n(x.amount_minor),
		})),
		refunds: arr(r.refunds).map((x) => ({
			id: s(x.id),
			providerRef: s(x.provider_ref),
			paymentId: s(x.payment_id),
			paymentIntent: sn(x.payment_intent),
			amountMinor: n(x.amount_minor),
			currency: s(x.currency).trim(),
			status: s(x.status),
			reversed: x.reversed === true,
			paymentCredited: x.payment_credited === true,
		})),
		disputes: arr(r.disputes).map((d) => ({
			id: s(d.id),
			providerRef: s(d.provider_ref),
			amountMinor: n(d.amount_minor),
			currency: s(d.currency).trim(),
			status: s(d.status),
			withdrawn: d.withdrawn === true,
			reinstated: d.reinstated === true,
		})),
		payouts: arr(r.payouts).map((p) => ({
			id: s(p.id),
			providerRef: s(p.provider_ref),
			amountMinor: n(p.amount_minor),
			currency: s(p.currency).trim(),
			status: s(p.status),
			reversedMinor: n(p.reversed_minor),
			destinationAccount: sn(p.destination_account),
		})),
		windowFacts: arr(r.window_facts).map((f) => ({
			table: s(f.table) as LedgerView["windowFacts"][number]["table"],
			id: s(f.id),
			ref: s(f.ref),
			amountMinor: n(f.amount_minor),
			currency: s(f.currency).trim(),
			at: s(f.at),
		})),
		expected: arr(r.expected).map((e) => ({
			currency: s(e.currency).trim(),
			expectedMinor: n(e.expected_minor),
			heldMinor: n(e.held_minor),
		})),
		connected: arr(r.connected).map((c) => ({
			account: s(c.account),
			currency: s(c.currency).trim(),
			expectedMinor: n(c.expected_minor),
			payouts: n(c.payouts),
		})),
	};
}

function itemToRow(i: ReconciliationItem): Raw {
	return {
		kind: i.kind,
		detail: i.detail,
		stripe_object_id: i.stripeObjectId,
		balance_transaction_id: i.balanceTransactionId,
		stripe_type: i.stripeType,
		ledger_table: i.ledgerTable,
		ledger_id: i.ledgerId,
		stripe_amount_minor: i.stripeAmountMinor,
		stripe_currency: i.stripeCurrency,
		ledger_amount_minor: i.ledgerAmountMinor,
		ledger_currency: i.ledgerCurrency,
		exchange_rate: i.exchangeRate,
	};
}

function identityToRow(i: StripeReconciliationIdentity): Raw {
	return {
		currency: i.currency,
		balanced: i.balanced,
		opening_minor: i.openingMinor,
		activity_net_minor: i.activityNetMinor,
		stripe_end_minor: i.stripeEndMinor,
		stripe_now_minor: i.stripeNowMinor,
		completeness_gap_minor: i.completenessGapMinor,
		ledger_minor: i.ledgerMinor,
		fees_minor: i.feesMinor,
		own_payouts_minor: i.ownPayoutsMinor,
		adjustments_minor: i.adjustmentsMinor,
		expected_minor: i.expectedMinor,
		expected_gap_minor: i.expectedGapMinor,
		rates: i.rates,
		unconverted: i.unconverted,
	};
}

/** A stored identity (snake_case jsonb) back onto the TS shape (pure). */
export function toIdentity(raw: Raw): StripeReconciliationIdentity {
	return {
		currency: s(raw.currency),
		balanced: raw.balanced === true,
		openingMinor: n(raw.opening_minor),
		activityNetMinor: n(raw.activity_net_minor),
		stripeEndMinor: n(raw.stripe_end_minor),
		stripeNowMinor: n(raw.stripe_now_minor),
		completenessGapMinor: n(raw.completeness_gap_minor),
		ledgerMinor: n(raw.ledger_minor),
		feesMinor: n(raw.fees_minor),
		ownPayoutsMinor: n(raw.own_payouts_minor),
		adjustmentsMinor: n(raw.adjustments_minor),
		expectedMinor: n(raw.expected_minor),
		expectedGapMinor: n(raw.expected_gap_minor),
		rates: arr(raw.rates).map((r) => ({ from: s(r.from), rate: n(r.rate) })),
		unconverted: arr(raw.unconverted).map((u) => ({ currency: s(u.currency), minor: n(u.minor) })),
	};
}

function toItem(raw: Raw): StripeReconciliationItem {
	const num = (v: unknown) => (v === null || v === undefined ? null : n(v));
	return {
		id: s(raw.id),
		runId: s(raw.run_id),
		kind: s(raw.kind) as StripeReconciliationItem["kind"],
		detail: s(raw.detail),
		stripeObjectId: sn(raw.stripe_object_id),
		balanceTransactionId: sn(raw.balance_transaction_id),
		stripeType: sn(raw.stripe_type),
		ledgerTable: sn(raw.ledger_table) as StripeReconciliationItem["ledgerTable"],
		ledgerId: sn(raw.ledger_id),
		stripeAmountMinor: num(raw.stripe_amount_minor),
		stripeCurrency: sn(raw.stripe_currency)?.trim() ?? null,
		ledgerAmountMinor: num(raw.ledger_amount_minor),
		ledgerCurrency: sn(raw.ledger_currency)?.trim() ?? null,
		exchangeRate: num(raw.exchange_rate),
		note: sn(raw.note),
		resolvedAt: sn(raw.resolved_at),
		resolvedBy: sn(raw.resolved_by),
		createdAt: s(raw.created_at),
	};
}

function toRunView(raw: Raw) {
	return {
		id: s(raw.id),
		livemode: raw.livemode === true,
		windowStart: s(raw.window_start),
		windowEnd: s(raw.window_end),
		status: s(raw.status) as "clean" | "items" | "gaps",
		activityCount: n(raw.activity_count),
		matchedCount: n(raw.matched_count),
		itemCount: n(raw.item_count),
		gapCount: n(raw.gap_count),
		createdAt: s(raw.created_at),
	};
}

/** `finance.read_stripe_reconciliation()`'s jsonb onto {@link StripeReconciliationRead} (pure). */
export function toReconciliationRead(raw: unknown): StripeReconciliationRead {
	const r = (raw ?? {}) as Raw;
	const latest = r.latest && typeof r.latest === "object" ? r.latest as Raw : null;
	return {
		asOf: s(r.as_of) || new Date(0).toISOString(),
		latest: latest
			? { ...toRunView(latest), identities: arr(latest.identities).map(toIdentity) }
			: null,
		runs: arr(r.runs).map(toRunView),
		snapshots: arr(r.snapshots).map((x) => ({
			account: sn(x.account),
			currency: s(x.currency).trim(),
			asOf: s(x.as_of),
			availableMinor: n(x.available_minor),
			pendingMinor: n(x.pending_minor),
			inTransitMinor: n(x.in_transit_minor),
			tailNetMinor: n(x.tail_net_minor),
		})),
		items: arr(r.items).map(toItem),
		openCount: n(r.open_count),
		resolvedCount: n(r.resolved_count),
	};
}
// #endregion

// #region The run
const HOUR_MS = 60 * 60 * 1000;
/** At most this many ledger facts are looked up at Stripe in one run; the rest wait for the next. */
const MAX_COUNTERPART_LOOKUPS = 500;

async function collect(it: AsyncIterable<BalanceTxnRead>): Promise<BalanceTxnRead[]> {
	const out: BalanceTxnRead[] = [];
	for await (const t of it) out.push(t);
	return out;
}

const seconds = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const wholeSecond = (ms: number) => new Date(Math.floor(ms / 1000) * 1000).toISOString();

/**
 * One reconciliation over the given ports: read Stripe (the snapshot, the window's activity, the
 * activity after it), read the ledger, match, check the connected accounts, compute both identities and
 * record the run. Exported for the fixture tests and the smoke; {@link StripeReconciliationService.reconcile}
 * is the live entry point.
 */
export async function runReconciliation(
	ports: ReconciliationPorts,
	opts: ReconcileOptions,
): Promise<StripeReconciliationOutcome> {
	const now = opts.now ?? new Date();
	const last = await ports.ledger.window(opts.livemode);
	const windowStart = opts.windowStart ?? new Date(last.windowEnd).toISOString();
	const windowEnd = opts.windowEnd ?? wholeSecond(now.getTime() - HOUR_MS);
	const empty = (status: StripeReconciliationOutcome["status"]): StripeReconciliationOutcome => ({
		runId: null,
		replayed: false,
		livemode: opts.livemode,
		windowStart,
		windowEnd,
		status,
		activityCount: 0,
		itemCount: 0,
		gapCount: 0,
		identities: [],
	});
	if (Date.parse(windowEnd) <= Date.parse(windowStart)) return empty(null);

	const snapshot = await ports.stripe.balance();
	if (snapshot.livemode !== opts.livemode) {
		throw new Error(
			`Stripe answered in ${snapshot.livemode ? "live" : "test"} mode for a ${
				opts.livemode ? "live" : "test"
			} run.`,
		);
	}
	const asOf = now.toISOString();
	const activity = await collect(
		ports.stripe.balanceTransactions({
			createdGte: seconds(windowStart),
			createdLt: seconds(windowEnd),
		}),
	);
	const tail = await collect(ports.stripe.balanceTransactions({ createdGte: seconds(windowEnd) }));
	const view = await ports.ledger.ledger(
		opts.livemode,
		windowStart,
		windowEnd,
		refsOf([...activity, ...tail]),
	);

	const { lines, items } = classify(activity, view);
	const { lines: tailLines } = classify(tail, view);

	// The ledger's facts in the window that no listed line named: each is looked up at Stripe.
	for (
		const fact of unseenFacts(view.windowFacts, [...activity, ...tail]).slice(
			0,
			MAX_COUNTERPART_LOOKUPS,
		)
	) {
		const found = await ports.stripe.counterpart(fact.ref);
		if (!found.found) items.push(ledgerOnlyItem(fact));
	}

	// Connected accounts with money waiting: the ledger's figure against Stripe's (available + pending +
	// its own bank payouts in flight), each currency a snapshot row.
	const snapshots: Raw[] = [
		...new Set([...snapshot.available, ...snapshot.pending].map((a) => a.currency)),
	].sort().map((currency) => ({
		as_of: asOf,
		account: null,
		currency,
		available_minor: snapshot.available.filter((a) => a.currency === currency).reduce(
			(t, a) => t + a.minor,
			0,
		),
		pending_minor: snapshot.pending.filter((a) => a.currency === currency).reduce(
			(t, a) => t + a.minor,
			0,
		),
		in_transit_minor: 0,
		tail_net_minor: tail.filter((t) =>
			t.currency === currency && (t.balanceType ?? "payments") === "payments"
		)
			.reduce((sum, t) => sum + t.netMinor, 0),
	}));
	for (const account of [...new Set(view.connected.map((c) => c.account))]) {
		const rows = view.connected.filter((c) => c.account === account);
		try {
			const bal = await ports.stripe.balance(account);
			const transit = await ports.stripe.payoutsInTransit(account);
			const sum = (xs: { currency: string; minor: number }[], c: string) =>
				xs.filter((x) => x.currency === c).reduce((t, x) => t + x.minor, 0);
			for (const row of rows) {
				const available = sum(bal.available, row.currency);
				const pending = sum(bal.pending, row.currency);
				const inTransit = sum(transit, row.currency);
				snapshots.push({
					as_of: asOf,
					account,
					currency: row.currency,
					available_minor: available,
					pending_minor: pending,
					in_transit_minor: Math.max(inTransit, 0),
					tail_net_minor: 0,
				});
				const it = connectedItem(row, available + pending + inTransit);
				if (it) items.push(it);
			}
		} catch (error) {
			const failure = classifyStripeError(error);
			if (failure.kind === "misconfigured") throw error;
			for (const row of rows) {
				items.push({
					kind: "amount_mismatch",
					detail: "connected_unreadable",
					stripeObjectId: account,
					balanceTransactionId: null,
					stripeType: null,
					ledgerTable: null,
					ledgerId: null,
					stripeAmountMinor: null,
					stripeCurrency: null,
					ledgerAmountMinor: row.expectedMinor,
					ledgerCurrency: row.currency,
					exchangeRate: null,
				});
			}
		}
	}

	const { identities, positions } = computeIdentities({
		previous: last.positions,
		snapshot,
		tail: tailLines,
		lines,
		expected: view.expected,
		defaultCurrency: opts.defaultCurrency ?? "GBP",
	});

	const answer = await ports.ledger.record({
		livemode: opts.livemode,
		window_start: windowStart,
		window_end: windowEnd,
		activity_count: activity.length,
		matched_count: lines.filter((l) => l.matched).length,
		identities: identities.map(identityToRow),
		positions,
		snapshots,
		items: items.map(itemToRow),
	});
	return {
		runId: answer.runId,
		replayed: answer.replayed,
		livemode: opts.livemode,
		windowStart,
		windowEnd,
		status: answer.status,
		activityCount: activity.length,
		itemCount: answer.itemCount,
		gapCount: answer.gapCount,
		identities,
	};
}
// #endregion

// #region The live ledger port
/** The ledger port over the service-role client (the three doors are service role only). */
export function liveLedgerPort(): ReconciliationLedgerPort {
	const db = () => getServiceClient().schema("finance");
	return {
		async window(livemode) {
			const { data, error } = await db().rpc("stripe_reconciliation_window", {
				p_livemode: livemode,
			});
			if (error) throw new Error(`stripe_reconciliation_window: ${error.message}`);
			const r = (data ?? {}) as Raw;
			return { windowEnd: s(r.window_end), positions: (r.positions ?? null) as Positions | null };
		},
		async ledger(livemode, windowStart, windowEnd, refs) {
			const { data, error } = await db().rpc("stripe_reconciliation_ledger", {
				p_livemode: livemode,
				p_window_start: windowStart,
				p_window_end: windowEnd,
				p_refs: refs,
			});
			if (error) throw new Error(`stripe_reconciliation_ledger: ${error.message}`);
			return toLedgerView(data);
		},
		async record(run) {
			const { data, error } = await db().rpc("record_stripe_reconciliation", { p_run: run });
			if (error) throw new Error(`record_stripe_reconciliation: ${error.message}`);
			const r = (data ?? {}) as Raw;
			return {
				runId: s(r.run_id),
				replayed: r.replayed === true,
				status: s(r.status) as RecordAnswer["status"],
				itemCount: n(r.item_count),
				gapCount: n(r.gap_count),
			};
		},
	};
}
// #endregion

// #region The service
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The external reconciliation's entry points: the cron run, the operator's read and resolve. */
export const StripeReconciliationService = {
	/** The scheduler's bearer (`FINANCE_CRON_SECRET`), compared in constant time. */
	isCronAuthorised(authorization: string | null): boolean {
		return isBearerAuthorised(authorization, serverEnv().financeCronSecret);
	},

	/**
	 * Reconcile the next window (or an explicit one) in the mode of this process's key. 503 when the
	 * finance backend or Stripe is not connected here; 502 when Stripe or the ledger cannot be read.
	 * Never throws into the route.
	 */
	async reconcile(
		opts: { windowStart?: string; windowEnd?: string } = {},
	): Promise<ServiceResult<StripeReconciliationOutcome>> {
		const settings = stripeSettings();
		if (!isPaymentsLive() || !settings) {
			return fail(503, {
				message: "The Stripe reconciliation isn't connected in this environment.",
			});
		}
		try {
			const outcome = await runReconciliation(
				{ stripe: stripeReadPort(getStripe()), ledger: liveLedgerPort() },
				{ livemode: settings.mode === "live", ...opts },
			);
			return ok(outcome);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			console.error("[finance:stripe-reconcile]", message);
			if (/window_gap/.test(message)) {
				return fail(409, { message: "That window does not start where the last run ended." });
			}
			return fail(502, { message: "The Stripe reconciliation couldn't run just now." });
		}
	},

	/** The `/admin/ledger` Stripe section, for an operator: 403 for anyone else, 401 with no session. */
	async read(actor: ReadActor): Promise<ServiceResult<StripeReconciliationRead>> {
		if (!isFinanceBackendLive()) {
			return fail(503, { message: "The Stripe reconciliation needs the live database." });
		}
		if (!actor.accessToken) return fail(401, { message: "Sign in to continue." });
		try {
			const { data, error } = await getUserClient(actor.accessToken).schema("finance").rpc(
				"read_stripe_reconciliation",
			);
			if (error) {
				if (error.code === "42501") return fail(403, { message: error.message });
				return fail(502, { message: "That couldn't be read just now. Please try again." });
			}
			return ok(toReconciliationRead(data));
		} catch (error) {
			console.error(
				"[finance:stripe-reconcile:read]",
				error instanceof Error ? error.message : error,
			);
			return fail(503, {
				message: "We couldn't reach the ledger just now. Try again in a moment.",
			});
		}
	},

	/**
	 * An operator resolves an item with a note. Writes the note, who and when; moves no money. 404 for an
	 * unknown item (and for anyone but an operator, so the item is not confirmed to exist), 409 once it
	 * is resolved, 422 for a missing or over-long note.
	 */
	async resolveItem(
		actor: ReadActor,
		itemId: string,
		body: unknown,
	): Promise<ServiceResult<StripeReconciliationItem>> {
		if (!isFinanceBackendLive()) {
			return fail(503, { message: "The Stripe reconciliation needs the live database." });
		}
		if (!actor.accessToken) return fail(401, { message: "Sign in to continue." });
		if (!UUID_RE.test(itemId)) return fail(404, { message: "No such item." });
		const parsed = ResolveReconciliationItemSchema.safeParse(body);
		if (!parsed.success) {
			return fail(422, {
				message: parsed.error.issues[0]?.message ?? "Say how this line was resolved.",
				errors: { note: parsed.error.issues[0]?.message ?? "Say how this line was resolved." },
			});
		}
		try {
			const { data, error } = await getUserClient(actor.accessToken).schema("finance").rpc(
				"resolve_stripe_reconciliation_item",
				{ p_item_id: itemId, p_note: parsed.data.note },
			);
			if (error) {
				if (error.code === "42501" || error.code === "P0002") {
					return fail(404, { message: "No such item." });
				}
				if (error.code === "22023") {
					return fail(422, {
						message: "Say how this line was resolved.",
						errors: { note: error.message },
					});
				}
				if (/already_resolved/.test(error.message)) {
					return fail(409, { message: "This line was already resolved." });
				}
				return fail(502, { message: "That couldn't be saved just now. Please try again." });
			}
			return ok(toItem((data ?? {}) as Raw), {
				message: "Resolved. The note is kept with the line.",
			});
		} catch (error) {
			console.error(
				"[finance:stripe-reconcile:resolve]",
				error instanceof Error ? error.message : error,
			);
			return fail(503, {
				message: "We couldn't reach the ledger just now. Try again in a moment.",
			});
		}
	},
};
// #endregion
