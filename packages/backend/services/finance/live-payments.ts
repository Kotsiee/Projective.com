import {
	type BankPayoutStatus,
	billingPeriod,
	type CardOwnerScope,
	type CheckoutOrderLink,
	type InboundPayment,
	InboundPaymentSchema,
	KycStatus,
	type Payout,
	type PayoutAccount,
	PayoutAccountSchema,
	type PayoutAccountScope,
	type PayoutAccountStatus,
	payoutEntityId,
	type PayoutScheduleRun,
	PayoutScheduleRunSchema,
	PayoutSchema,
	PrepaidStageRowSchema,
	type SavedCardResult,
	SavedCardResultSchema,
	type VerificationCase,
	VerificationCaseSchema,
} from "@projective/types/finance";
import type { LegalCommitStamp } from "@projective/types/legal";
import { AGE_RESTRICTED, isAgeRestricted } from "../../core/age-gate.ts";
import { businessAuthorityRefusal } from "../../core/business-authority.ts";
import { businessNotActiveRefusal } from "../../core/business-lifecycle.ts";
import { legalAcceptanceRefusal } from "../../core/legal-gate.ts";
import { spendGateRefusal } from "../../core/spend-gate.ts";
import { stepUpRefusalOf } from "../../core/step-up.ts";
import { getServiceClient, getUserClient } from "../../core/supabase.ts";
import { touchProjectsOf } from "../projects/freshness.ts";
import type { SupabaseClient } from "supabaseClient";
import type { FailureDetails, FieldErrors } from "../ServiceResult.ts";
import { belowMinimumRefusal } from "./minimum-price.ts";
import { moneyWritesLive, moneyWritesOffRefusal } from "./money-gate.ts";
import type { FundingPaymentInput } from "./funding-state.ts";

/**
 * live-payments — the DATABASE half of the Stripe fiat rails: one typed wrapper per door in
 * `supabase/migrations/00001230_functions_finance_stripe.sql`, and the row mapping that turns what
 * those doors return into the Zod SSOT shapes.
 *
 * Two clients, matching the two kinds of door:
 *
 * - **User doors** run through {@link getUserClient} with the caller's own token, so `auth.uid()` is
 *   the person asking and the definer authorises THEM. A refusal comes back as a {@link DbRefusal}
 *   the fat service answers with — it is an answer, not an error.
 * - **Processor doors** run through {@link getServiceClient}, because they apply what Stripe reported
 *   and no user may call them. Any failure there THROWS: the webhook must answer 5xx so Stripe
 *   redelivers, and a status read must not pretend it recorded something it did not.
 *
 * Every row a door returns is parsed through its Zod schema on the way out, so a column the database
 * and the SSOT disagree about fails loudly here instead of reaching a surface as `undefined`.
 */

// #region Refusals
/** A database refusal, already shaped for a `ServiceResult`. */
export interface DbRefusal {
	status: number;
	message: string;
	errors?: FieldErrors;
	/** A typed refusal's code for the screen to word (`details.reason`, e.g. BB2's `not_funder`). */
	details?: FailureDetails;
}

/** Either the value a door returned, or the refusal it raised. */
export type DbResult<T> = { ok: true; value: T } | { ok: false; refusal: DbRefusal };

/** The request fields a door may prefix a refusal with (`<field>: <reason>`). */
const FIELD_PREFIXES: ReadonlySet<string> = new Set([
	"walletId",
	"stageId",
	"amountMinor",
	"expectedAmountMinor",
	"currency",
	"idempotencyKey",
	"teamId",
	"businessId",
	"contextId",
	"country",
	"accountId",
	"destinationId",
	"sourceMethodId",
	"interval",
	"targetMonthlyMinor",
]);

/**
 * The HTTP status a refusal's SQLSTATE maps to. `42501` covers two different answers: "sign in …"
 * (the door saw no identity at all — 401) and every other authority refusal ("not you" — 403).
 */
function statusForCode(code: string | undefined, reason: string): number {
	switch (code) {
		case "42501":
			return /^sign in\b/i.test(reason) ? 401 : 403;
		case "PK403":
		case "PA403":
			return 403;
		case "PF402":
			return 402;
		case "P0002":
			return 404;
		case "PX409":
		case "PC409":
		case "PF409":
		// A state, not a fault (`business_not_active:` is answered with its code before this).
		case "55000":
			return 409;
		case "PR429":
			return 429;
		case "PS501":
		case "22023":
			return 422;
		default:
			return 500;
	}
}

/**
 * Shape a door's refusal. The doors raise `"<field>: <reason>"`; a known request field becomes a
 * field error, anything else (`auth`, `payment`, `identity`) a plain message. A SQLSTATE this layer
 * does not recognise is NOT a sentence for a reader: it is reported generically and logged.
 */
export function refusalOf(
	error: { code?: string; message: string; details?: string | null },
	label: string,
): DbRefusal {
	if (isAgeRestricted(error)) {
		return { status: AGE_RESTRICTED.status, message: AGE_RESTRICTED.message };
	}
	// `security.fn_assert_step_up` (MFA2/MFA3): a withdrawal or a payout-account change asks for a
	// recent code.
	const stepUp = stepUpRefusalOf(error);
	if (stepUp) return stepUp;
	// `legal_acceptance_required:` — a card escrow lock asks for the Escrow Terms first (LG3).
	const legal = legalAcceptanceRefusal(error);
	if (legal) return legal;
	// `not_funder:` — the card escrow lock asks the same funder predicate as fund_stage (BB2).
	const authority = businessAuthorityRefusal(error);
	if (authority) return authority;
	// `kyb_required:` · `needs_approval:` — the card escrow lock's check of the business spend gate (BB3).
	const spend = spendGateRefusal(error);
	if (spend) return spend;
	// `business_not_active:` — a draft or archived business moves no money out (BB5), and an archived
	// one takes none in: a card top-up, a recurring deposit (Decision #248 (k)).
	const inactive = businessNotActiveRefusal(error);
	if (inactive) return inactive;
	// `below_minimum:` — a card escrow lock for work priced under the lowest stage price (Decision #764).
	const belowMinimum = belowMinimumRefusal(error);
	if (belowMinimum) return belowMinimum;
	const match = /^([A-Za-z]+):\s*([\s\S]+)$/.exec(error.message.trim());
	const prefix = match ? match[1] : null;
	const raw = (match ? match[2] : error.message).replace(/\s+/g, " ").trim();
	const reason = raw
		? `${raw[0].toUpperCase()}${raw.slice(1)}${/[.!?]$/.test(raw) ? "" : "."}`
		: raw;
	const status = statusForCode(error.code, raw);
	if (status === 500) {
		console.error(`[payments:${label}]`, error.code, error.message);
		return { status: 500, message: "That didn't go through. Try again in a moment." };
	}
	const errors = prefix && FIELD_PREFIXES.has(prefix) ? { [prefix]: reason } : undefined;
	return { status, message: reason.slice(0, 300), errors };
}
// #endregion

