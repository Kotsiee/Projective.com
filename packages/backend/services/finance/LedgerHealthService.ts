import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { getUserClient, isFinanceBackendLive } from "../../core/supabase.ts";
import type {
	AmlSignalsRead,
	ConservationCurrency,
	ConservationNight,
	ConversionDrift,
	EscrowAge,
	JournalAccountCode,
	JournalAccountKind,
	JournalNight,
	JournalSubledgerDrift,
	JournalTie,
	JournalTieRow,
	LedgerConservation,
	LedgerConversions,
	LedgerDrift,
	LedgerHealth,
	LedgerJournal,
	OwnConversionNet,
	StripeReconciliationRead,
	TrialBalanceRow,
	UnledgeredPaymentsRead,
	WalletDrift,
} from "@projective/types/finance";
import type { AlertsRead } from "@projective/types/ops";
import type { ReadActor } from "../read-actor.ts";
import { readEscrowAge } from "./escrow-age.ts";
import { readAmlSignals } from "./aml-signals.ts";
import { readAlerts } from "../ops/OpsAlertService.ts";
import { CardRefundService } from "./CardRefundService.ts";
import { StripeReconciliationService } from "./StripeReconciliationService.ts";

/**
 * LedgerHealthService — the reads behind `/admin/ledger`, one per section (FBP DB16; Decision #337,
 * ruling M2 (A)). Conservation and Wallet drift come from the operator door `finance.get_ledger_health()`
 * (00001200), Escrow age from `finance.read_escrow_age()` (MR7, Decision #473), Alerts from
 * `ops.read_alert_deliveries()` (MR4, Decision #461), AML signals from `finance.read_aml_signals()`
 * (LG7, Decision #529), Unledgered payments from `finance.read_unledgered_payments()` (MR3, Decision
 * #464), Stripe from `finance.read_stripe_reconciliation()` (MR5, Decision #460), and the shadow journal's
 * trial balance and ties from `get_ledger_health()` again (MR8b, Decision #463), as is what accounts
 * converted between their own wallets, net per currency (DB18 step 4, Decision #586). Each door is the gate: it
 * refuses anyone but a platform operator (`security.is_admin()`) with 42501, which maps to 403 and the
 * page answers with a 404, as `/admin/disputes` does (Decision #212). Nothing here decides or moves
 * money; the database computes every figure.
 */

// #region Raw rows (the SQL jsonb, as written by the function)
/** One currency of `finance.v_conservation_identity`, as `to_jsonb` writes it. */
interface RawCurrency {
	currency: string;
	in_cash_minor: number;
	in_on_account_minor: number;
	in_fx_minor: number;
	out_payouts_minor: number;
	out_card_refunds_minor: number;
	out_chargebacks_minor: number;
	out_invoices_minor: number;
	out_fx_minor: number;
	held_wallets_minor: number;
	held_escrows_minor: number;
	held_pending_minor: number;
	tax_payable_minor: number;
	fees_escrows_minor: number;
	fees_orders_minor: number;
	fees_fx_minor: number;
	fees_promotions_minor: number;
	losses_chargebacks_minor: number;
	losses_card_refunds_minor: number;
	losses_promos_minor: number;
	external_minor: number;
	accounted_minor: number;
	imbalance_minor: number;
}

interface RawNight {
	run_id: string | null;
	checked_at: string;
	currency: string | null;
	balanced: boolean;
	external_minor: number | null;
	accounted_minor: number | null;
	imbalance_minor: number | null;
}

interface RawWalletDrift {
	wallet_id: string;
	owner_type: string;
	currency: string;
	balance_minor: number;
	ledger_sum_minor: number;
	latest_balance_after_minor: number | null;
	earmarked_minor: number;
	pot_drift_minor: number;
}

interface RawConversionDrift {
	conversion_id: string | null;
	escrow_id: string | null;
	kind: string;
	problem: string;
	expected_minor: number;
	ledger_minor: number;
}

interface RawTrialBalanceRow {
	currency: string;
	code: JournalAccountCode;
	kind: JournalAccountKind;
	debit_minor: number;
	credit_minor: number;
	balance_minor: number;
}

