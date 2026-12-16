import {
	type CardPaymentHandoff,
	type CardPaymentSweep,
	type CardPaymentSweepOutcome,
	type CardSetupConfig,
	type CheckoutOrderLink,
	type CardSetupHandoff,
	type ConfirmCardSetup,
	type ConnectAccountStatus,
	type ConnectOnboardingInput,
	type ConnectOnboardingLink,
	type CreateCardSetup,
	type CreateEscrowLockIntent,
	type CreateTopUpIntent,
	DEFAULT_LOCALE,
	formatMoney,
	type IdentitySessionHandoff,
	type InboundPayment,
	isHandledStripeEvent,
	isHandledStripeThinEvent,
	isSettledPaymentStatus,
	type KybOnboardingInput,
	type OnboardingReturn,
	type PaymentFundingPoll,
	type Payout,
	type PayoutAccountScope,
	payoutAccountStatusFor,
	type PayoutResult,
	type PayoutScheduleSweep,
	type SavedCardResult,
	safetyHoldSentence,
	stageSelectionRefusal,
	type StalePayoutOutcome,
	type StalePayoutSweep,
	type StripeWebhookOutcome,
	type StripeWebhookReceipt,
	type TransfersCapabilityStatus,
	type VerificationStatus,
	isStandInConnectAccount,
} from "@projective/types/finance";
import type { LegalCommitStamp } from "@projective/types/legal";
import { serverEnv } from "../../core/env.ts";
import { isBearerAuthorised } from "../../core/bearer.ts";
import {
	getStripe,
	type Stripe,
	type StripeSettings,
	stripeSettings,
	verifyStripeEventWithAny,
} from "../../core/stripe.ts";
import { getUserClient, isFinanceBackendLive } from "../../core/supabase.ts";
// Re-exported for the app's boot (apps/web/server.ts), which reaches the backend only through @server/services.
export { assertStripeKeyAllowed } from "../../core/stripe.ts";
import { fail, type FailureDetails, ok, type ServiceResult } from "../ServiceResult.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";
import { moneyWritesLive, moneyWritesOff } from "./money-gate.ts";
import { recordWebhookFailure } from "../ops/OpsHealthService.ts";
import {
	abandonCardPayment,
	abandonIdentityVerification,
	alertSettlementBalance,
	applyIdentityEvent,
	BALANCE_INSUFFICIENT,
	attachCardPayment,
	attachCheckoutOrder,
	attachIdentitySession,
	beginCardPayment,
	beginIdentityVerification,
	beginPayout,
	bindScheduledPayment,
	cardOwnerFor,
	claimDueDepositRules,
	claimDuePayoutSchedules,
	claimStalePayouts,
	claimUnsettledCardPayments,
	completePayout,
	type DbRefusal,
	ensurePurchaseWallet,
	failPayout,
	myVerificationStatus,
	openIdentityCase,
	payoutAccountFor,
	type PayoutAccountLookup,
	recordPayoutAccount,
	recordProcessorCustomer,
	readInboundPayment,
	recordSavedCard,
	settleCardPayment,
	type StalePayout,
	syncPayoutAccount,
	type UnsettledCardPayment,
} from "./live-payments.ts";
import {
	cancelStaleIntent,
	cancelSupersededIntent,
	classifyStripeError,
	createConnectAccount,
	createCustomer,
	createIdentitySession,
	createSavedCardPaymentIntent,
	customerOfPaymentMethod,
	createOffSessionPaymentIntent,
	createOnboardingLink,
	createPaymentIntent,
	createSetupIntent,
	createTransfer,
	findPaymentIntents,
	findPayoutTransfer,
	identityPullEventId,
	type IntentHandle,
	planCardSweep,
	retrieveConfirmedCard,
	retrieveIdentityDecision,
	retrievePaymentIntent,
	retrieveTransfersCapability,
	type StripeFailure,
} from "./stripe-rails.ts";
import { applyStripePlan, planStripeEvent, requireLedgerRow, syncConnectAccount } from "./stripe-webhook.ts";
import { planStalePayout } from "./payout-sweep.ts";
import {
	payoutScheduleSweepOf,
	type PayoutTransferSend,
	sendScheduledRun,
} from "./payout-schedules.ts";
import { chargeScheduledDeposit } from "./scheduled-deposits.ts";
import { paymentFundingState } from "./funding-state.ts";
import { syncTaxRecords, type TaxSync } from "./checkout-tax.ts";
import { fundingQuoteRefusal, lockFundingQuote } from "./funding-charge.ts";

/**
 * PaymentBackendService — the FAT half of the Stripe fiat rails, Phase 1 (root CLAUDE.md §8
 * Decision #125; SYSTEM_ARCHITECTURE §Integration Blueprints → Stripe). The `PaymentService` the
 * architecture names.
 *
 * Every user-initiated method follows one order, and the order is the safety property:
 *
 * 1. **Gate.** A signed-in caller (401), then `FINANCE_BACKEND_LIVE` AND a well-formed Stripe key
 *    (503 "not connected here") — so a half-configured environment refuses instead of half-working.
 * 2. **Record the request** through a user door (`finance.begin_*`), authorised as the caller by the
 *    database. The amount of an escrow lock is computed there, never taken from the browser.
 * 3. **Call Stripe** with an `Idempotency-Key` derived from the row step 2 wrote, so a retry can never
 *    create a second object for one attempt.
 * 4. **Bind** the Stripe object to the row (`finance.attach_*`), write-once.
 *
 * Nothing here marks money received, an account payable or an identity verified: those facts arrive
 * only through {@link handleStripeWebhook} (signature-verified) or a status the service read from
 * Stripe itself, and are applied by service-role doors no user can call.
 *
 * The charge pattern is Separate Charges & Transfers — the card is charged on the PLATFORM account and
 * credited to a Projective wallet; payouts transfer to connected accounts later. Not destination
 * charges, which would hand the money to a connected account the moment it is paid (Decision #125).
 */

type Result<T> = ServiceResult<T>;

// #region Plumbing
/** The payout a settlement-balance alert names. */
function payoutSent(payout: { id: string; amountCents: number; currency: string }) {
	return { id: payout.id, amountMinor: payout.amountCents, currency: payout.currency };
}

/**
 * Send a begun payout's Stripe Transfer and close it: the ONE send a manual withdrawal and a scheduled
 * run share. The Transfer is idempotent on the payout (`payout_transfer:<payout id>`). A definitive
 * refusal returns the money (`finance.fail_payout`, which also counts it against the schedule that
 * made the payout); an unknown answer leaves the payout pending with the money held, for the
 * `transfer.created` webhook or the stale-payout sweep to close.
 */
async function sendPayoutTransfer(
	stripe: Stripe,
	payout: Payout,
	destination: string,
): Promise<PayoutTransferSend> {
	let transferId: string;
	try {
		transferId = (await createTransfer(stripe, {
			payoutId: payout.id,
			amountMinor: payout.amountCents,
			currency: payout.currency,
			destination,
			walletId: payout.walletId,
			destinationMethodId: payout.destinationMethodId,
		})).id;
	} catch (error) {
		const failure = classifyStripeError(error);
		if (failure.kind === "refused") {
			await failPayout(payout.id, failure.code ?? "refused by the processor");
			if (failure.code === BALANCE_INSUFFICIENT) await alertSettlementBalance(payoutSent(payout));
			console.error("[payments:payout]", failure.code ?? "", failure.message);
			return { kind: "refused", code: failure.code ?? null };
		}
		console.error("[payments:payout]", failure.kind, failure.message);
		return { kind: "unknown", message: failure.message };
	}
	return { kind: "sent", payout: await completePayout(payout.id, transferId) };
}