// #region Row mapping
type Row = Record<string, unknown>;

function num(value: unknown): number | null {
	if (value === null || value === undefined) return null;
	const n = typeof value === "number" ? value : Number(value);
	return Number.isFinite(n) ? n : null;
}

/** Map a `finance.inbound_payments` row (as `to_jsonb` returns it) onto the SSOT shape. */
export function inboundPaymentOf(row: Row): InboundPayment {
	return InboundPaymentSchema.parse({
		id: row.id,
		purpose: row.purpose,
		walletId: row.wallet_id,
		projectStageId: row.project_stage_id ?? null,
		ticketId: row.ticket_id ?? null,
		revisionId: row.revision_id ?? null,
		amountCents: num(row.amount_cents),
		currency: row.currency,
		amountReceivedCents: num(row.amount_received_cents),
		status: row.status,
		lockStatus: row.lock_status,
		lockError: row.lock_error ?? null,
		lockedEscrowIds: Array.isArray(row.locked_escrow_ids) ? row.locked_escrow_ids : [],
		provider: row.provider,
		providerRef: row.provider_ref ?? null,
		idempotencyKey: row.idempotency_key,
		transactionId: row.transaction_id ?? null,
		failureReason: row.failure_reason ?? null,
		livemode: typeof row.livemode === "boolean" ? row.livemode : null,
		createdBy: row.created_by,
		depositRuleId: row.deposit_rule_id ?? null,
		checkout: checkoutLinkOf(row.checkout),
		orderId: row.order_id ?? null,
		orderError: row.order_error ?? null,
		unappliedReason: row.unapplied_reason ?? null,
		fxQuoteId: row.fx_quote_id ?? null,
		refundedCents: num(row.refunded_cents) ?? 0,
		refundUnrecoveredCents: num(row.refund_unrecovered_cents) ?? 0,
		refundedUnledgeredCents: num(row.refunded_unledgered_cents) ?? 0,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
		succeededAt: row.succeeded_at ?? null,
	});
}

/** Map the stored `checkout` jsonb (snake_case) onto {@link CheckoutOrderLink}; `null` when absent. */
function checkoutLinkOf(raw: unknown): CheckoutOrderLink | null {
	if (typeof raw !== "object" || raw === null) return null;
	const link = raw as Row;
	return {
		basketId: String(link.basket_id),
		itemIds: Array.isArray(link.item_ids) ? link.item_ids.map(String) : [],
		currency: String(link.currency),
		units: (typeof link.units === "object" && link.units !== null ? link.units : {}) as Record<string, number>,
		promoCode: typeof link.promo_code === "string" ? link.promo_code : null,
		orderKey: String(link.order_key),
		...(typeof link.fx_quote_id === "string" ? { fxQuoteId: link.fx_quote_id } : {}),
		...(typeof link.tax_calculation_ref === "string"
			? { taxCalculationRef: link.tax_calculation_ref }
			: {}),
	};
}

/** Map a `finance.payout_accounts` row onto the SSOT shape. */
export function payoutAccountOf(row: Row): PayoutAccount {
	return PayoutAccountSchema.parse({
		id: row.id,
		ownerType: row.owner_type,
		ownerId: row.owner_id,
		provider: row.provider,
		accountId: row.account_id,
		status: row.status,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	});
}

/** Map a `finance.verification_cases` row onto the SSOT shape. */
export function verificationCaseOf(row: Row): VerificationCase {
	return VerificationCaseSchema.parse({
		id: row.id,
		subjectType: row.subject_type,
		subjectId: row.subject_id,
		kind: row.kind,
		status: row.status,
		tier: num(row.tier),
		provider: row.provider,
		providerRef: row.provider_ref ?? null,
		submittedAt: row.submitted_at ?? null,
		decidedAt: row.decided_at ?? null,
		notes: row.notes ?? null,
		createdAt: row.created_at,
	});
}
// #endregion

// #region User doors (the caller's own token)
/**
 * Call one user door as the caller. Every door here belongs to the Stripe fiat rails, whose entry
 * points (`PaymentBackendService`, `wallet-actions`) pass the money switch first; this asks it
 * again, so a caller that skipped it is refused rather than reaching the door (`money-gate.ts`).
 */
async function userRpc<T>(
	accessToken: string,
	fn: string,
	args: Record<string, unknown>,
	map: (row: Row) => T,
): Promise<DbResult<T>> {
	if (!moneyWritesLive()) return { ok: false, refusal: moneyWritesOffRefusal() };
	const { data, error } = await getUserClient(accessToken).schema("finance").rpc(fn, args);
	if (error) return { ok: false, refusal: refusalOf(error, fn) };
	return { ok: true, value: map(data as Row) };
}

/** What `finance.begin_card_payment` answers: the attempt, and whether this call replayed it. */
export interface BegunPayment {
	payment: InboundPayment;
	replayed: boolean;
}

/** Start a card payment (`finance.begin_card_payment`). */
export function beginCardPayment(
	accessToken: string,
	args: {
		purpose: InboundPayment["purpose"];
		walletId: string | null;
		projectId: string | null;
		stageId: string | null;
		/** One ticket to fund instead of the whole stage (Decision #166). */
		ticketId?: string | null;
		/** One paid revision round to pay for instead (Decision #199). */
		revisionId?: string | null;
		/** The payer's `escrow_lock` conversion quote, charged in its currency (Decision #435). */
		fxQuoteId?: string | null;
		/** The Escrow Terms version an `escrow_lock` payer accepted in the dialog (LG3). */
		legalAcceptance?: LegalCommitStamp | null;
		expectedAmountMinor: number;
		currency: string;
		idempotencyKey: string;
	},
): Promise<DbResult<BegunPayment>> {
	return userRpc(accessToken, "begin_card_payment", {
		p_purpose: args.purpose,
		p_wallet_id: args.walletId,
		p_project_id: args.projectId,
		p_stage_id: args.stageId,
		p_expected_amount: args.expectedAmountMinor,
		p_currency: args.currency,
		p_idempotency_key: args.idempotencyKey,
		// Sent only when set, so a stage lock or a top-up still resolves the function by its old arguments.
		...(args.ticketId ? { p_ticket_id: args.ticketId } : {}),
		...(args.revisionId ? { p_revision_id: args.revisionId } : {}),
		...(args.fxQuoteId ? { p_fx_quote_id: args.fxQuoteId } : {}),
		...(args.legalAcceptance ? { p_legal: args.legalAcceptance } : {}),
	}, (row) => ({ payment: inboundPaymentOf(row), replayed: row.replayed === true }));
}

/** Bind a started payment to its PaymentIntent (`finance.attach_card_payment`). */
export function attachCardPayment(
	accessToken: string,
	paymentId: string,
	providerRef: string,
): Promise<DbResult<InboundPayment>> {
	return userRpc(accessToken, "attach_card_payment", {
		p_payment_id: paymentId,
		p_provider_ref: providerRef,
	}, inboundPaymentOf);
}