interface RawTie {
	currency: string;
	tie: JournalTie;
	journal_minor: number;
	ledger_minor: number;
	gap_minor: number;
}

interface RawSubledgerDrift {
	wallet_id: string;
	owner_type: string;
	currency: string;
	balance_minor: number;
	journal_wallet_minor: number;
	pending_minor: number;
	journal_pending_minor: number;
}

interface RawConversionNet {
	currency: string;
	legs: number;
	converted_in_minor: number;
	converted_out_minor: number;
	margin_minor: number;
	net_minor: number;
	last_converted_at: string;
}

interface RawJournalNight {
	run_id: string | null;
	checked_at: string;
	currency: string | null;
	tied: boolean;
	gaps: number | null;
	drifted_wallets: number | null;
}

/** `finance.get_ledger_health()`'s answer. */
export interface RawLedgerHealth {
	as_of: string;
	currencies: RawCurrency[] | null;
	nights: RawNight[] | null;
	drift: {
		wallets: RawWalletDrift[] | null;
		conversions: RawConversionDrift[] | null;
		logged_30d: number | null;
		last_logged_at: string | null;
	} | null;
	/** The shadow journal (FBP MR8b); absent from a database the journal has not reached. */
	journal?: {
		trial_balance: RawTrialBalanceRow[] | null;
		ties: RawTie[] | null;
		drift: RawSubledgerDrift[] | null;
		nights: RawJournalNight[] | null;
	} | null;
	/** Own-wallet conversions, net per currency (FBP DB18 step 4); absent before it. */
	conversions_net?: RawConversionNet[] | null;
}
// #endregion

// #region Mapping
function toCurrency(raw: RawCurrency): ConservationCurrency {
	return {
		currency: raw.currency,
		inCashMinor: raw.in_cash_minor,
		inOnAccountMinor: raw.in_on_account_minor,
		inFxMinor: raw.in_fx_minor,
		outPayoutsMinor: raw.out_payouts_minor,
		outCardRefundsMinor: raw.out_card_refunds_minor,
		outChargebacksMinor: raw.out_chargebacks_minor,
		outInvoicesMinor: raw.out_invoices_minor,
		outFxMinor: raw.out_fx_minor,
		heldWalletsMinor: raw.held_wallets_minor,
		heldEscrowsMinor: raw.held_escrows_minor,
		heldPendingMinor: raw.held_pending_minor,
		taxPayableMinor: raw.tax_payable_minor,
		feesEscrowsMinor: raw.fees_escrows_minor,
		feesOrdersMinor: raw.fees_orders_minor,
		feesFxMinor: raw.fees_fx_minor,
		feesPromotionsMinor: raw.fees_promotions_minor,
		lossesChargebacksMinor: raw.losses_chargebacks_minor,
		lossesCardRefundsMinor: raw.losses_card_refunds_minor,
		lossesPromosMinor: raw.losses_promos_minor,
		externalMinor: raw.external_minor,
		accountedMinor: raw.accounted_minor,
		imbalanceMinor: raw.imbalance_minor,
	};
}

/** A logged night missing its figures (a hand-written row) is dropped rather than shown as zero. */
function toNight(raw: RawNight): ConservationNight | null {
	if (
		raw.run_id === null || raw.currency === null || raw.external_minor === null ||
		raw.accounted_minor === null || raw.imbalance_minor === null
	) return null;
	return {
		runId: raw.run_id,
		checkedAt: raw.checked_at,
		currency: raw.currency,
		balanced: raw.balanced,
		externalMinor: raw.external_minor,
		accountedMinor: raw.accounted_minor,
		imbalanceMinor: raw.imbalance_minor,
	};
}

function toWalletDrift(raw: RawWalletDrift): WalletDrift {
	return {
		walletId: raw.wallet_id,
		ownerType: raw.owner_type,
		currency: raw.currency,
		balanceMinor: raw.balance_minor,
		ledgerSumMinor: raw.ledger_sum_minor,
		latestBalanceAfterMinor: raw.latest_balance_after_minor,
		earmarkedMinor: raw.earmarked_minor,
		potDriftMinor: raw.pot_drift_minor,
	};
}

