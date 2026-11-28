import {
	type CardRefundInput,
	type CardRefundQuote,
	CardRefundQuoteSchema,
	type CardRefundView,
	CardRefundViewSchema,
	type UnledgeredPaymentsRead,
	UnledgeredPaymentsReadSchema,
} from "@projective/types/finance";
import { getStripe, isPaymentsLive, stripeSettings } from "../../core/stripe.ts";
import { getUserClient, isFinanceBackendLive } from "../../core/supabase.ts";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import type { ReadActor } from "../read-actor.ts";
import { refuseUnlessMoneyLive } from "./money-gate.ts";
import { classifyStripeError, createRefund } from "./stripe-rails.ts";

/**
 * CardRefundService — an operator refunds a card payment from inside Projective (FBP MR3; Decision
 * #464 (A)). The order is the rails' rule: the door records the request first
 * (`finance.begin_card_refund`: who, why, how much, refused unless the caller is a platform operator
 * signed in within 10 minutes), then Stripe is asked (`refunds.create`, under an idempotency key derived
 * from the row), then the refund's id is bound write-once (`finance.record_card_refund_attempt`). No
 * money moves here: the signed webhook's `charge.refunded` takes it back from the wallet, and a refund
 * that later fails is given back by `refund.failed`.
 *
 * Every door is the gate. A caller who is not an operator gets a 404 from every method, so a stranger
 * never learns the refund exists, as on `/admin/disputes` (Decision #212). The figures are the
 * database's: the quote is what the door enforces.
 */

// #region Row mapping (the SQL jsonb, snake_case)
type Row = Record<string, unknown>;

function camel(key: string): string {
	return key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
}

/** A jsonb object with its keys camel-cased, one level deep (nested objects are mapped by callers). */
function camelRow(row: Row): Row {
	return Object.fromEntries(Object.entries(row).map(([k, v]) => [camel(k), v]));
}

/** One `finance.fn_card_refund_json` object onto {@link CardRefundView}. */
export function toCardRefundView(row: Row): CardRefundView {
	return CardRefundViewSchema.parse(camelRow(row));
}

/** The facts the quote and the unledgered list share, with their wallet. */
function factsOf(row: Row): Row {
	const facts = camelRow(row);
	facts.wallet = camelRow((row.wallet ?? {}) as Row);
	return facts;
}

/** `finance.quote_card_refund`'s answer onto {@link CardRefundQuote}. */
export function toCardRefundQuote(row: Row): CardRefundQuote {
	const facts = factsOf(row);
	facts.refunds = Array.isArray(row.refunds) ? (row.refunds as Row[]).map(camelRow) : [];
	return CardRefundQuoteSchema.parse(facts);
}

/** `finance.read_unledgered_payments`'s answer onto {@link UnledgeredPaymentsRead}. */
export function toUnledgeredPayments(row: Row | null): UnledgeredPaymentsRead {
	return UnledgeredPaymentsReadSchema.parse({
		asOf: row?.as_of ?? new Date(0).toISOString(),
		payments: Array.isArray(row?.payments) ? (row.payments as Row[]).map(factsOf) : [],
	});
}
// #endregion

// #region Refusals
const NOT_FOUND = "That payment wasn't found.";
const UNREACHABLE = "We couldn't reach the ledger just now. Try again in a moment.";

/** The door's refusal as a result: a non-operator and an unknown payment are both a 404. */
export function refusalOf<T>(
	error: { code?: string; message: string; details?: string | null },
): ServiceResult<T> {
	const raw = error.message.trim();
	const match = /^([A-Za-z]+):\s*([\s\S]+)$/.exec(raw);
	const field = match?.[1] ?? null;
	const text = (match ? match[2] : raw).replace(/\s+/g, " ").trim();
	const sentence = text
		? `${text[0].toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? "" : "."}`
		: text;
	switch (error.code) {
		case "42501":
		case "P0002":
			return fail(404, { message: NOT_FOUND });
		case "P0001":
			if (raw === "reauth_required") {
				return fail(403, {
					message:
						"Sign in again to refund a card payment: your last sign-in was more than 10 minutes ago.",
					details: { code: "reauth_required" },
				});
			}
			break;
		case "22023":
			if (field === "amountMinor" || field === "reason") {
				const refundable = error.details && /^\d+$/.test(error.details)
					? Number(error.details)
					: null;
				return fail(422, {
					message: sentence,
					errors: { [field]: sentence },
					details: refundable !== null ? { refundableMinor: refundable } : undefined,
				});
			}
			return fail(422, { message: sentence });
		case "PC409":
			return fail(409, {
				message: sentence,
				errors: field === "idempotencyKey" ? { idempotencyKey: sentence } : undefined,
			});
	}
	console.error("[card-refund]", error.code, error.message);
	return fail(500, { message: "That didn't go through. Try again in a moment." });
}
// #endregion

// #region Reads
/**
 * Where one payment's card refund stands, for an operator: by the payment's id or its PaymentIntent.
 * 404 for anyone else and for an unknown payment; 503 without the live database.
 */