/** Close one leased stale payout: complete it, re-send it, return it, or leave it for the next sweep. */
async function settleStalePayout(
	stripe: Stripe,
	payout: StalePayout,
): Promise<StalePayoutSweep["results"][number]> {
	const result = (outcome: StalePayoutOutcome, transfer: string | null, detail: string) => ({
		payoutId: payout.id,
		outcome,
		transfer,
		detail,
	});
	try {
		const found = payout.destination
			? await findPayoutTransfer(stripe, {
				payoutId: payout.id,
				destination: payout.destination,
				initiatedAt: payout.initiatedAt,
			})
			: null;
		const action = planStalePayout(payout, found, Date.now());
		if (action.kind === "complete") {
			await completePayout(payout.id, action.transfer);
			return result("completed", action.transfer, "its transfer was found");
		}
		if (action.kind === "fail" || !payout.destination) {
			const reason = action.kind === "fail" ? action.reason : "no verified payout account to send it to";
			await failPayout(payout.id, reason);
			return result("failed", null, reason);
		}
		try {
			const sent = await createTransfer(stripe, {
				payoutId: payout.id,
				amountMinor: payout.amountCents,
				currency: payout.currency,
				destination: payout.destination,
				walletId: payout.walletId,
				destinationMethodId: payout.destinationMethodId,
			});
			await completePayout(payout.id, sent.id);
			return result("completed", sent.id, "re-sent under its idempotency key");
		} catch (error) {
			const failure = classifyStripeError(error);
			if (failure.kind !== "refused") throw error;
			const reason = failure.code ?? "refused by the processor";
			await failPayout(payout.id, reason);
			if (failure.code === BALANCE_INSUFFICIENT) await alertSettlementBalance(payoutSent(payout));
			return result("failed", null, reason);
		}
	} catch (error) {
		console.error(
			"[payments:payout-sweep]",
			payout.id,
			error instanceof Error ? error.message : error,
		);
		return result("retry", null, "left for the next sweep");
	}
}

/** What the card sweep's step calls besides Stripe: the webhook's settle door, and the clock. */
export interface CardSweepDeps {
	settle: typeof settleCardPayment;
	now: () => number;
}

const LIVE_SWEEP: CardSweepDeps = { settle: settleCardPayment, now: () => Date.now() };

/**
 * Settle, cancel or leave one leased card payment: the recovery sweep's step
 * (audits/finance.md N1, CO15), decided by `planCardSweep`.
 *
 * - A succeeded intent is applied exactly as its webhook would be, through
 *   `finance.settle_card_payment`, under the claim `evt_sweep_<intent>` — so a sweep that runs twice
 *   replays, and the real `payment_intent.succeeded` arriving later finds the payment settled.
 * - An intent still waiting on its payer 24 hours after it was created is canceled at Stripe
 *   (`cancelStaleIntent`: re-read first, keyed on the intent). The sweep only counts it: the handled
 *   `payment_intent.canceled` webhook stays the one writer of the payment's row.
 */
export async function sweepCardPayment(
	stripe: Stripe,
	payment: UnsettledCardPayment,
	deps: CardSweepDeps = LIVE_SWEEP,
): Promise<CardPaymentSweep["results"][number]> {
	const result = (outcome: CardPaymentSweepOutcome, intent: string | null, detail: string) => ({
		paymentId: payment.paymentId,
		outcome,
		paymentIntent: intent,
		detail,
	});
	try {
		const plan = planCardSweep(await findPaymentIntents(stripe, payment), deps.now());
		if (plan.kind === "settle") {
			const settled = requireLedgerRow(
				await deps.settle({
					eventId: `evt_sweep_${plan.intent.id}`,
					paymentIntent: plan.intent.id,
					paymentId: payment.paymentId,
					amountReceived: plan.intent.amountReceived,
					currency: plan.intent.currency,
					livemode: plan.intent.livemode,
				}),
			);
			return result("settled", plan.intent.id, settled.detail ?? settled.outcome);
		}
		if (plan.kind === "cancel") {
			const left = await cancelStaleIntent(stripe, plan.intent.id, deps.now());
			return left.canceled
				? result("canceled", plan.intent.id, "unpaid 24 hours after it began; canceled at Stripe")
				: result("unpaid", plan.intent.id, `left as ${left.status}`);
		}
		return result("unpaid", payment.providerRef, "no succeeded PaymentIntent yet");
	} catch (error) {
		console.error(
			"[payments:card-sweep]",
			payment.paymentId,
			error instanceof Error ? error.message : error,
		);
		return result("retry", payment.providerRef, "left for the next sweep");
	}
}

const NOT_CONNECTED = "Card payments aren't connected in this environment.";

/**
 * How a card payment's processor answers are said — the refusals {@link cardPayment} and
 * {@link stripeFailed} give, which the checkout's `checkoutPayment` simulation repeats word for word.
 */
export const PROCESSOR_ANSWERS = {
	declined: "The card was declined. Nothing was charged — choose another card.",
	refused: "The payment processor refused this payment. Nothing was charged.",
	unreachable: "Couldn't reach the payment processor. Try again — nothing was charged twice.",
} as const;

function signedOut<T>(message = "Sign in to continue."): Result<T> {
	return fail(401, { message });
}

/**
 * A rail that cannot run here: with the money switch off, the one refusal every money write gives
 * (`money-gate.ts`); with it on but Stripe not configured, the rail's own sentence.
 */
function notConnected<T>(message = NOT_CONNECTED): Result<T> {
	return moneyWritesLive() ? fail(503, { message }) : moneyWritesOff<T>();
}

/**
 * A Stripe webhook delivery this endpoint refused or could not handle: reported to the ops record as
 * facts only (the endpoint, the status, a reason code, and the event's id and type once it was
 * verified; OPS5), then answered as it is. A burst of them alerts (`ops.fn_watch_webhooks`).
 */
async function webhookRefused<T>(
	provider: "stripe" | "stripe-v2",
	reason: string,
	result: Result<T>,
	event: { eventId?: string; eventType?: string } = {},
): Promise<Result<T>> {
	await recordWebhookFailure({ provider, status: result.status, reason, ...event });
	return result;
}

function refused<T>(refusal: DbRefusal): Result<T> {
	return fail(refusal.status, {
		message: refusal.message,
		errors: refusal.errors,
		details: refusal.details,
	});
}

/** The Stripe settings, when payments may call Stripe here; `null` otherwise. */
function liveSettings(): StripeSettings | null {
	return isFinanceBackendLive() ? stripeSettings() : null;
}

/**
 * A development stand-in payout account (`acct_DEV…`, `acct_seed_…`) has no Stripe twin, so there is no
 * hosted onboarding to open for it (Decision #691): refused plainly instead of failing at Stripe.
 */
function standInRefusal<T>(): Result<T> {
	return fail(409, {
		message:
			"This payout account is a development stand-in that Stripe has never seen, so there is nothing to update there.",
	});
}

/**
 * Answer a Stripe failure. Stripe's own text goes to the log, never to a production browser. In
 * DEVELOPMENT (`DENO_ENV=development`) the sentence also carries Stripe's code and message, so a
 * test-mode setup problem (Identity not activated on the account, a country Connect refuses) reads on
 * the page that hit it instead of only in the server log.
 */
function stripeFailed<T>(label: string, failure: StripeFailure, refusedMessage: string): Result<T> {
	console.error(`[payments:${label}]`, failure.kind, failure.code ?? "", failure.message);
	const detail = serverEnv().appEnv === "development"
		? ` (Stripe: ${failure.code ? `${failure.code} — ` : ""}${failure.message})`
		: "";
	switch (failure.kind) {
		case "refused":
			return fail(422, { message: refusedMessage + detail });
		case "misconfigured":
			return fail(503, {
				message: "Payments are misconfigured here. Nothing was charged." + detail,
			});
		default:
			return fail(503, { message: PROCESSOR_ANSWERS.unreachable + detail });
	}
}

/** An absolute URL on the app's public origin (`APP_URL`), for Stripe to redirect a browser to. */
function appUrl(path: string, params: Record<string, string | null | undefined> = {}): string {
	const url = new URL(path, serverEnv().appUrl);
	for (const [key, value] of Object.entries(params)) {
		if (value) url.searchParams.set(key, value);
	}
	return url.toString();
}

/** The query that addresses a payout account's owner (and where to land) on the connect routes. */
function ownerParams(owner: PayoutAccountScope, back?: OnboardingReturn | null): Record<string, string | null> {
	return {
		scope: owner.scope,
		teamId: owner.scope === "team" ? owner.teamId ?? null : null,
		businessId: owner.scope === "business" ? owner.businessId ?? null : null,
		back: back === "settings" ? "settings" : null,
	};
}
// #endregion

// #region Card payments
/**
 * What the browser does next with an intent, read off Stripe's own status: take a card, answer the
 * bank's challenge, or just wait for the webhook.
 */
function confirmationOf(status: string): CardPaymentHandoff["confirmation"] {
	if (status === "requires_action") return "authenticate";
	if (status === "processing" || status === "succeeded" || status === "requires_capture") return "none";
	return "collect";
}