function toConversionDrift(raw: RawConversionDrift): ConversionDrift {
	return {
		conversionId: raw.conversion_id,
		escrowId: raw.escrow_id,
		kind: raw.kind,
		problem: raw.problem,
		expectedMinor: raw.expected_minor,
		ledgerMinor: raw.ledger_minor,
	};
}

function toTrialBalanceRow(raw: RawTrialBalanceRow): TrialBalanceRow {
	return {
		currency: raw.currency,
		code: raw.code,
		kind: raw.kind,
		debitMinor: raw.debit_minor,
		creditMinor: raw.credit_minor,
		balanceMinor: raw.balance_minor,
	};
}

function toTie(raw: RawTie): JournalTieRow {
	return {
		currency: raw.currency,
		tie: raw.tie,
		journalMinor: raw.journal_minor,
		ledgerMinor: raw.ledger_minor,
		gapMinor: raw.gap_minor,
	};
}

function toSubledgerDrift(raw: RawSubledgerDrift): JournalSubledgerDrift {
	return {
		walletId: raw.wallet_id,
		ownerType: raw.owner_type,
		currency: raw.currency,
		balanceMinor: raw.balance_minor,
		journalWalletMinor: raw.journal_wallet_minor,
		pendingMinor: raw.pending_minor,
		journalPendingMinor: raw.journal_pending_minor,
	};
}

/** A logged journal night missing its figures is dropped, as a conservation night is. */
function toJournalNight(raw: RawJournalNight): JournalNight | null {
	if (
		raw.run_id === null || raw.currency === null || raw.gaps === null ||
		raw.drifted_wallets === null
	) {
		return null;
	}
	return {
		runId: raw.run_id,
		checkedAt: raw.checked_at,
		currency: raw.currency,
		tied: raw.tied,
		gaps: raw.gaps,
		driftedWallets: raw.drifted_wallets,
	};
}

function toConversionNet(raw: RawConversionNet): OwnConversionNet {
	return {
		currency: raw.currency,
		legs: raw.legs,
		convertedInMinor: raw.converted_in_minor,
		convertedOutMinor: raw.converted_out_minor,
		marginMinor: raw.margin_minor,
		netMinor: raw.net_minor,
		lastConvertedAt: raw.last_converted_at,
	};
}

/** The Conversions section of the jsonb (FBP DB18 step 4). */
function toConversions(raw: RawLedgerHealth | null, asOf: string): LedgerConversions {
	return { asOf, currencies: (raw?.conversions_net ?? []).map(toConversionNet) };
}

/** The journal section of the jsonb (FBP MR8b). */
function toJournal(raw: RawLedgerHealth | null, asOf: string): LedgerJournal {
	return {
		asOf,
		trialBalance: (raw?.journal?.trial_balance ?? []).map(toTrialBalanceRow),
		ties: (raw?.journal?.ties ?? []).map(toTie),
		drift: (raw?.journal?.drift ?? []).map(toSubledgerDrift),
		nights: (raw?.journal?.nights ?? []).map(toJournalNight).filter((
			night,
		): night is JournalNight => night !== null),
	};
}

/**
 * The jsonb onto {@link LedgerHealth}, order kept (currencies A–Z, nights newest first, drift by
 * currency). Pure; pinned by `LedgerHealthService.test.ts`.
 */
export function toLedgerHealth(raw: RawLedgerHealth | null): LedgerHealth {
	const asOf = raw?.as_of ?? new Date(0).toISOString();
	return {
		conservation: {
			asOf,
			currencies: (raw?.currencies ?? []).map(toCurrency),
			nights: (raw?.nights ?? []).map(toNight).filter((night): night is ConservationNight =>
				night !== null
			),
		},
		drift: {
			asOf,
			wallets: (raw?.drift?.wallets ?? []).map(toWalletDrift),
			conversions: (raw?.drift?.conversions ?? []).map(toConversionDrift),
			logged30d: raw?.drift?.logged_30d ?? 0,
			lastLoggedAt: raw?.drift?.last_logged_at ?? null,
		},
		journal: toJournal(raw, asOf),
		conversions: toConversions(raw, asOf),
	};
}
// #endregion