/**
 * Name the checkout a started card / express top-up pays for (`finance.attach_checkout_order`,
 * Decision #153), so the settling webhook can place the order as the payer.
 *
 * `value: null` means the DATABASE predates the door (PostgREST `PGRST202` — no such function): the
 * payment goes ahead without the server-side backstop, exactly as before it existed, because the
 * browser still places the order itself under the same key. Any other answer is the door's own
 * refusal and is returned as one.
 */
export async function attachCheckoutOrder(
	accessToken: string,
	paymentId: string,
	link: CheckoutOrderLink,
): Promise<DbResult<InboundPayment | null>> {
	if (!moneyWritesLive()) return { ok: false, refusal: moneyWritesOffRefusal() };
	const { data, error } = await getUserClient(accessToken).schema("finance").rpc("attach_checkout_order", {
		p_payment_id: paymentId,
		p_checkout: {
			basket_id: link.basketId,
			item_ids: link.itemIds,
			currency: link.currency,
			units: link.units,
			promo_code: link.promoCode,
			order_key: link.orderKey,
			...(link.fxQuoteId ? { fx_quote_id: link.fxQuoteId } : {}),
			...(link.taxCalculationRef ? { tax_calculation_ref: link.taxCalculationRef } : {}),
			...(link.expectedMinor ? { expected_minor: link.expectedMinor } : {}),
		},
	});
	if (error) {
		if (error.code === "PGRST202") {
			console.warn("[payments:attach_checkout_order] not deployed — no server-side order backstop for", paymentId);
			return { ok: true, value: null };
		}
		// Another tab's live payment already pays for these lines: named so the caller can resume it.
		if (error.code === "PC409" && error.message.startsWith("payment_in_progress:")) {
			let live: unknown = null;
			try {
				live = error.details
					? (JSON.parse(error.details) as { payment_id?: unknown }).payment_id
					: null;
			} catch {
				live = null;
			}
			return {
				ok: false,
				refusal: {
					status: 409,
					message: error.message.replace(/^payment_in_progress:\s*/, ""),
					details: {
						reason: "payment_in_progress",
						paymentId: typeof live === "string" ? live : null,
					},
				},
			};
		}
		return { ok: false, refusal: refusalOf(error, "attach_checkout_order") };
	}
	return { ok: true, value: inboundPaymentOf(data as Row) };
}

/** Give up on a payment the processor refused to create (`finance.abandon_card_payment`). */
export function abandonCardPayment(
	accessToken: string,
	paymentId: string,
	reason: string,
): Promise<DbResult<InboundPayment>> {
	return userRpc(accessToken, "abandon_card_payment", {
		p_payment_id: paymentId,
		p_reason: reason.slice(0, 400),
	}, inboundPaymentOf);
}

/** Open a KYC case for the calling freelancer (`finance.begin_identity_verification`). */
export function beginIdentityVerification(
	accessToken: string,
): Promise<DbResult<VerificationCase>> {
	return userRpc(accessToken, "begin_identity_verification", {}, verificationCaseOf);
}

/** Bind a case to its verification session (`finance.attach_identity_session`). */
export function attachIdentitySession(
	accessToken: string,
	caseId: string,
	sessionRef: string,
): Promise<DbResult<VerificationCase>> {
	return userRpc(accessToken, "attach_identity_session", {
		p_case_id: caseId,
		p_session_ref: sessionRef,
	}, verificationCaseOf);
}

/** The caller's newest identity case that is bound to a session and still open to a decision. */
export interface OpenIdentityCase {
	caseId: string;
	/** The Stripe verification session (`vs_…`) the case is bound to. */
	sessionRef: string;
	status: KycStatus;
}

/**
 * The caller's newest bound Level-2 case, when it can still change (`pending`, or `rejected`, which
 * Stripe lets the person resubmit). Read straight off `finance.verification_cases` as the caller —
 * the "View own verification cases" policy is the authorisation — so a decision can be PULLED from
 * Stripe without the webhook. `null` when the newest case is decided for good or never bound.
 */
export async function openIdentityCase(
	accessToken: string,
	userId: string,
): Promise<DbResult<OpenIdentityCase | null>> {
	if (!moneyWritesLive()) return { ok: false, refusal: moneyWritesOffRefusal() };
	const { data, error } = await getUserClient(accessToken).schema("finance")
		.from("verification_cases")
		.select("id, provider_ref, status")
		.eq("subject_type", "freelancer")
		.eq("subject_id", userId)
		.eq("kind", "kyc")
		.eq("provider", "stripe_identity")
		.not("provider_ref", "is", null)
		.order("created_at", { ascending: false })
		.limit(1)
		.maybeSingle();
	if (error) return { ok: false, refusal: refusalOf(error, "verification_cases") };
	const row = data as Row | null;
	const status = KycStatus.safeParse(row?.status);
	if (!row || !status.success || typeof row.provider_ref !== "string") {
		return { ok: true, value: null };
	}
	if (status.data !== "pending" && status.data !== "rejected") return { ok: true, value: null };
	return {
		ok: true,
		value: { caseId: String(row.id), sessionRef: row.provider_ref, status: status.data },
	};
}

/** Close a case the processor refused to open a session for (`finance.abandon_identity_verification`). */
export function abandonIdentityVerification(
	accessToken: string,
	caseId: string,
	note: string,
): Promise<DbResult<VerificationCase>> {
	return userRpc(accessToken, "abandon_identity_verification", {
		p_case_id: caseId,
		p_note: note.slice(0, 400),
	}, verificationCaseOf);
}

/** Whose payout account a request is about, and what it currently holds (`finance.payout_account_for`). */
export interface PayoutAccountLookup {
	ownerType: PayoutAccount["ownerType"];
	ownerId: string;
	displayName: string;
	/** The caller's own sign-in address, for Stripe's required account contact. Never stored. */
	contactEmail: string | null;
	account: PayoutAccount | null;
	payoutReady: boolean;
}

/** Look up the caller's (or their team's) Stripe payout account. */
export function payoutAccountFor(
	accessToken: string,
	owner: PayoutAccountScope,
): Promise<DbResult<PayoutAccountLookup>> {
	return userRpc(accessToken, "payout_account_for", {
		p_scope: owner.scope,
		p_team_id: payoutEntityId(owner),
	}, (row) => ({
		ownerType: PayoutAccountSchema.shape.ownerType.parse(row.owner_type),
		ownerId: String(row.owner_id),
		displayName: typeof row.display_name === "string" ? row.display_name : "",
		contactEmail: typeof row.contact_email === "string" && row.contact_email.includes("@")
			? row.contact_email
			: null,
		account: row.account && typeof row.account === "object"
			? payoutAccountOf(row.account as Row)
			: null,
		payoutReady: row.payout_ready === true,
	}));
}