/** The browser handoff for a bound payment. */
function handoffOf(
	payment: InboundPayment,
	intent: IntentHandle,
	settings: StripeSettings,
	replayed: boolean,
): Result<CardPaymentHandoff> {
	if (!intent.clientSecret) {
		console.error("[payments:intent] PaymentIntent returned no client secret", intent.id);
		return fail(502, {
			message: "The payment processor didn't return a way to confirm this payment.",
		});
	}
	return ok({
		paymentId: payment.id,
		purpose: payment.purpose,
		status: payment.status,
		lockStatus: payment.lockStatus,
		amount: {
			minor: payment.amountCents,
			currency: payment.currency,
			display: formatMoney(payment.amountCents, payment.currency, DEFAULT_LOCALE),
			origin: null,
		},
		providerRef: intent.id,
		clientSecret: intent.clientSecret,
		publishableKey: settings.publishableKey,
		mode: settings.mode,
		replayed,
		confirmation: confirmationOf(intent.status),
	}, { status: replayed ? 200 : 201 });
}

/**
 * Whether a new checkout attempt charges a different figure than the live payment for its lines — a
 * different currency, amount, order total or conversion quote (Decision #435) — so the live one is
 * cancelled rather than resumed. Two orders below the smallest card payment are charged the same amount,
 * so what the order takes of it is compared too.
 */
export function supersedes(
	next: InboundPayment,
	checkout: CheckoutOrderLink,
	live: InboundPayment,
): boolean {
	return next.currency !== live.currency || next.amountCents !== live.amountCents ||
		(checkout.expectedMinor ?? next.amountCents) !== live.amountCents - live.topupRemainderCents ||
		(checkout.fxQuoteId ?? null) !== (live.checkout?.fxQuoteId ?? live.fxQuoteId ?? null);
}

/**
 * Cancel a live payment a newer attempt supersedes: its intent at Stripe when one exists (refused when
 * the bank is already processing it), then the attempt itself. `false` when it could not be.
 */
async function cancelSuperseded(accessToken: string, live: InboundPayment): Promise<boolean> {
	if (live.providerRef) {
		const canceled = await cancelSupersededIntent(getStripe(), live.providerRef).catch((error) => {
			console.error("[payments:supersede] could not cancel", live.providerRef, error);
			return null;
		});
		if (!canceled?.canceled) return false;
	}
	const abandoned = await abandonCardPayment(
		accessToken,
		live.id,
		"superseded by a new quote or currency",
	);
	// With its intent cancelled the old attempt can no longer be paid, whatever the ledger answered.
	return abandoned.ok || !!live.providerRef;
}

/**
 * The shared flow behind every card-payment entry point. With `savedCard` (a `pm_…` the payer's
 * members can see), that card is charged in place; without it the browser collects a card.
 */
async function cardPayment(
	actor: ReadActor,
	request: Parameters<typeof beginCardPayment>[1],
	savedCard: string | null = null,
	checkout: CheckoutOrderLink | null = null,
): Promise<Result<CardPaymentHandoff>> {
	if (!canReadLive(actor)) return signedOut("Sign in to pay.");
	const settings = liveSettings();
	if (!settings) return notConnected();

	const begun = await beginCardPayment(actor.accessToken, request);
	if (!begun.ok) return refused(begun.refusal);
	let payment = begun.value.payment;
	let replayed = begun.value.replayed;

	// The order this top-up pays for is named BEFORE any intent exists: a saved card is confirmed
	// server-side the moment its intent is created, and the webhook settling it must already know
	// which order to place (Decision #153). Write-once, so a replayed attempt re-names the same one.
	if (checkout && payment.status === "requires_payment") {
		const linked = await attachCheckoutOrder(actor.accessToken, payment.id, checkout);
		if (!linked.ok) {
			// A second tab: drop this attempt and resume the live payment for the same lines, so the
			// buyer is never charged twice.
			const liveId = linked.refusal.details?.reason === "payment_in_progress"
				? linked.refusal.details.paymentId
				: null;
			const live = typeof liveId === "string"
				? await readInboundPayment(actor.accessToken, liveId).catch(() => null)
				: null;
			if (!live || (live.status !== "requires_payment" && live.status !== "processing")) {
				return refused(linked.refusal);
			}
			if (supersedes(payment, checkout, live)) {
				// The live payment charges another figure for these lines — the buyer switched the currency
				// they pay in, or the quote behind it was replaced (Decision #435): an unpaid one is cancelled
				// and this attempt goes ahead; one the bank is already processing stays in progress.
				if (
					live.status !== "requires_payment" || !(await cancelSuperseded(actor.accessToken, live))
				) {
					return refused(linked.refusal);
				}
				const relinked = await attachCheckoutOrder(actor.accessToken, payment.id, checkout);
				if (!relinked.ok) return refused(relinked.refusal);
				if (relinked.value) payment = relinked.value;
			} else {
				if (!replayed) {
					await abandonCardPayment(
						actor.accessToken,
						payment.id,
						"superseded by a payment in progress",
					);
				}
				payment = live;
				replayed = true;
			}
		} else if (linked.value) payment = linked.value;
	}

	// A replayed key names an attempt that already ended one way or another; its key cannot start
	// another payment, and saying so is better than handing back a secret for a dead intent.
	if (isSettledPaymentStatus(payment.status)) {
		return fail(409, { message: "This payment has already been made." });
	}
	if (payment.status === "canceled") {
		return fail(409, {
			message: `That payment attempt ended${
				payment.failureReason ? ` (${payment.failureReason})` : ""
			}. Start a new one.`,
		});
	}

	const stripe = getStripe();
	let intent: IntentHandle;
	try {
		if (payment.providerRef) {
			intent = await retrievePaymentIntent(stripe, payment.providerRef);
		} else if (savedCard) {
			// The Customer is read from Stripe, where the card lives: a card the ledger lists but Stripe
			// no longer holds (detached, or a record from before the rails) is refused, not guessed at.
			const customer = await customerOfPaymentMethod(stripe, savedCard).catch(() => null);
			if (!customer) {
				await abandonCardPayment(actor.accessToken, payment.id, "saved card unavailable");
				return fail(422, {
					message: "That card can't be charged. Choose another card, or add a new one.",
				});
			}
			intent = await createSavedCardPaymentIntent(stripe, payment, customer, savedCard);
		} else {
			intent = await createPaymentIntent(stripe, payment);
		}
	} catch (error) {
		const failure = classifyStripeError(error);
		if (failure.kind === "refused" && !payment.providerRef) {
			await abandonCardPayment(
				actor.accessToken,
				payment.id,
				failure.code ?? "refused by the processor",
			);
		}
		return stripeFailed(
			"intent",
			failure,
			savedCard ? PROCESSOR_ANSWERS.declined : PROCESSOR_ANSWERS.refused,
		);
	}

	if (!payment.providerRef) {
		const bound = await attachCardPayment(actor.accessToken, payment.id, intent.id);
		if (!bound.ok) {
			// A PaymentIntent now exists that the ledger could not bind — and a saved card's was already
			// charged at creation (`confirm: true`). Nothing is lost either way: the next retry under the
			// same key re-creates the SAME intent (Stripe idempotency) and binds it, and without a retry
			// `settle_card_payment` binds it by its `projective_payment_id` when the webhook arrives,
			// or the card-payment sweep does (audits/finance.md N1).
			console.error("[payments:intent] could not bind", intent.id, bound.refusal.message);
			return refused(bound.refusal);
		}
		payment = bound.value;
	}
	return handoffOf(payment, intent, settings, replayed);
}

// #endregion

// #region Connect
/** The status projection for an owner, from a lookup plus whatever Stripe just reported. */
function accountStatusOf(
	lookup: PayoutAccountLookup,
	capability: TransfersCapabilityStatus | null,
	override?: { status: ConnectAccountStatus["status"]; payoutReady: boolean },
): ConnectAccountStatus {
	return {
		ownerType: lookup.ownerType,
		ownerId: lookup.ownerId,
		accountId: lookup.account?.accountId ?? null,
		status: override?.status ?? lookup.account?.status ?? "not_started",
		transfersCapability: capability,
		payoutReady: override?.payoutReady ?? lookup.payoutReady,
	};
}

/**
 * A same-origin PATH to send a browser back to, or the fallback. Never an absolute URL: a return target
 * a caller could choose would turn Stripe's hosted page into an open redirect wearing this domain.
 */
function safeReturnPath(path: string | undefined, fallback: string): string {
	return path && /^\/(?!\/)[A-Za-z0-9\-._~/?=&%]*$/.test(path) ? path : fallback;
}

/** The refresh/return URLs Stripe-hosted onboarding sends the person back to. */
function onboardingUrls(owner: PayoutAccountScope, back?: OnboardingReturn | null) {
	return {
		refreshUrl: appUrl("/api/finance/connect/refresh", ownerParams(owner, back)),
		returnUrl: appUrl("/api/finance/connect/return", ownerParams(owner, back)),
	};
}
// #endregion