// #region The reads
/**
 * `finance.get_ledger_health()` for an operator. 403 for anyone else (the definer's 42501), 401 with no
 * session, 503 without the live database or when it cannot be reached. Never throws into the route.
 */
async function readLedgerHealth(actor: ReadActor): Promise<ServiceResult<LedgerHealth>> {
	if (!isFinanceBackendLive()) {
		return fail(503, { message: "Ledger health needs the live database." });
	}
	if (!actor.accessToken) return fail(401, { message: "Sign in to continue." });
	try {
		const { data, error } = await getUserClient(actor.accessToken).schema("finance").rpc(
			"get_ledger_health",
		);
		if (error) {
			if (error.code === "42501") return fail(403, { message: error.message });
			return fail(502, { message: "That couldn't be read just now. Please try again." });
		}
		return ok(toLedgerHealth(data as RawLedgerHealth | null));
	} catch (error) {
		console.error("[ledger:health]", error instanceof Error ? error.message : error);
		return fail(503, { message: "We couldn't reach the ledger just now. Try again in a moment." });
	}
}

/** Narrow a whole-health result to one of its sections, keeping a refusal as it is. */
async function sectionOf<K extends keyof LedgerHealth>(
	actor: ReadActor,
	key: K,
): Promise<ServiceResult<LedgerHealth[K]>> {
	const res = await readLedgerHealth(actor);
	if (!res.ok || !res.data) return res as unknown as ServiceResult<LedgerHealth[K]>;
	return ok(res.data[key]);
}

/** The `/admin/ledger` reads, one per section. */
export const LedgerHealthService = {
	/** Conservation: the identity per currency now, and the last 30 nights' checks. */
	conservation(actor: ReadActor): Promise<ServiceResult<LedgerConservation>> {
		return sectionOf(actor, "conservation");
	},
	/** Wallet drift: the wallets and conversions out of step with their ledger now. */
	drift(actor: ReadActor): Promise<ServiceResult<LedgerDrift>> {
		return sectionOf(actor, "drift");
	},
	/** Escrow age: how long held money has sat in the platform balance (MR7, Decision #473). */
	escrowAge(actor: ReadActor): Promise<ServiceResult<EscrowAge>> {
		return readEscrowAge(actor);
	},
	/** Alerts: what the alert sweep raised and sent, and when each dead-man scope last wrote (MR4). */
	alerts(actor: ReadActor): Promise<ServiceResult<AlertsRead>> {
		return readAlerts(actor);
	},
	/** AML signals: what the money doors recorded for the AML-ready posture (LG7, Decision #529). */
	amlSignals(actor: ReadActor): Promise<ServiceResult<AmlSignalsRead>> {
		return readAmlSignals(actor);
	},
	/** Unledgered payments: settled money with no ledger credit, each refundable to card (MR3, #464). */
	unledgeredPayments(actor: ReadActor): Promise<ServiceResult<UnledgeredPaymentsRead>> {
		return CardRefundService.unledgered(actor);
	},
	/** Stripe: the platform's Stripe balance against the ledger, and the open lines (MR5, Decision #460). */
	stripe(actor: ReadActor): Promise<ServiceResult<StripeReconciliationRead>> {
		return StripeReconciliationService.read(actor);
	},
	/** Journal: the shadow journal's trial balance per currency and its ties to the books (MR8b, #463). */
	journal(actor: ReadActor): Promise<ServiceResult<LedgerJournal>> {
		return sectionOf(actor, "journal");
	},
	/** Conversions: what accounts converted between their own wallets, net per currency (DB18, #586). */
	conversions(actor: ReadActor): Promise<ServiceResult<LedgerConversions>> {
		return sectionOf(actor, "conversions");
	},
};
// #endregion