/** Record the connected account created for the owner (`finance.record_payout_account`). */
export function recordPayoutAccount(
	accessToken: string,
	owner: PayoutAccountScope,
	accountId: string,
): Promise<DbResult<PayoutAccount>> {
	return userRpc(accessToken, "record_payout_account", {
		p_scope: owner.scope,
		p_team_id: payoutEntityId(owner),
		p_account_id: accountId,
	}, payoutAccountOf);
}

/** Map a `finance.payouts` row onto the SSOT shape. */
export function payoutOf(row: Row): Payout {
	return PayoutSchema.parse({
		id: row.id,
		walletId: row.wallet_id,
		destinationMethodId: row.destination_method_id ?? null,
		scheduleId: row.schedule_id ?? null,
		amountCents: num(row.amount_cents),
		currency: row.currency,
		status: row.status,
		instant: row.instant === true,
		provider: row.provider,
		providerRef: row.provider_ref ?? null,
		transactionId: row.transaction_id ?? null,
		failureReason: row.failure_reason ?? null,
		initiatedAt: row.initiated_at,
		settledAt: row.settled_at ?? null,
		createdAt: row.created_at,
		destinationAccount: row.destination_account ?? null,
		reversedCents: num(row.reversed_cents) ?? 0,
		bankStatus: row.bank_status ?? null,
		bankPayoutRef: row.bank_payout_ref ?? null,
		bankFailureCode: row.bank_failure_code ?? null,
		bankStatusAt: row.bank_status_at ?? null,
		sweptAt: row.swept_at ?? null,
		sweepAttempts: num(row.sweep_attempts) ?? 0,
	});
}

/**
 * What `finance.begin_payout` answers: the debited payout, where it goes, and whether it replayed; or,
 * under the ⚖️ Safety Hold (Decision #529, off until the owner turns it on), that nothing moved and
 * when the withdrawal may be tried again.
 */
export type BegunPayout =
	| { held: false; payout: Payout; destination: string | null; replayed: boolean }
	| { held: true; heldUntil: string };

/** `finance.begin_payout`'s jsonb onto {@link BegunPayout}. Pure; pinned by `live-payments.test.ts`. */
export function begunPayoutOf(row: Row): BegunPayout {
	if (row.held === true && typeof row.held_until === "string") {
		return { held: true, heldUntil: row.held_until };
	}
	return {
		held: false,
		payout: payoutOf(row),
		destination: typeof row.destination === "string" ? row.destination : null,
		replayed: row.replayed === true,
	};
}

/** Start a withdrawal (`finance.begin_payout`) — debits the wallet at once, unless it is held. */
export function beginPayout(
	accessToken: string,
	args: {
		walletId: string;
		amountMinor: number;
		currency: string;
		instant: boolean;
		idempotencyKey: string;
		destinationMethodId: string | null;
	},
): Promise<DbResult<BegunPayout>> {
	return userRpc(accessToken, "begin_payout", {
		p_wallet_id: args.walletId,
		p_amount: args.amountMinor,
		p_currency: args.currency,
		p_instant: args.instant,
		p_idempotency_key: args.idempotencyKey,
		p_destination_method_id: args.destinationMethodId,
	}, begunPayoutOf);
}

/** Whose card is being saved and the Customer it attaches to (`finance.card_owner_for`). */
export interface CardOwnerLookup {
	ownerType: string;
	ownerId: string;
	customerRef: string | null;
	contactEmail: string | null;
	displayName: string;
}

function cardOwnerOf(row: Row): CardOwnerLookup {
	return {
		ownerType: String(row.owner_type),
		ownerId: String(row.owner_id),
		customerRef: typeof row.customer_ref === "string" ? row.customer_ref : null,
		contactEmail: typeof row.contact_email === "string" && row.contact_email.includes("@")
			? row.contact_email
			: null,
		displayName: typeof row.display_name === "string" ? row.display_name : "",
	};
}

/** Resolve (and authorise) the owner a card is saved for. */
export function cardOwnerFor(
	accessToken: string,
	scope: CardOwnerScope,
	contextId: string | null,
): Promise<DbResult<CardOwnerLookup>> {
	return userRpc(accessToken, "card_owner_for", {
		p_scope: scope,
		p_entity_id: scope === "personal" ? null : contextId,
	}, cardOwnerOf);
}

/** Record the Customer created for an owner (`finance.record_processor_customer`) — the winner returns. */
export function recordProcessorCustomer(
	accessToken: string,
	scope: CardOwnerScope,
	contextId: string | null,
	customerRef: string,
): Promise<DbResult<string>> {
	return userRpc(accessToken, "record_processor_customer", {
		p_scope: scope,
		p_entity_id: scope === "personal" ? null : contextId,
		p_customer_ref: customerRef,
	}, (row) => String(row.customer_ref));
}

/** Create a standing top-up (`finance.create_deposit_rule`); `created_by` is stamped by the database. */
export function createDepositRule(
	accessToken: string,
	args: {
		walletId: string;
		amountMinor: number;
		currency: string;
		interval: "weekly" | "monthly" | "below_floor";
		sourceMethodId: string;
	},
): Promise<DbResult<{ id: string; nextRunAt: string }>> {
	return userRpc(accessToken, "create_deposit_rule", {
		p_wallet_id: args.walletId,
		p_amount: args.amountMinor,
		p_currency: args.currency,
		p_interval: args.interval,
		p_source_method_id: args.sourceMethodId,
	}, (row) => ({ id: String(row.id), nextRunAt: String(row.next_run_at) }));
}

/** Enrol in or leave the Income Smoother (`finance.set_income_smoother`). */
export function setIncomeSmoother(
	accessToken: string,
	args: { currency: string; targetMonthlyMinor: number; enrol: boolean },
): Promise<DbResult<{ enrolled: boolean; feeBp: number | null }>> {
	return userRpc(accessToken, "set_income_smoother", {
		p_currency: args.currency,
		p_target_monthly_cents: args.targetMonthlyMinor,
		p_enrol: args.enrol,
	}, (row) => ({ enrolled: row.enrolled === true, feeBp: num(row.fee_bp) }));
}

/** The wallet a card checkout tops up before paying from it (`finance.ensure_purchase_wallet`). */
export function ensurePurchaseWallet(
	accessToken: string,
	ownerType: string,
	ownerId: string,
	currency: string,
): Promise<DbResult<string>> {
	return userRpc(accessToken, "ensure_purchase_wallet", {
		p_owner_type: ownerType,
		p_owner_id: ownerId,
		p_currency: currency,
	}, (row) => String(row));
}

/**
 * One inbound payment as the caller may see it — RLS (`View visible inbound payments`) admits the
 * readers of its wallet. `null` when it does not exist or is not theirs to see.
 */
export async function readInboundPayment(accessToken: string, paymentId: string): Promise<InboundPayment | null> {
	const { data, error } = await getUserClient(accessToken).schema("finance").from("inbound_payments")
		.select("*").eq("id", paymentId).maybeSingle();
	if (error) throw new Error(`finance.inbound_payments read failed: ${error.message}`);
	return data ? inboundPaymentOf(data as Row) : null;
}