/**
 * The `escrow_lock` quote a converted card funding is charged on, locked by the payer's commit in the
 * same request as the card payment's begin (Decision #730): at exactly the charge they confirmed
 * (`expectedCharge`), or the quote the payment begun under this attempt key is bound to, so a retried
 * press replays it. `quote: null` when the card is charged in the project's own currency. A figure that
 * moved refuses 409 `price_changed` naming the new charge, and nothing is written.
 */
async function escrowLockQuote(
	input: CreateEscrowLockIntent,
	actor: ReadActor,
): Promise<
	| { ok: true; quote: { id: string; fromMinor: number; fromCurrency: string } | null }
	| { ok: false; status: number; message: string; details?: FailureDetails }
> {
	const confirmed = input.expectedCharge ?? null;
	if (!confirmed || confirmed.currency.toUpperCase() === input.currency.toUpperCase()) {
		return { ok: true, quote: null };
	}
	if (!canReadLive(actor)) return { ok: false, status: 401, message: "Sign in to pay." };
	const { data, error } = await getUserClient(actor.accessToken).schema("projects").from("projects")
		.select("client_business_id, client_user_id, owner_user_id").eq("id", input.projectId)
		.maybeSingle();
	if (error) {
		console.error("[payments:escrow-quote]", error.code, error.message);
		return {
			ok: false,
			status: 503,
			message: "We couldn't reach this project just now. Try again.",
		};
	}
	const project = data as
		| { client_business_id: string | null; client_user_id: string | null; owner_user_id: string }
		| null;
	if (!project) return { ok: false, status: 404, message: "That project wasn't found." };
	const lock = await lockFundingQuote({
		payer: project.client_business_id
			? { scope: "business", id: project.client_business_id }
			: { scope: "personal", id: project.client_user_id ?? project.owner_user_id },
		listed: { minor: input.expectedAmountMinor, currency: input.currency },
		refTable: input.ticketId ? "tickets" : "project_stages",
		refId: input.ticketId ?? input.stageId,
		confirmed,
		purpose: "escrow_lock",
		attemptKey: input.idempotencyKey,
	}, actor);
	const refused = fundingQuoteRefusal(lock);
	if (refused || !lock.ok) {
		return refused
			? { ok: false, ...refused }
			: { ok: false, status: 409, message: "Review the figure, then try again." };
	}
	return { ok: true, quote: lock.quote };
}

export class PaymentBackendService {
	// #region Money in
	/**
	 * Fund a stage's escrow by card — the One-Off upfront lock and the Pipeline "Buy Now" lock. The
	 * database computes the amount (the sum the escrow hold will take) and refuses if it differs from
	 * what the payer was shown. On `payment_intent.succeeded` the money is credited to the paying
	 * business's wallet and the stage is funded from it, as the payer, re-authorised at that moment.
	 * With `ticketId` (Decision #166) only that ticket is funded, at its own price. A confirmed
	 * `stageIds` selection (Decision #428) must be that one stage: a later stage is held on arrival, so
	 * naming one is refused (409) before any intent exists. With `expectedCharge` in the payer's own
	 * currency (Decision #435) the card is charged that figure on an `escrow_lock` quote this commit locks
	 * (Decision #730), and a figure that moved refuses 409 `price_changed` before any intent exists.
	 */
	static async createEscrowLockIntent(
		input: CreateEscrowLockIntent,
		actor: ReadActor,
	): Promise<Result<CardPaymentHandoff>> {
		const refusal = stageSelectionRefusal([input.stageId], input.stageIds);
		if (refusal) return fail(409, { message: refusal, errors: { stageIds: "not_fundable" } });
		if (!canReadLive(actor)) return signedOut("Sign in to pay.");
		if (!liveSettings()) return notConnected();
		const converted = await escrowLockQuote(input, actor);
		if (!converted.ok) {
			return fail(converted.status, { message: converted.message, details: converted.details });
		}
		const quote = converted.quote;
		return cardPayment(actor, {
			purpose: "escrow_lock",
			walletId: null,
			projectId: input.projectId,
			stageId: input.stageId,
			ticketId: input.ticketId ?? null,
			fxQuoteId: quote?.id ?? null,
			legalAcceptance: input.legalAcceptance ?? null,
			expectedAmountMinor: quote ? quote.fromMinor : input.expectedAmountMinor,
			currency: quote ? quote.fromCurrency : input.currency,
			idempotencyKey: input.idempotencyKey,
		});
	}

	/**
	 * Pay for ONE paid revision round by card (Decision #199). The database prices it from the round's
	 * snapshot and applies `projects.fund_paid_revision`'s gates before any intent exists; on
	 * `payment_intent.succeeded` the payer's wallet is credited and the round's escrow is held from it,
	 * as the payer, which is what opens the round. `projectId` and `stageId` are row ids.
	 */
	static createPaidRevisionIntent(
		input: {
			projectId: string;
			stageId: string;
			revisionId: string;
			expectedAmountMinor: number;
			currency: string;
			idempotencyKey: string;
			/**
			 * The payer's `escrow_lock` conversion quote for this round (Decision #435), locked by the same
			 * commit that calls this (Decision #730); `expectedAmountMinor` and `currency` are then its charge.
			 */
			fxQuoteId?: string | null;
			/** The Escrow Terms version the acceptance dialog showed (LG3). */
			legalAcceptance?: LegalCommitStamp | null;
		},
		actor: ReadActor,
	): Promise<Result<CardPaymentHandoff>> {
		return cardPayment(actor, {
			purpose: "escrow_lock",
			walletId: null,
			projectId: input.projectId,
			stageId: input.stageId,
			revisionId: input.revisionId,
			fxQuoteId: input.fxQuoteId ?? null,
			legalAcceptance: input.legalAcceptance ?? null,
			expectedAmountMinor: input.expectedAmountMinor,
			currency: input.currency.toUpperCase(),
			idempotencyKey: input.idempotencyKey,
		});
	}

	/**
	 * Top a wallet up by card — the processor half of the wallet's Top up action. Credited on
	 * `payment_intent.succeeded`, never on the browser's word.
	 */
	static createTopUpIntent(
		input: CreateTopUpIntent,
		actor: ReadActor,
	): Promise<Result<CardPaymentHandoff>> {
		return cardPayment(actor, {
			purpose: "wallet_topup",
			walletId: input.walletId,
			projectId: null,
			stageId: null,
			expectedAmountMinor: input.amountMinor,
			currency: input.currency,
			idempotencyKey: input.idempotencyKey,
		});
	}

	/**
	 * Pay for a checkout by card or express wallet: the charge is a top-up of the PAYING account's
	 * wallet (created in the charge currency if it has none), after which the order is settled from
	 * that wallet exactly as a wallet purchase is — one charge path, one ledger (the model every escrow
	 * lock already follows). The browser confirms the returned PaymentIntent, waits for
	 * {@link paymentStatus} to report it settled, then places the wallet order; when `checkout` is
	 * given, the settling webhook ALSO places it, as the payer, under the same key — so the order exists
	 * even if the browser never comes back (Decision #153), and whichever arrives second replays.
	 */
	static async createCheckoutCardPayment(
		input: {
			ownerType: string;
			ownerId: string;
			amountMinor: number;
			currency: string;
			idempotencyKey: string;
			/** The saved card's `pm_…` to charge in place; `null` to collect a card in the browser. */
			savedCardRef?: string | null;
			/** The order this top-up pays for — placed by the settling webhook if the browser does not. */
			checkout?: CheckoutOrderLink | null;
		},
		actor: ReadActor,
	): Promise<Result<CardPaymentHandoff>> {
		if (!canReadLive(actor)) return signedOut("Sign in to pay.");
		if (!liveSettings()) return notConnected();
		const wallet = await ensurePurchaseWallet(actor.accessToken, input.ownerType, input.ownerId, input.currency);
		if (!wallet.ok) return refused(wallet.refusal);
		return cardPayment(actor, {
			purpose: "wallet_topup",
			walletId: wallet.value,
			projectId: null,
			stageId: null,
			expectedAmountMinor: input.amountMinor,
			currency: input.currency.toUpperCase(),
			idempotencyKey: input.idempotencyKey,
		}, input.savedCardRef ?? null, input.checkout ?? null);
	}