async function quote(payment: string, actor: ReadActor): Promise<ServiceResult<CardRefundQuote>> {
	if (!actor.accessToken) return fail(404, { message: NOT_FOUND });
	if (!isFinanceBackendLive()) {
		return fail(503, { message: "Card refunds need the live database." });
	}
	try {
		const { data, error } = await getUserClient(actor.accessToken).schema("finance").rpc(
			"quote_card_refund",
			{
				p_payment: payment.trim(),
			},
		);
		if (error) return refusalOf(error);
		if (!data) return fail(404, { message: NOT_FOUND });
		return ok(toCardRefundQuote(data as Row));
	} catch (error) {
		console.error("[card-refund:quote]", error instanceof Error ? error.message : error);
		return fail(503, { message: UNREACHABLE });
	}
}

/**
 * `/admin/ledger`'s Unledgered payments: every payment on `finance.v_ops_unledgered_payments` with its
 * refund facts. 403 for anyone but an operator (the page answers that with a 404), 401 with no session.
 */
async function unledgered(actor: ReadActor): Promise<ServiceResult<UnledgeredPaymentsRead>> {
	if (!isFinanceBackendLive()) {
		return fail(503, { message: "Unledgered payments need the live database." });
	}
	if (!actor.accessToken) return fail(401, { message: "Sign in to continue." });
	try {
		const { data, error } = await getUserClient(actor.accessToken).schema("finance").rpc(
			"read_unledgered_payments",
		);
		if (error) {
			if (error.code === "42501") return fail(403, { message: error.message });
			return fail(502, { message: "That couldn't be read just now. Please try again." });
		}
		return ok(toUnledgeredPayments(data as Row | null));
	} catch (error) {
		console.error("[card-refund:unledgered]", error instanceof Error ? error.message : error);
		return fail(503, { message: UNREACHABLE });
	}
}
// #endregion

// #region The refund
/**
 * Refund a card payment to the card it was charged on. Signed in (401) and the money switch (503)
 * first, then the door records the request; only then is Stripe asked, under the row's own key, and
 * the refund's id bound. A replay of the same attempt key returns the recorded row, and a row Stripe
 * has not answered yet is asked again under the same key, which returns the same Refund. Stripe
 * refusing the request outright closes the row `failed` (422); a transient failure leaves it asked
 * (502), for the operator to retry with the same key.
 */
async function refund(
	paymentId: string,
	input: CardRefundInput,
	actor: ReadActor,
): Promise<ServiceResult<CardRefundView>> {
	const refused = refuseUnlessMoneyLive<CardRefundView>(actor);
	if (refused) return refused;
	if (!isPaymentsLive()) {
		return fail(503, { message: "Card refunds aren't available on this server." });
	}
	const settings = stripeSettings();
	const db = getUserClient(actor.accessToken!).schema("finance");

	const begun = await db.rpc("begin_card_refund", {
		p_payment_id: paymentId,
		p_amount_minor: input.amountMinor,
		p_reason: input.reason,
		p_idempotency_key: input.idempotencyKey,
		p_livemode: settings ? settings.mode === "live" : null,
	});
	if (begun.error) return refusalOf(begun.error);
	const row = toCardRefundView(begun.data as Row);
	if (row.providerRef || row.status !== "requested") {
		return ok(row, { message: row.replayed ? "This refund was already asked for." : undefined });
	}

	const facts = await db.rpc("quote_card_refund", { p_payment: paymentId });
	const paymentIntent = (facts.data as Row | null)?.provider_ref;
	if (facts.error || typeof paymentIntent !== "string") {
		return fail(502, { message: "The refund is recorded but Stripe wasn't asked yet. Try again." });
	}

	let created: { id: string };
	try {
		created = await createRefund(getStripe(), {
			cardRefundId: row.id,
			paymentId,
			paymentIntent,
			amountMinor: row.amountMinor,
		});
	} catch (error) {
		const failure = classifyStripeError(error);
		console.error("[card-refund:stripe]", failure.kind, failure.code, failure.message);
		if (failure.kind === "refused") {
			const closed = await db.rpc("record_card_refund_attempt", {
				p_card_refund_id: row.id,
				p_provider_ref: null,
				p_failure: failure.code ?? "refused by the processor",
			});
			if (closed.error) return refusalOf(closed.error);
			return fail(422, {
				message: "Stripe refused this refund, so nothing was refunded. It's recorded as failed.",
				details: { code: failure.code },
			});
		}
		if (failure.kind === "misconfigured") {
			return fail(503, { message: "Card refunds aren't available on this server." });
		}
		return fail(502, {
			message:
				"The refund is recorded but Stripe didn't answer. Try again: it won't be asked twice.",
		});
	}

	const bound = await db.rpc("record_card_refund_attempt", {
		p_card_refund_id: row.id,
		p_provider_ref: created.id,
		p_failure: null,
	});
	if (bound.error) return refusalOf(bound.error);
	return ok(toCardRefundView(bound.data as Row), {
		status: 201,
		message: "Refund asked for. The wallet changes when Stripe confirms it.",
	});
}
// #endregion

/** The operator card refund surface: the quote, the unledgered list and the refund itself. */
export const CardRefundService = { quote, unledgered, refund };