/** The newest escrow-lock card payments on a board: one naming a ticket (#166), else one per stage. */
export interface LockPayments {
	byTicket: Map<string, FundingPaymentInput>;
	byStage: Map<string, FundingPaymentInput>;
}

/**
 * The newest `escrow_lock` card payment per ticket and per stage — the payment half of
 * `deriveFundingState` on the board. RLS admits only the readers of the paying wallet, so anybody else
 * gets empty maps, as does a failed read: a payment that can't be seen reads as the ticket's own facts,
 * never as a fault.
 */
export async function latestLockPayments(
	accessToken: string,
	stageIds: readonly string[],
): Promise<LockPayments> {
	const out: LockPayments = { byTicket: new Map(), byStage: new Map() };
	if (stageIds.length === 0) return out;
	const { data, error } = await getUserClient(accessToken).schema("finance").from("inbound_payments")
		.select("project_stage_id, ticket_id, status, lock_status, lock_error, failure_reason")
		.eq("purpose", "escrow_lock")
		.is("revision_id", null)
		.in("project_stage_id", stageIds as string[])
		.order("created_at", { ascending: false })
		.limit(200);
	if (error) return out;
	for (const row of (data ?? []) as Row[]) {
		const [key, map] = row.ticket_id
			? [String(row.ticket_id), out.byTicket]
			: [String(row.project_stage_id), out.byStage];
		if (map.has(key)) continue;
		map.set(key, {
			status: row.status as FundingPaymentInput["status"],
			lockStatus: row.lock_status as FundingPaymentInput["lockStatus"],
			lockError: (row.lock_error as string | null) ?? null,
			failureReason: (row.failure_reason as string | null) ?? null,
		});
	}
	return out;
}

/**
 * What `withBillingFacts` reads for a board: each ticket's newest working escrow, the later stages it
 * prepaid (`reserved`, Decision #430) and the open billing period.
 */
export interface TicketBillingFacts {
	escrows: Map<string, { autoFunded: boolean; releasedAt: string | null }>;
	/** Ticket id → the stage ids it prepaid, still waiting for the ticket to arrive. */
	prepaid: Map<string, string[]>;
	/** The client business's open billing period, when it settles on a monthly invoice. */
	invoicePeriod: { start: Date; end: Date } | null;
}

/**
 * The billing facts behind a board's funding lines (PRODUCT_SPEC §Escrow, Wallets & Finance #4), read
 * as the caller: escrows through `View escrows` (the payee or the payer side), the prepaid stages
 * through `projects.get_project_prepaid_stages` (anyone on the project, ids only, Decision #556 (b)),
 * the business's terms through `finance.get_billing_settings` (its members). Fails open to "no facts" —
 * the funding state itself never depends on them.
 */
export async function ticketBillingFacts(
	accessToken: string,
	projectId: string,
	ticketIds: readonly string[],
	clientBusinessId: string | null,
	now: Date = new Date(),
): Promise<TicketBillingFacts> {
	const out: TicketBillingFacts = { escrows: new Map(), prepaid: new Map(), invoicePeriod: null };
	if (ticketIds.length === 0) return out;
	const client = getUserClient(accessToken);
	const finance = client.schema("finance");
	const [escrows, prepaid, settings] = await Promise.all([
		finance.from("escrows").select("ticket_id, project_stage_id, status, auto_funded, released_at")
			.in("ticket_id", ticketIds as string[])
			.neq("status", "reserved")
			.order("created_at", { ascending: false })
			.limit(500),
		client.schema("projects").rpc("get_project_prepaid_stages", { p_project_id: projectId }),
		clientBusinessId
			? finance.rpc("get_billing_settings", { p_business_id: clientBusinessId })
			: Promise.resolve({ data: null, error: null }),
	]);
	for (const raw of ((prepaid.error ? [] : prepaid.data) ?? []) as unknown[]) {
		const row = PrepaidStageRowSchema.safeParse(raw);
		if (!row.success) continue;
		out.prepaid.set(row.data.ticket_id, [
			...(out.prepaid.get(row.data.ticket_id) ?? []),
			row.data.stage_id,
		]);
	}
	for (const row of ((escrows.error ? [] : escrows.data) ?? []) as Row[]) {
		const id = String(row.ticket_id);
		if (out.escrows.has(id)) continue;
		out.escrows.set(id, {
			autoFunded: row.auto_funded === true,
			releasedAt: typeof row.released_at === "string" ? row.released_at : null,
		});
	}
	const s = (settings.error ? null : settings.data) as Row | null;
	if (s?.invoicing_mode === "intervaled_monthly") {
		out.invoicePeriod = billingPeriod(typeof s.billing_day === "number" ? s.billing_day : null, now);
	}
	return out;
}

/** The caller's raw verification picture (`finance.my_verification_status`). */
export interface VerificationStatusRow {
	isFreelancer: boolean;
	kycStatus: KycStatus;
	kycTier: number | null;
	payoutReady: boolean;
	latestCase: { status: KycStatus; createdAt: string; decidedAt: string | null } | null;
	businesses: {
		id: string;
		name: string;
		kybStatus: KycStatus;
		kybVerifiedAt: string | null;
		canManage: boolean;
	}[];
}

/** Read the caller's own verification picture. */
export function myVerificationStatus(accessToken: string): Promise<DbResult<VerificationStatusRow>> {
	return userRpc(accessToken, "my_verification_status", {}, (row) => {
		const kyc = KycStatus.safeParse(row.kyc_status);
		const tier = num(row.kyc_tier);
		const latest = row.latest_case && typeof row.latest_case === "object" ? row.latest_case as Row : null;
		const latestStatus = latest ? KycStatus.safeParse(latest.status) : null;
		return {
			isFreelancer: row.is_freelancer === true,
			kycStatus: kyc.success ? kyc.data : "unverified",
			kycTier: tier === 1 || tier === 2 || tier === 3 ? tier : null,
			payoutReady: row.payout_ready === true,
			latestCase: latest && latestStatus?.success
				? {
					status: latestStatus.data,
					createdAt: String(latest.created_at),
					decidedAt: typeof latest.decided_at === "string" ? latest.decided_at : null,
				}
				: null,
			businesses: (Array.isArray(row.businesses) ? row.businesses as Row[] : []).map((b) => {
				const kyb = KycStatus.safeParse(b.kyb_status);
				return {
					id: String(b.id),
					name: String(b.name ?? ""),
					kybStatus: kyb.success ? kyb.data : "unverified",
					kybVerifiedAt: typeof b.kyb_verified_at === "string" ? b.kyb_verified_at : null,
					canManage: b.can_manage === true,
				};
			}),
		};
	});
}
// #endregion

// #region Processor doors (service role — throw on any failure)
async function serviceRpc(fn: string, args: Record<string, unknown>): Promise<Row> {
	const { data, error } = await getServiceClient().schema("finance").rpc(fn, args);
	if (error) {
		throw new Error(`finance.${fn} failed (${error.code ?? "no code"}): ${error.message}`);
	}
	return (data ?? {}) as Row;
}