	/**
	 * Where one card payment stands, for the surface that is waiting on it: `succeeded` only once the
	 * signed webhook has credited the wallet — never on the browser's word.
	 */
	static async paymentStatus(
		paymentId: string,
		actor: ReadActor,
	): Promise<Result<{ payment: InboundPayment }>> {
		if (!canReadLive(actor)) return signedOut("Sign in to see this payment.");
		if (!isFinanceBackendLive()) return notConnected();
		try {
			const payment = await readInboundPayment(actor.accessToken, paymentId);
			if (!payment) return fail(404, { message: "That payment wasn't found." });
			return ok({ payment });
		} catch (error) {
			console.error("[payments:status]", error instanceof Error ? error.message : error);
			return fail(503, { message: "Couldn't read that payment just now." });
		}
	}

	/**
	 * The poll a surface runs while a card payment for a ticket's escrow is pending: the payment's own
	 * status beside the funding state it leaves the ticket in (`paymentFundingState`, one derivation
	 * with the board). Same gate and RLS as {@link paymentStatus}; a top-up funds no escrow and is a 404.
	 */
	static async paymentFunding(paymentId: string, actor: ReadActor): Promise<Result<PaymentFundingPoll>> {
		const read = await PaymentBackendService.paymentStatus(paymentId, actor);
		if (!read.ok || !read.data) return read as Result<never>;
		const { payment } = read.data;
		if (payment.purpose !== "escrow_lock") return fail(404, { message: "That payment doesn't fund an escrow." });
		return ok({
			paymentId: payment.id,
			status: payment.status,
			lockStatus: payment.lockStatus,
			funding: paymentFundingState(payment),
		});
	}
	// #endregion

	// #region Payout accounts
	/**
	 * Start or resume Stripe-hosted payout onboarding: creates the owner's connected account on first
	 * use (Accounts v2, Express dashboard, recipient configuration), records it, and returns a fresh
	 * single-use link. An account that is already payable gets an update link instead.
	 */
	static async startConnectOnboarding(
		input: ConnectOnboardingInput,
		actor: ReadActor,
	): Promise<Result<ConnectOnboardingLink>> {
		if (!canReadLive(actor)) return signedOut("Sign in to set up payouts.");
		if (!liveSettings()) return notConnected("Payouts aren't connected in this environment.");
		const owner: PayoutAccountScope = {
			scope: input.scope,
			teamId: input.teamId ?? null,
			businessId: input.businessId ?? null,
		};

		const lookup = await payoutAccountFor(actor.accessToken, owner);
		if (!lookup.ok) return refused(lookup.refusal);
		const stripe = getStripe();

		let account = lookup.value.account;
		if (account && isStandInConnectAccount(account.accountId)) return standInRefusal();
		let capability: TransfersCapabilityStatus | null = null;
		if (!account) {
			let created: { id: string; capability: TransfersCapabilityStatus | null };
			try {
				created = await createConnectAccount(stripe, {
					ownerType: lookup.value.ownerType,
					ownerId: lookup.value.ownerId,
					displayName: lookup.value.displayName,
					contactEmail: lookup.value.contactEmail,
					country: input.country,
				});
			} catch (error) {
				return stripeFailed(
					"connect:create",
					classifyStripeError(error),
					"Stripe couldn't open a payout account for that country. Check it and try again.",
				);
			}
			const recorded = await recordPayoutAccount(actor.accessToken, owner, created.id);
			if (!recorded.ok) return refused(recorded.refusal);
			account = recorded.value;
			capability = created.capability;
			// The row is recorded as `pending_verification`; Stripe has already said where the new
			// account stands, so store THAT, or this response and the next status read disagree.
			const reported = capability ? payoutAccountStatusFor(capability) : null;
			if (reported && reported !== account.status) {
				try {
					await syncPayoutAccount(account.accountId, reported);
					account = { ...account, status: reported };
				} catch (error) {
					console.error("[payments:connect:sync]", error instanceof Error ? error.message : error);
				}
			}
		}

		try {
			const link = await createOnboardingLink(
				stripe,
				account.accountId,
				onboardingUrls(owner, input.returnTo),
				account.status === "verified",
			);
			return ok({
				url: link.url,
				expiresAt: link.expiresAt,
				account: accountStatusOf({ ...lookup.value, account }, capability),
			}, { status: 201 });
		} catch (error) {
			return stripeFailed(
				"connect:link",
				classifyStripeError(error),
				"Stripe couldn't open onboarding for this account right now.",
			);
		}
	}

	/**
	 * A fresh onboarding link for an EXISTING account — what Stripe's `refresh_url` needs (a link is
	 * single-use and short-lived). Never creates an account: a refresh with no account is a 404.
	 */
	static async refreshConnectOnboarding(
		owner: PayoutAccountScope,
		actor: ReadActor,
		back?: OnboardingReturn | null,
	): Promise<Result<{ url: string }>> {
		if (!canReadLive(actor)) return signedOut("Sign in to set up payouts.");
		if (!liveSettings()) return notConnected("Payouts aren't connected in this environment.");
		const lookup = await payoutAccountFor(actor.accessToken, owner);
		if (!lookup.ok) return refused(lookup.refusal);
		const account = lookup.value.account;
		if (!account) return fail(404, { message: "Start payout setup first." });
		if (isStandInConnectAccount(account.accountId)) return standInRefusal();
		try {
			const link = await createOnboardingLink(
				getStripe(),
				account.accountId,
				onboardingUrls(owner, back),
				account.status === "verified",
			);
			return ok({ url: link.url });
		} catch (error) {
			return stripeFailed(
				"connect:refresh",
				classifyStripeError(error),
				"Stripe couldn't reopen onboarding for this account right now.",
			);
		}
	}

	/**
	 * Where the owner's payout account stands. With `sync`, the account is re-read from Stripe and a
	 * changed status is applied through the service-role door — which also keeps the person's
	 * `payout_ready` earning gate in step. A Stripe that cannot be reached leaves the stored status
	 * standing (and says the capability is unknown) rather than failing the read.
	 */
	static async connectStatus(
		owner: PayoutAccountScope,
		actor: ReadActor,
		opts: { sync: boolean },
	): Promise<Result<ConnectAccountStatus>> {
		if (!canReadLive(actor)) return signedOut("Sign in to see your payouts.");
		if (!isFinanceBackendLive()) {
			return notConnected("Payouts aren't connected in this environment.");
		}
		const lookup = await payoutAccountFor(actor.accessToken, owner);
		if (!lookup.ok) return refused(lookup.refusal);
		const account = lookup.value.account;
		// A development stand-in (`acct_DEV…` from the sandbox, `acct_seed_…` from the seeds) has no
		// Stripe twin.
		if (!account || !opts.sync || !stripeSettings() || isStandInConnectAccount(account.accountId)) {
			return ok(accountStatusOf(lookup.value, null));
		}

		let capability: TransfersCapabilityStatus | null;
		try {
			capability = await retrieveTransfersCapability(getStripe(), account.accountId);
		} catch (error) {
			console.error("[payments:connect:status]", classifyStripeError(error).message);
			return ok(accountStatusOf(lookup.value, null));
		}
		const status = payoutAccountStatusFor(capability);
		if (status === account.status) return ok(accountStatusOf(lookup.value, capability));
		try {
			const synced = await syncPayoutAccount(account.accountId, status);
			return ok(
				accountStatusOf(lookup.value, capability, { status, payoutReady: synced.payoutReady }),
			);
		} catch (error) {
			console.error("[payments:connect:sync]", error instanceof Error ? error.message : error);
			return ok(accountStatusOf(lookup.value, capability));
		}
	}
	// #endregion

	// #region Identity
	/**
	 * Start a Stripe Identity check (government ID captured live + a matching selfie) for the calling
	 * freelancer — the Level-2 KYC half of the earning gate. The DECISION arrives only through the
	 * webhook; this returns the hosted `url` and the Stripe.js `clientSecret`, either of which runs it.
	 */
	static async createIdentitySession(
		actor: ReadActor,
		opts: { returnPath?: string } = {},
	): Promise<Result<IdentitySessionHandoff>> {
		if (!canReadLive(actor)) return signedOut("Sign in to verify your identity.");
		const settings = liveSettings();
		if (!settings) return notConnected("Identity checks aren't connected in this environment.");

		const begun = await beginIdentityVerification(actor.accessToken);
		if (!begun.ok) return refused(begun.refusal);
		const opened = begun.value;

		let session;
		try {
			session = await createIdentitySession(
				getStripe(),
				opened.id,
				actor.userId,
				appUrl(safeReturnPath(opts.returnPath, "/wallet"), { identity: "returned" }),
			);
		} catch (error) {
			const failure = classifyStripeError(error);
			if (failure.kind === "refused") {
				await abandonIdentityVerification(
					actor.accessToken,
					opened.id,
					failure.code ?? "refused by the processor",
				);
			}
			return stripeFailed(
				"identity",
				failure,
				"Stripe couldn't start an identity check right now.",
			);
		}

		const bound = await attachIdentitySession(actor.accessToken, opened.id, session.id);
		if (!bound.ok) {
			console.error("[payments:identity] could not bind", session.id, bound.refusal.message);
			return refused(bound.refusal);
		}
		return ok({
			caseId: bound.value.id,
			status: bound.value.status,
			providerRef: session.id,
			url: session.url,
			clientSecret: session.clientSecret,
			publishableKey: settings.publishableKey,
			mode: settings.mode,
		}, { status: 201 });
	}
	// #endregion

	// #region Verification (Level-2 KYC · Level-3 KYB) — /settings/verification
	/**
	 * PULL the caller's open identity decision from Stripe and apply it — the webhook's twin for an
	 * environment that has none (local development without `stripe listen`) and for the moment a
	 * person lands back from the hosted flow, before the webhook has arrived.
	 *
	 * The decision is applied through the SAME service-role door the webhook uses
	 * (`finance.apply_identity_event`), under a deterministic event id per session and outcome
	 * ({@link identityPullEventId}), so re-reading replays and a later webhook for the same decision
	 * finds the case already decided. A session nobody has submitted, or one Stripe is still
	 * processing, applies nothing. A synthetic development session (`vs_dev_…`) is never sent to
	 * Stripe. Stripe being unreachable leaves the stored status standing: the read still answers.
	 */
	static async syncIdentity(
		actor: ReadActor,
	): Promise<Result<{ applied: boolean; stripeStatus: string | null }>> {
		if (!canReadLive(actor)) return signedOut("Sign in to see your verification.");
		if (!liveSettings()) return ok({ applied: false, stripeStatus: null });
		const open = await openIdentityCase(actor.accessToken, actor.userId);
		if (!open.ok) return refused(open.refusal);
		const ref = open.value?.sessionRef ?? null;
		if (!ref || !ref.startsWith("vs_") || ref.startsWith("vs_dev_")) {
			return ok({ applied: false, stripeStatus: null });
		}
		let read: Awaited<ReturnType<typeof retrieveIdentityDecision>>;
		try {
			read = await retrieveIdentityDecision(getStripe(), ref);
		} catch (error) {
			console.error("[payments:identity:sync]", classifyStripeError(error).message);
			return ok({ applied: false, stripeStatus: null });
		}
		const decision = read.decision;
		if (!decision) return ok({ applied: false, stripeStatus: read.status });
		try {
			const outcome = await applyIdentityEvent({
				eventId: identityPullEventId(ref, decision),
				eventType: decision.eventType,
				session: ref,
				errorCode: decision.errorCode,
				livemode: decision.livemode,
			});
			return ok({ applied: outcome.outcome === "applied", stripeStatus: read.status });
		} catch (error) {
			console.error("[payments:identity:sync]", error instanceof Error ? error.message : error);
			return ok({ applied: false, stripeStatus: read.status });
		}
	}

	/**
	 * The caller's verification picture: their own KYC, their personal payout account, and the KYB of
	 * every client business they belong to. Statuses only.
	 *
	 * With `sync` (the page's Refresh, and a landing back from Stripe's identity flow) every check the
	 * page shows is re-read from Stripe first and a changed status applied — the identity decision
	 * ({@link syncIdentity}), the personal payout account and each business account the caller can
	 * manage ({@link connectStatus} with `sync`) — so the page is current without the webhook. Each
	 * changed status moves the database's own gates (`payout_ready`, the KYB stamp) and the Discovery
	 * Score triggers exactly as the webhook would.
	 */
	static async verificationStatus(
		actor: ReadActor,
		opts: { sync?: boolean } = {},
	): Promise<Result<VerificationStatus>> {
		if (!canReadLive(actor)) return signedOut("Sign in to see your verification.");
		if (!isFinanceBackendLive()) {
			return notConnected("Verification isn't connected in this environment.");
		}
		if (opts.sync) {
			const identity = await PaymentBackendService.syncIdentity(actor);
			if (!identity.ok) console.error("[payments:verify:sync]", identity.message);
		}
		const row = await myVerificationStatus(actor.accessToken);
		if (!row.ok) return refused(row.refusal);
		const payout = await PaymentBackendService.connectStatus(
			{ scope: "personal", teamId: null, businessId: null },
			actor,
			{ sync: opts.sync === true },
		);
		if (opts.sync) {
			const managed = row.value.businesses.filter((b) => b.canManage && b.kybStatus !== "verified");
			const synced = await Promise.all(managed.map((b) =>
				PaymentBackendService.connectStatus(
					{ scope: "business", teamId: null, businessId: b.id },
					actor,
					{ sync: true },
				)
			));
			// A business whose account just verified changed its KYB in the database; read it back.
			if (synced.some((r) => r.ok && r.data?.status === "verified")) {
				const reread = await myVerificationStatus(actor.accessToken);
				if (reread.ok) row.value.businesses = reread.value.businesses;
			}
		}
		return ok({
			...row.value,
			kycTier: row.value.kycTier as 1 | 2 | 3 | null,
			payoutAccount: payout.ok && payout.data ? payout.data : null,
			processorConnected: liveSettings() !== null,
		});
	}

	/**
	 * Start (or resume) the Level-3 KYB check for a client business: Stripe Connect onboarding for the
	 * business's own account. A verified account marks the business KYB-verified
	 * (`finance.sync_payout_account`); the return URL lands on `/settings/verification`.
	 */
	static startKybOnboarding(
		input: KybOnboardingInput,
		actor: ReadActor,
	): Promise<Result<ConnectOnboardingLink>> {
		return PaymentBackendService.startConnectOnboarding({
			scope: "business",
			teamId: null,
			businessId: input.businessId,
			country: input.country,
			returnTo: "settings",
		}, actor);
	}
	// #endregion

	// #region Money out — withdrawals
	/**
	 * Withdraw from a wallet to its owner's verified Connect account. The database authorises, applies
	 * the earning gates and the minimum, checks a named destination is one of the owner's active payout
	 * methods, and DEBITS the wallet (`finance.begin_payout`); then the Transfer is created, idempotent on
	 * the payout id. A definitive Stripe refusal returns the money (`finance.fail_payout`); an unknown
	 * answer (network, 5xx) leaves the payout pending with the money held — retrying the same attempt key
	 * re-sends the SAME transfer request, `transfer.created` closes it either way, and the stale-payout
	 * sweep ({@link sweepStalePayouts}) closes it if neither does.
	 */
	static async withdraw(
		input: {
			walletId: string;
			amountMinor: number;
			currency: string;
			instant: boolean;
			idempotencyKey: string;
			destinationMethodId: string | null;
		},
		actor: ReadActor,
	): Promise<Result<PayoutResult>> {
		if (!canReadLive(actor)) return signedOut("Sign in to withdraw.");
		if (!liveSettings()) return notConnected("Withdrawals aren't connected in this environment.");

		const begun = await beginPayout(actor.accessToken, input);
		if (!begun.ok) return refused(begun.refusal);
		// The Safety Hold (Decision #529): nothing moved, and the person is told when they can withdraw.
		if (begun.value.held) {
			return fail(423, {
				message: safetyHoldSentence(begun.value.heldUntil),
				details: { reason: "safety_hold", heldUntil: begun.value.heldUntil },
			});
		}
		const { payout, destination, replayed } = begun.value;
		if (payout.status !== "pending" || !destination) {
			return ok({ payout, destination, replayed }, { status: 200 });
		}

		const sent = await sendPayoutTransfer(getStripe(), payout, destination);
		if (sent.kind === "refused") {
			return fail(422, {
				message: "Stripe couldn't send this payout. The money is back in your wallet.",
			});
		}
		if (sent.kind === "unknown") {
			return ok({ payout, destination, replayed }, {
				status: 202,
				message: "Your payout is on its way; its confirmation is still arriving.",
			});
		}
		return ok({ payout: sent.payout, destination, replayed }, { status: replayed ? 200 : 201 });
	}
	// #endregion