/** Apply the account status Stripe reported (`finance.sync_payout_account`). */
export async function syncPayoutAccount(
	accountId: string,
	status: PayoutAccountStatus,
): Promise<{ account: PayoutAccount; payoutReady: boolean }> {
	const row = await serviceRpc("sync_payout_account", {
		p_account_id: accountId,
		p_status: status,
	});
	return { account: payoutAccountOf(row.account as Row), payoutReady: row.payout_ready === true };
}

/**
 * Bump the project behind a card payment once its door applied an event (ST6): a settled, refunded or
 * disputed escrow lock changes both parties' boards. As the service role, like the door itself; a
 * failed lookup leaves the TTL to clear it, and the outcome passes through untouched.
 */
async function touchPaymentProject(
	outcome: EventOutcome,
	match: { id?: string | null; providerRef?: string | null },
): Promise<EventOutcome> {
	if (outcome.outcome !== "applied" || !(match.id || match.providerRef)) return outcome;
	try {
		const payments = getServiceClient().schema("finance").from("inbound_payments")
			.select("project_stage_id, ticket_id");
		const { data } = await (match.id
			? payments.eq("id", match.id)
			: payments.eq("provider_ref", match.providerRef!)).limit(1).maybeSingle();
		const row = data as { project_stage_id: string | null; ticket_id: string | null } | null;
		if (row) {
			await touchProjectsOf(getServiceClient().schema("projects") as unknown as SupabaseClient, {
				stageIds: row.project_stage_id ? [row.project_stage_id] : [],
				ticketIds: row.ticket_id ? [row.ticket_id] : [],
			});
		}
	} catch {
		// The TTL clears what a failed lookup could not bump.
	}
	return outcome;
}

/** What a processor door did with one event — the `outcome` it stored on the event's claim. */
export interface EventOutcome {
	outcome: "applied" | "replayed" | "unmatched" | "ignored";
	detail: string | null;
	raw: Row;
}

function outcomeOf(row: Row): EventOutcome {
	const outcome = row.outcome;
	if (
		outcome !== "applied" && outcome !== "replayed" && outcome !== "unmatched" &&
		outcome !== "ignored"
	) {
		throw new Error(`unexpected webhook outcome: ${String(outcome)}`);
	}
	return { outcome, detail: typeof row.detail === "string" ? row.detail : null, raw: row };
}

/**
 * `payment_intent.succeeded` → `finance.settle_card_payment`. `paymentId` is the intent's
 * `metadata.projective_payment_id`: when no payment is bound to the intent yet, the door binds the
 * unbound payment it names and settles it (audits/finance.md N1).
 */
export async function settleCardPayment(args: {
	eventId: string;
	paymentIntent: string;
	paymentId: string | null;
	amountReceived: number;
	currency: string;
	livemode: boolean;
}): Promise<EventOutcome> {
	return touchPaymentProject(
		outcomeOf(
		await serviceRpc("settle_card_payment", {
			p_event_id: args.eventId,
			p_provider_ref: args.paymentIntent,
			p_amount_received: args.amountReceived,
			p_currency: args.currency,
			p_livemode: args.livemode,
			p_payment_id: args.paymentId,
		}),
		),
		{ id: args.paymentId, providerRef: args.paymentIntent },
	);
}

/** A card payment the recovery sweep leased (`finance.claim_unsettled_card_payments`). */
export interface UnsettledCardPayment {
	paymentId: string;
	/** The intent it is bound to; `null` when the bind was lost. */
	providerRef: string | null;
	amountCents: number;
	currency: string;
}

/** Lease the card payments still unsettled after `olderThanMinutes` (`finance.claim_unsettled_card_payments`). */
export async function claimUnsettledCardPayments(
	limit: number,
	olderThanMinutes = 15,
): Promise<UnsettledCardPayment[]> {
	const { data, error } = await getServiceClient().schema("finance").rpc("claim_unsettled_card_payments", {
		p_older_than: `${olderThanMinutes} minutes`,
		p_limit: limit,
	});
	if (error) {
		throw new Error(
			`finance.claim_unsettled_card_payments failed (${error.code ?? "no code"}): ${error.message}`,
		);
	}
	return ((data ?? []) as Row[]).map((row) => ({
		paymentId: String(row.payment_id),
		providerRef: typeof row.provider_ref === "string" ? row.provider_ref : null,
		amountCents: num(row.amount_cents) ?? 0,
		currency: String(row.currency).toUpperCase(),
	}));
}

/** `payment_intent.payment_failed` / `.canceled` → `finance.record_card_payment_failure`. */
export async function recordCardPaymentFailure(args: {
	eventId: string;
	paymentIntent: string;
	status: "failed" | "canceled";
	reason: string | null;
	livemode: boolean;
}): Promise<EventOutcome> {
	return outcomeOf(
		await serviceRpc("record_card_payment_failure", {
			p_event_id: args.eventId,
			p_provider_ref: args.paymentIntent,
			p_status: args.status,
			p_reason: args.reason,
			p_livemode: args.livemode,
		}),
	);
}

/** `identity.verification_session.*` → `finance.apply_identity_event`. */
export async function applyIdentityEvent(args: {
	eventId: string;
	eventType:
		| "identity.verification_session.verified"
		| "identity.verification_session.requires_input"
		| "identity.verification_session.canceled";
	session: string;
	errorCode: string | null;
	livemode: boolean;
}): Promise<EventOutcome> {
	return outcomeOf(
		await serviceRpc("apply_identity_event", {
			p_event_id: args.eventId,
			p_event_type: args.eventType,
			p_session_ref: args.session,
			p_error_code: args.errorCode,
			p_livemode: args.livemode,
		}),
	);
}

/** `transfer.created` → `finance.record_transfer_created`. */
export async function recordTransferCreated(args: {
	eventId: string;
	transfer: string;
	destination: string | null;
	amount: number;
	currency: string;
	payoutId: string | null;
	livemode: boolean;
}): Promise<EventOutcome> {
	return outcomeOf(
		await serviceRpc("record_transfer_created", {
			p_event_id: args.eventId,
			p_transfer_ref: args.transfer,
			p_destination: args.destination,
			p_amount: args.amount,
			p_currency: args.currency,
			p_payout_id: args.payoutId,
			p_livemode: args.livemode,
		}),
	);
}

/** `charge.dispute.created` → `finance.record_dispute_opened`. */
export async function recordDisputeOpened(args: {
	eventId: string;
	dispute: string;
	paymentIntent: string | null;
	amount: number;
	currency: string;
	reason: string | null;
	livemode: boolean;
}): Promise<EventOutcome> {
	return touchPaymentProject(
		outcomeOf(
		await serviceRpc("record_dispute_opened", {
			p_event_id: args.eventId,
			p_dispute_ref: args.dispute,
			p_provider_ref: args.paymentIntent,
			p_amount: args.amount,
			p_currency: args.currency,
			p_reason: args.reason,
			p_livemode: args.livemode,
		}),
		),
		{ providerRef: args.paymentIntent },
	);
}
// #endregion