	// #region Payout schedules
	/**
	 * Run every due payout schedule — run by the scheduler (`POST /api/finance/cron/payout-schedules`,
	 * Decision #337, ruling M6). `finance.fn_claim_due_payout_schedules` claims each due weekly, monthly
	 * or threshold schedule and, in its own transaction, withdraws the whole of Available as the
	 * schedule's author through `finance.begin_payout` — the gates, the minimum and the debit of a
	 * manual withdrawal — or skips it below the minimum, or records the refusal (three in a row pause it
	 * and tell the author). Each begun payout's Transfer then goes out through the send a manual
	 * withdrawal uses ({@link sendScheduledRun}). Gated like the other sweeps: nothing is claimed, so
	 * nothing is debited, where the processor is not connected.
	 */
	static async runPayoutSchedules(limit = 50): Promise<Result<PayoutScheduleSweep>> {
		if (!liveSettings()) {
			return notConnected("Scheduled payouts aren't connected in this environment.");
		}
		const runs = await claimDuePayoutSchedules(limit);
		const stripe = getStripe();
		const deps = {
			send: (payout: Payout, destination: string) =>
				sendPayoutTransfer(stripe, payout, destination),
		};
		const results = [];
		for (const run of runs) results.push(await sendScheduledRun(run, deps));
		return ok(payoutScheduleSweepOf(results));
	}
	// #endregion

	// #region Saved cards
	/**
	 * What the browser needs to mount the card form BEFORE a SetupIntent exists (Stripe's deferred-intent
	 * flow): the publishable key and the mode, and nothing that names an owner. The form collects the
	 * card first; {@link createCardSetup} opens the SetupIntent only when the person presses Save, so an
	 * Add card dialog that is opened and abandoned creates nothing at Stripe. Gated like every other
	 * card call — signed in (401), then connected here (503) — so a page never mounts a form whose Save
	 * could only be refused.
	 */
	static cardSetupConfig(actor: ReadActor): Result<CardSetupConfig> {
		if (!canReadLive(actor)) return signedOut("Sign in to save a card.");
		const settings = liveSettings();
		if (!settings) return notConnected("Saving cards isn't connected in this environment.");
		return ok({ publishableKey: settings.publishableKey, mode: settings.mode });
	}

	/**
	 * Start saving a card: resolve (and authorise) the owner, make sure they have a Stripe Customer —
	 * created once, recorded through the database so two racing requests share one — and open a
	 * SetupIntent for the Payment Element. Called when the person presses Save, after the form has
	 * collected the card (the intent matches the card-only form, `setupIntentParams`). Nothing is saved
	 * until {@link confirmCardSetup}.
	 */
	static async createCardSetup(input: CreateCardSetup, actor: ReadActor): Promise<Result<CardSetupHandoff>> {
		if (!canReadLive(actor)) return signedOut("Sign in to save a card.");
		const settings = liveSettings();
		if (!settings) return notConnected("Saving cards isn't connected in this environment.");
		const contextId = input.scope === "personal" ? null : input.contextId ?? null;

		const owner = await cardOwnerFor(actor.accessToken, input.scope, contextId);
		if (!owner.ok) return refused(owner.refusal);
		const stripe = getStripe();
		const cardOwner = {
			ownerType: owner.value.ownerType,
			ownerId: owner.value.ownerId,
			displayName: owner.value.displayName,
			contactEmail: owner.value.contactEmail,
			createdBy: actor.userId,
		};

		let customerRef = owner.value.customerRef;
		try {
			if (!customerRef) {
				const created = await createCustomer(stripe, cardOwner);
				const recorded = await recordProcessorCustomer(actor.accessToken, input.scope, contextId, created.id);
				if (!recorded.ok) return refused(recorded.refusal);
				customerRef = recorded.value;
			}
			const intent = await createSetupIntent(stripe, customerRef, cardOwner);
			if (!intent.clientSecret) {
				return fail(502, { message: "Stripe didn't return a way to save this card." });
			}
			return ok({
				setupIntentId: intent.id,
				clientSecret: intent.clientSecret,
				publishableKey: settings.publishableKey,
				mode: settings.mode,
				scope: input.scope,
				contextId,
			}, { status: 201 });
		} catch (error) {
			return stripeFailed("card:setup", classifyStripeError(error), "Stripe couldn't start saving a card.");
		}
	}

	/**
	 * Record the card a SetupIntent saved. The browser's "it worked" is only a prompt: the SetupIntent is
	 * re-read from Stripe and must have succeeded, on THIS owner's Customer, for THIS owner — then the
	 * card's display facts (brand, last four, expiry) are recorded through the service-role door.
	 */
	static async confirmCardSetup(input: ConfirmCardSetup, actor: ReadActor): Promise<Result<SavedCardResult>> {
		if (!canReadLive(actor)) return signedOut("Sign in to save a card.");
		if (!liveSettings()) return notConnected("Saving cards isn't connected in this environment.");
		const contextId = input.scope === "personal" ? null : input.contextId ?? null;

		const owner = await cardOwnerFor(actor.accessToken, input.scope, contextId);
		if (!owner.ok) return refused(owner.refusal);

		let card;
		try {
			card = await retrieveConfirmedCard(getStripe(), input.setupIntentId);
		} catch (error) {
			return stripeFailed("card:confirm", classifyStripeError(error), "That card setup wasn't found.");
		}
		if (
			card.status !== "succeeded" || !card.paymentMethodId ||
			!owner.value.customerRef || card.customerId !== owner.value.customerRef ||
			card.ownerType !== owner.value.ownerType || card.ownerId !== owner.value.ownerId
		) {
			return fail(409, { message: "That card hasn't been confirmed for this account." });
		}
		try {
			const saved = await recordSavedCard({
				ownerType: owner.value.ownerType,
				ownerId: owner.value.ownerId,
				paymentMethodRef: card.paymentMethodId,
				brand: card.brand,
				last4: card.last4,
				expMonth: card.expMonth,
				expYear: card.expYear,
				createdBy: actor.userId,
				makeDefault: input.makeDefault === true,
			});
			return ok(saved, { status: 201 });
		} catch (error) {
			console.error("[payments:card:record]", error instanceof Error ? error.message : error);
			return fail(503, { message: "The card was saved at Stripe but couldn't be recorded. Try again." });
		}
	}
	// #endregion

	// #region Scheduled deposits
	/**
	 * Whether a scheduler's `Authorization: Bearer …` header carries `FINANCE_CRON_SECRET` (≥ 32
	 * characters; a placeholder or a short secret authorises nothing). Compared in constant time.
	 */
	static isCronAuthorised(authorization: string | null): boolean {
		return isBearerAuthorised(authorization, serverEnv().financeCronSecret);
	}

	/**
	 * Charge every recurring deposit that is due — run by the scheduler (`POST /api/finance/cron/deposits`).
	 * Each claimed run is an inbound payment made by the rule's author; its off-session PaymentIntent is
	 * idempotent on that payment's id (`scheduled_deposit:<payment id>`) and settles through the
	 * ordinary webhook. A card the bank refuses counts against the rule (three strikes pause it). A
	 * transient failure leaves the run unbound, and `finance.claim_due_deposit_rules` re-offers that SAME
	 * run on a later sweep (`retried` counts them) — so the period is charged once, never skipped
	 * (`chargeScheduledDeposit`).
	 */
	static async processDueDeposits(
		limit = 50,
	): Promise<
		Result<{ claimed: number; retried: number; charged: number; refused: number; pending: number }>
	> {
		if (!liveSettings()) return notConnected("Recurring deposits aren't connected in this environment.");
		const claimed = await claimDueDepositRules(limit);
		const stripe = getStripe();
		const deps = {
			createIntent: (run: (typeof claimed)[number]) =>
				createOffSessionPaymentIntent(stripe, run.payment, run.customerRef, run.paymentMethodRef),
			bind: bindScheduledPayment,
		};
		const counts = { charged: 0, refused: 0, pending: 0 };
		for (const run of claimed) counts[await chargeScheduledDeposit(run, deps)]++;
		return ok({ claimed: claimed.length, retried: claimed.filter((run) => run.retry).length, ...counts });
	}
	// #endregion

	// #region Unsettled card payments
	/**
	 * Credit every card payment Stripe charged but the ledger never settled, and cancel every intent
	 * left waiting on its payer for a day — run by the scheduler (`POST /api/finance/cron/card-payments`,
	 * audits/finance.md N1, CO15). Each payment still `requires_payment` /
	 * `processing` past its grace period is leased once per window
	 * (`finance.claim_unsettled_card_payments`) and looked up at Stripe by its intent or, when the bind
	 * was lost, by its `projective_payment_id`: a succeeded intent is settled through the webhook's own
	 * door, and one still `requires_*` 24 hours after it was created is canceled ({@link sweepCardPayment}).
	 * The only write at Stripe is that cancel; a Stripe or database outage leaves the payment for the
	 * next sweep.
	 */
	static async sweepUnsettledCardPayments(limit = 50): Promise<Result<CardPaymentSweep>> {
		if (!liveSettings()) return notConnected();
		const claimed = await claimUnsettledCardPayments(limit);
		const stripe = getStripe();
		const results: CardPaymentSweep["results"] = [];
		for (const payment of claimed) results.push(await sweepCardPayment(stripe, payment));
		const count = (outcome: CardPaymentSweepOutcome) =>
			results.filter((r) => r.outcome === outcome).length;
		return ok({
			claimed: claimed.length,
			settled: count("settled"),
			unpaid: count("unpaid"),
			canceled: count("canceled"),
			retry: count("retry"),
			results,
		});
	}
	// #endregion