// #region Processor doors added after the fiat rails (Decision #126)
/**
 * `charge.dispute.closed` → `finance.record_dispute_closed`. The dispute's own facts (its intent,
 * amount, currency, reason) let the door record the case when `.created` has not arrived yet.
 */
export async function recordDisputeClosed(args: {
	eventId: string;
	dispute: string;
	status: string;
	paymentIntent: string | null;
	amount: number | null;
	currency: string | null;
	reason: string | null;
	livemode: boolean;
}): Promise<EventOutcome> {
	return touchPaymentProject(
		outcomeOf(
		await serviceRpc("record_dispute_closed", {
			p_event_id: args.eventId,
			p_dispute_ref: args.dispute,
			p_status: args.status,
			p_livemode: args.livemode,
			p_provider_ref: args.paymentIntent,
			p_amount: args.amount,
			p_currency: args.currency,
			p_reason: args.reason,
		}),
		),
		{ providerRef: args.paymentIntent },
	);
}

/**
 * `charge.dispute.updated` / `.funds_withdrawn` / `.funds_reinstated` → `finance.record_dispute_updated`.
 * Records a fact on the case (its review, its funds); never moves money.
 */
export async function recordDisputeUpdated(args: {
	eventId: string;
	eventType:
		| "charge.dispute.updated"
		| "charge.dispute.funds_withdrawn"
		| "charge.dispute.funds_reinstated";
	dispute: string;
	paymentIntent: string | null;
	amount: number;
	currency: string;
	reason: string | null;
	status: string;
	livemode: boolean;
}): Promise<EventOutcome> {
	return touchPaymentProject(
		outcomeOf(
		await serviceRpc("record_dispute_updated", {
			p_event_id: args.eventId,
			p_event_type: args.eventType,
			p_dispute_ref: args.dispute,
			p_provider_ref: args.paymentIntent,
			p_amount: args.amount,
			p_currency: args.currency,
			p_reason: args.reason,
			p_status: args.status,
			p_livemode: args.livemode,
		}),
		),
		{ providerRef: args.paymentIntent },
	);
}

/**
 * `charge.refunded` → `finance.record_charge_refunded`: debits only what is newly refunded of the
 * charge's cumulative `amountRefunded`. An outcome carrying `retry` released its event claim (the
 * payment has not settled yet), so the caller must not acknowledge it.
 */
export async function recordChargeRefunded(args: {
	eventId: string;
	paymentIntent: string;
	amountRefunded: number;
	currency: string;
	refund: string | null;
	livemode: boolean;
}): Promise<EventOutcome> {
	return touchPaymentProject(
		outcomeOf(
		await serviceRpc("record_charge_refunded", {
			p_event_id: args.eventId,
			p_payment_intent: args.paymentIntent,
			p_amount_refunded: args.amountRefunded,
			p_currency: args.currency,
			p_refund_ref: args.refund,
			p_livemode: args.livemode,
		}),
		),
		{ providerRef: args.paymentIntent },
	);
}

/**
 * `refund.created` · `refund.updated` · `refund.failed` → `finance.record_refund_event` (FBP MR3): which
 * refund a refunded total was, bound to the row an operator started, or recorded as one made at
 * Stripe; a refund that fails or is canceled gives back what it took. Idempotent on the event id.
 */
export async function recordRefundEvent(args: {
	eventId: string;
	eventType: string;
	refund: string;
	paymentIntent: string;
	amount: number;
	currency: string;
	status: string;
	failureReason: string | null;
	cardRefundId: string | null;
	livemode: boolean;
}): Promise<EventOutcome> {
	return touchPaymentProject(
		outcomeOf(
			await serviceRpc("record_refund_event", {
				p_event_id: args.eventId,
				p_event_type: args.eventType,
				p_refund_ref: args.refund,
				p_payment_intent: args.paymentIntent,
				p_amount: args.amount,
				p_currency: args.currency,
				p_status: args.status,
				p_failure_reason: args.failureReason,
				p_card_refund_id: args.cardRefundId,
				p_livemode: args.livemode,
			}),
		),
		{ providerRef: args.paymentIntent },
	);
}

/** The Transfer exists: close the payout as paid (`finance.complete_payout`). */
export async function completePayout(payoutId: string, transferRef: string): Promise<Payout> {
	return payoutOf(
		await serviceRpc("complete_payout", { p_payout_id: payoutId, p_transfer_ref: transferRef }),
	);
}

/** Stripe definitively refused the Transfer: return the money (`finance.fail_payout`). */
export async function failPayout(payoutId: string, reason: string): Promise<Payout> {
	return payoutOf(
		await serviceRpc("fail_payout", { p_payout_id: payoutId, p_reason: reason.slice(0, 400) }),
	);
}

/** Stripe's code for a Transfer the platform's available balance in its currency cannot cover. */
export const BALANCE_INSUFFICIENT = "balance_insufficient";

/**
 * A withdrawal's Transfer was refused because the platform's Stripe balance in its currency is short
 * (audits/finance.md C17; Decision #337, ruling M5 (a); Stripe "Understanding Connect account balances":
 * a transfer the platform's available funds cannot cover fails and is not retried). The money is
 * already back in the wallet through `finance.fail_payout`; this writes one `finance.settlement_balance`
 * error to `ops.log_entries`, which the money alerts (MR4, `finance.%`) carry to a person. Never throws:
 * an alert that cannot be stored is logged to the console, and the payout's failure stands.
 */
export async function alertSettlementBalance(
	payout: { id: string; amountMinor: number; currency: string },
): Promise<void> {
	const currency = payout.currency.toUpperCase();
	try {
		const { error } = await getServiceClient().schema("ops").from("log_entries").insert({
			client_id: `payout:${payout.id}:${BALANCE_INSUFFICIENT}`,
			level: "error",
			message: `Payout ${payout.id}: Stripe refused the ${currency} transfer because the platform's ${currency} ` +
				`balance is short. The money is back in the wallet; fund the ${currency} balance or check its settlement account.`,
			occurred_at: new Date().toISOString(),
			source: "server",
			scope: "finance.settlement_balance",
			data: { payout_id: payout.id, currency, amount_minor: payout.amountMinor, code: BALANCE_INSUFFICIENT },
		});
		if (error) console.error("[payments:payout] settlement alert not stored", error.message);
	} catch (error) {
		console.error("[payments:payout] settlement alert not stored", error);
	}
}

/** `transfer.reversed` → `finance.record_transfer_reversed` (credits only what is newly reversed). */
export async function recordTransferReversed(args: {
	eventId: string;
	transfer: string;
	destination: string | null;
	amount: number;
	amountReversed: number;
	currency: string;
	payoutId: string | null;
	livemode: boolean;
}): Promise<EventOutcome> {
	return outcomeOf(
		await serviceRpc("record_transfer_reversed", {
			p_event_id: args.eventId,
			p_transfer_ref: args.transfer,
			p_destination: args.destination,
			p_amount: args.amount,
			p_amount_reversed: args.amountReversed,
			p_currency: args.currency,
			p_payout_id: args.payoutId,
			p_livemode: args.livemode,
		}),
	);
}

/** Connect `payout.paid` / `payout.failed` / `payout.canceled` → `finance.record_bank_payout`. */
export async function recordBankPayout(args: {
	eventId: string;
	eventType: "payout.paid" | "payout.failed" | "payout.canceled";
	account: string;
	bankPayout: string;
	status: BankPayoutStatus;
	failureCode: string | null;
	transfers: string[];
	priorPayouts: string[];
	livemode: boolean;
}): Promise<EventOutcome> {
	return outcomeOf(
		await serviceRpc("record_bank_payout", {
			p_event_id: args.eventId,
			p_event_type: args.eventType,
			p_account: args.account,
			p_bank_payout_ref: args.bankPayout,
			p_status: args.status,
			p_failure_code: args.failureCode,
			p_transfer_refs: args.transfers,
			p_prior_payout_refs: args.priorPayouts,
			p_livemode: args.livemode,
		}),
	);
}

/** A payout stuck in `pending`, as `finance.fn_claim_stale_payouts` leased it to the sweep. */
export interface StalePayout {
	id: string;
	walletId: string;
	amountCents: number;
	currency: string;
	/** Where its transfer goes; `null` when the owner no longer has a verified account. */
	destination: string | null;
	destinationMethodId: string | null;
	initiatedAt: string;
	sweepAttempts: number;
}

/** Lease up to `limit` stale pending payouts to the sweep (`finance.fn_claim_stale_payouts`). */
export async function claimStalePayouts(limit: number): Promise<StalePayout[]> {
	const { data, error } = await getServiceClient().schema("finance").rpc("fn_claim_stale_payouts", {
		p_limit: limit,
	});
	if (error) {
		throw new Error(
			`finance.fn_claim_stale_payouts failed (${error.code ?? "no code"}): ${error.message}`,
		);
	}
	return ((data ?? []) as Row[]).map((row) => ({
		id: String(row.id),
		walletId: String(row.wallet_id),
		amountCents: num(row.amount_cents) ?? 0,
		currency: String(row.currency).toUpperCase(),
		destination: typeof row.destination_account === "string" ? row.destination_account : null,
		destinationMethodId: typeof row.destination_method_id === "string"
			? row.destination_method_id
			: null,
		initiatedAt: String(row.initiated_at),
		sweepAttempts: num(row.sweep_attempts) ?? 0,
	}));
}

/** Map one run `finance.fn_claim_due_payout_schedules` returned onto the SSOT shape. */
export function payoutScheduleRunOf(row: Row): PayoutScheduleRun {
	return PayoutScheduleRunSchema.parse({
		scheduleId: row.schedule_id,
		runAt: row.run_at,
		outcome: row.outcome,
		amountCents: num(row.amount_cents) ?? 0,
		currency: String(row.currency ?? "").toUpperCase(),
		payout: row.payout && typeof row.payout === "object" ? payoutOf(row.payout as Row) : null,
		destination: typeof row.destination === "string" ? row.destination : null,
		replayed: row.replayed === true,
		detail: typeof row.detail === "string" ? row.detail.slice(0, 400) : null,
		code: typeof row.code === "string" ? row.code : null,
		paused: row.paused === true,
	});
}

/**
 * Run every due payout schedule (`finance.fn_claim_due_payout_schedules`): each claimed run is already
 * debited as its author through `finance.begin_payout`, skipped below the minimum, or refused.
 */
export async function claimDuePayoutSchedules(limit: number): Promise<PayoutScheduleRun[]> {
	const { data, error } = await getServiceClient().schema("finance").rpc(
		"fn_claim_due_payout_schedules",
		{ p_limit: limit },
	);
	if (error) {
		throw new Error(
			`finance.fn_claim_due_payout_schedules failed (${error.code ?? "no code"}): ${error.message}`,
		);
	}
	return (Array.isArray(data) ? data as Row[] : []).map(payoutScheduleRunOf);
}

/** Record a card a confirmed SetupIntent saved (`finance.record_saved_card`). */
export async function recordSavedCard(args: {
	ownerType: string;
	ownerId: string;
	paymentMethodRef: string;
	brand: string | null;
	last4: string | null;
	expMonth: number | null;
	expYear: number | null;
	createdBy: string | null;
	makeDefault: boolean;
}): Promise<SavedCardResult> {
	const row = await serviceRpc("record_saved_card", {
		p_owner_type: args.ownerType,
		p_owner_id: args.ownerId,
		p_payment_method_ref: args.paymentMethodRef,
		p_brand: args.brand,
		p_last4: args.last4,
		p_exp_month: args.expMonth,
		p_exp_year: args.expYear,
		p_created_by: args.createdBy,
		p_make_default: args.makeDefault,
	});
	return SavedCardResultSchema.parse({
		methodId: row.method_id,
		cardId: row.card_id,
		brand: String(row.brand ?? "unknown"),
		last4: typeof row.last4 === "string" ? row.last4 : null,
		expMonth: num(row.exp_month),
		expYear: num(row.exp_year),
		isDefault: row.is_default === true,
	});
}

/** One scheduled deposit the scheduler claimed. */
export interface ClaimedDeposit {
	payment: InboundPayment;
	ruleId: string;
	customerRef: string;
	paymentMethodRef: string;
	/**
	 * A run an earlier sweep claimed but never bound to a PaymentIntent, re-offered as the SAME payment
	 * so it is re-sent under the same Stripe idempotency key (`false` for a period claimed just now).
	 */
	retry: boolean;
}

/** Claim the recurring deposits that are due (`finance.claim_due_deposit_rules`). */
export async function claimDueDepositRules(limit: number): Promise<ClaimedDeposit[]> {
	const { data, error } = await getServiceClient().schema("finance").rpc(
		"claim_due_deposit_rules",
		{ p_limit: limit },
	);
	if (error) {
		throw new Error(
			`finance.claim_due_deposit_rules failed (${error.code ?? "no code"}): ${error.message}`,
		);
	}
	return (Array.isArray(data) ? data as Row[] : []).map((entry) => ({
		payment: inboundPaymentOf(entry.payment as Row),
		ruleId: String(entry.rule_id),
		customerRef: String(entry.customer_ref),
		paymentMethodRef: String(entry.payment_method_ref),
		retry: entry.retry === true,
	}));
}

/** Bind a scheduled run to its PaymentIntent, or record the refusal (`finance.bind_scheduled_payment`). */
export async function bindScheduledPayment(
	paymentId: string,
	providerRef: string | null,
	error: string | null,
): Promise<InboundPayment> {
	return inboundPaymentOf(
		await serviceRpc("bind_scheduled_payment", {
			p_payment_id: paymentId,
			p_provider_ref: providerRef,
			p_error: error,
		}),
	);
}
// #endregion