	// #region Stale payouts
	/**
	 * Reconcile withdrawals stuck in `pending` — their transfer's answer was lost and no
	 * `transfer.created` closed them — run by the scheduler (`POST /api/finance/cron/payouts`, Decision
	 * #202). Each leased payout (`finance.fn_claim_stale_payouts`) is matched to the transfer Stripe made
	 * for it and completed; with none, it is re-sent under the same idempotency key inside the key's
	 * 24-hour life, and returned to the wallet after it. A Stripe outage leaves it for the next sweep.
	 */
	static async sweepStalePayouts(limit = 50): Promise<Result<StalePayoutSweep>> {
		if (!liveSettings()) return notConnected("Withdrawals aren't connected in this environment.");
		const claimed = await claimStalePayouts(limit);
		const stripe = getStripe();
		const results: StalePayoutSweep["results"] = [];
		for (const payout of claimed) results.push(await settleStalePayout(stripe, payout));
		const count = (outcome: StalePayoutOutcome) =>
			results.filter((r) => r.outcome === outcome).length;
		return ok({
			claimed: claimed.length,
			completed: count("completed"),
			failed: count("failed"),
			retry: count("retry"),
			results,
		});
	}
	// #endregion

	// #region Tax records
	/**
	 * Make at Stripe the tax records the ledger owes it (Decision #490, CK4) — run by the scheduler
	 * (`POST /api/finance/cron/tax`): a tax transaction from each order placed on a Stripe Tax
	 * calculation, then a reversal of each refunded line's tax, each idempotent at Stripe and recorded
	 * once. Nothing is due while `tax_collection_enabled` is off. A Stripe or database outage leaves the
	 * rest for the next sweep.
	 */
	static async sweepTaxRecords(limit = 50): Promise<Result<TaxSync>> {
		if (!liveSettings()) return notConnected("Tax collection isn't connected in this environment.");
		return ok(await syncTaxRecords(limit, getStripe()));
	}
	// #endregion

	// #region Webhook
	/**
	 * Verify and apply one Stripe webhook delivery. `payload` must be the RAW body — the signature is an
	 * HMAC over the exact bytes.
	 *
	 * Status contract (Stripe retries any non-2xx for days): 400 for a missing or forged signature,
	 * 503 while webhooks are not configured here, 500 when the ledger could not record the event (so it
	 * is redelivered — safe, because every door is idempotent on the event id), and 200 for everything
	 * else, INCLUDING an event this endpoint ignores or cannot match: acknowledging it is what stops the
	 * retries, and the claim row keeps it for reconciliation. The one exception is a card settlement,
	 * acknowledged only once its ledger row exists (Decision #200): one that cannot be credited yet
	 * released its claim, so it answers 500 and Stripe's retry settles it — except a settlement whose
	 * amount / currency can never match its payment, or one for a business that is now archived (which
	 * takes no money in, Decision #248 (k)), each acknowledged into reconciliation (one ops row, claim
	 * kept, listed by `finance.v_ops_unledgered_payments`) because no retry may credit it. A refund of a
	 * payment that has not settled yet also answers 500 (its claim released, `requireClaimKept`), so the
	 * retry debits it once the settlement has landed.
	 */
	static async handleStripeWebhook(
		payload: string,
		signature: string | null,
	): Promise<Result<StripeWebhookReceipt>> {
		const settings = liveSettings();
		if (!settings?.webhookSecret) {
			return webhookRefused(
				"stripe",
				"not_configured",
				notConnected("Stripe webhooks aren't configured here."),
			);
		}
		if (!signature) {
			return webhookRefused(
				"stripe",
				"signature_missing",
				fail(400, { message: "Missing Stripe-Signature header." }),
			);
		}

		let event;
		try {
			const secrets = [settings.webhookSecret, settings.connectWebhookSecret].filter((
				s,
			): s is string => !!s);
			event = await verifyStripeEventWithAny(payload, signature, secrets);
		} catch (error) {
			const reason = error instanceof Error ? error.message.split("\n")[0] : String(error);
			console.warn("[payments:webhook] rejected delivery:", reason);
			return webhookRefused(
				"stripe",
				"signature_invalid",
				fail(400, { message: "Invalid Stripe signature." }),
			);
		}

		const receipt = (
			outcome: StripeWebhookOutcome,
			detail: string | null,
		): Result<StripeWebhookReceipt> =>
			ok({ received: true, eventId: event.id, type: event.type, outcome, detail });

		if (!isHandledStripeEvent(event.type)) return receipt("ignored", "event type not handled");
		// A test-mode event reaching a live deployment (or the reverse) is someone's misrouted endpoint,
		// never money this ledger should move.
		if (event.livemode !== (settings.mode === "live")) {
			return receipt(
				"ignored",
				`a ${event.livemode ? "live" : "test"}-mode event on a ${settings.mode}-mode deployment`,
			);
		}
		const plan = planStripeEvent(event);
		if (plan.kind === "ignore") return receipt("ignored", plan.reason);

		try {
			const applied = await applyStripePlan(event.id, plan, event.livemode);
			return receipt(applied.outcome, applied.detail);
		} catch (error) {
			console.error(
				"[payments:webhook]",
				event.id,
				event.type,
				error instanceof Error ? error.message : error,
			);
			return webhookRefused(
				"stripe",
				"handler_failed",
				fail(500, { message: "The event could not be recorded; Stripe will retry it." }),
				{ eventId: event.id, eventType: event.type },
			);
		}
	}

	/**
	 * Verify and apply one Accounts v2 THIN event delivery (`/api/finance/webhooks/stripe-v2`). A thin
	 * event names the account and nothing else, so the account is re-read from Stripe and its current
	 * capability applied (`syncConnectAccount`) — idempotent by value, so a redelivery re-applies the
	 * truth rather than replaying a stale snapshot. Same status contract as {@link handleStripeWebhook}.
	 */
	static async handleStripeThinWebhook(
		payload: string,
		signature: string | null,
	): Promise<Result<StripeWebhookReceipt>> {
		const settings = liveSettings();
		if (!settings?.thinWebhookSecret) {
			return webhookRefused(
				"stripe-v2",
				"not_configured",
				notConnected("Stripe v2 webhooks aren't configured here."),
			);
		}
		if (!signature) {
			return webhookRefused(
				"stripe-v2",
				"signature_missing",
				fail(400, { message: "Missing Stripe-Signature header." }),
			);
		}

		let notification;
		try {
			notification = await getStripe().parseEventNotificationAsync(payload, signature, settings.thinWebhookSecret);
		} catch (error) {
			const reason = error instanceof Error ? error.message.split("\n")[0] : String(error);
			console.warn("[payments:webhook-v2] rejected delivery:", reason);
			return webhookRefused(
				"stripe-v2",
				"signature_invalid",
				fail(400, { message: "Invalid Stripe signature." }),
			);
		}
		const n = notification as unknown as {
			id: string;
			type: string;
			livemode: boolean;
			related_object?: { id?: string; type?: string } | null;
		};
		const receipt = (outcome: StripeWebhookOutcome, detail: string | null): Result<StripeWebhookReceipt> =>
			ok({ received: true, eventId: n.id, type: n.type, outcome, detail });

		if (!isHandledStripeThinEvent(n.type)) return receipt("ignored", "event type not handled");
		if (n.livemode !== (settings.mode === "live")) {
			return receipt("ignored", `a ${n.livemode ? "live" : "test"}-mode event on a ${settings.mode}-mode deployment`);
		}
		const accountId = n.related_object?.id;
		if (!accountId || !/^acct_/.test(accountId)) return receipt("ignored", "the event names no account");
		try {
			const applied = await syncConnectAccount(accountId);
			return receipt(applied.outcome, applied.detail);
		} catch (error) {
			console.error("[payments:webhook-v2]", n.id, n.type, error instanceof Error ? error.message : error);
			return webhookRefused(
				"stripe-v2",
				"handler_failed",
				fail(500, { message: "The event could not be recorded; Stripe will retry it." }),
				{ eventId: n.id, eventType: n.type },
			);
		}
	}
	// #endregion
}
