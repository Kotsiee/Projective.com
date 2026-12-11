import {
	type CheckoutFxQuote,
	DEFAULT_LOCALE,
	formatMoney,
	FX_CHECKOUT_OVERRIDE_HEADER,
	type FxConversionQuote,
	FxConversionQuoteSchema,
	type FxQuotePurpose,
	type MoneyView,
} from "@projective/types/finance";
import { getUserClient } from "../../core/supabase.ts";
import type { ReadActor } from "../read-actor.ts";
import { utcStamp } from "./commerce-money.ts";

/**
 * fx-quotes — the service half of paying in one's own currency (Decision #435): pricing a conversion
 * for a read through `finance.preview_fx_conversion`, which writes nothing, and locking a quote for a
 * person's commit through `finance.quote_fx_conversion` (or reusing one still comfortably inside its
 * window), at the figure they confirmed (Decision #730: no GET locks a quote). Both doors price through
 * one `finance.fn_price_fx_conversion`, so a preview and the lock that follows it cannot drift. Every
 * call runs as the caller, so RLS (`fn_owner_visible`) decides which quotes are theirs; the database
 * prices and refuses, this module only maps its answers.
 */

// #region Shapes
/** What a quote is for: the account that pays, and the purchase it prices. */
export interface QuoteRequest {
	ownerType: string;
	ownerId: string;
	/** The currency the account pays in. */
	fromCurrency: string;
	/** The currency the order, stage, ticket or round is priced in. */
	toCurrency: string;
	/** Exactly what the conversion must deliver, in {@link toCurrency}'s minor units. */
	toMinor: number;
	purpose: FxQuotePurpose;
	refTable: "baskets" | "project_stages" | "tickets" | "revisions";
	refId: string;
}

/**
 * A quote's figures: a locked `finance.fx_quotes` row, or a preview's (`id` and `createdAt` `null`),
 * which no row backs until the person's commit locks it.
 */
export type PricedQuote = Omit<FxConversionQuote, "id" | "createdAt"> & {
	id: string | null;
	createdAt: string | null;
};

/** A charge in one currency's minor units. */
export interface ChargeFigure {
	minor: number;
	currency: string;
}

/**
 * A locked quote (`paid`: a card payment has already paid on it), or why it was not locked: `changed`
 * names the charge the quote costs now when that is not the figure the person confirmed (PC409
 * `price_changed`), else `reason` says why paying in the account's own currency is not possible now —
 * `null` when it is simply not offered (switched off, or the door is not deployed), which is not news
 * to a buyer.
 */
export type QuoteLock =
	| { ok: true; quote: FxConversionQuote; paid: boolean }
	| { ok: false; reason: string | null; changed?: ChargeFigure };

/** A conversion priced for a read, or why it is not offered (as {@link QuoteLock}'s refusal). */
export type QuotePreview =
	| { ok: true; quote: PricedQuote }
	| { ok: false; reason: string | null };
// #endregion

// #region Refusals
const FX_STALE =
	"Today's exchange rate isn't in yet. You can pay in the listing's currency, or try again later.";
const FX_NOT_SETTLED =
	"Projective can't convert between these two currencies yet. You can pay in the listing's currency.";
const FX_NOT_YOURS = "You can't pay in your own currency for this account.";

/** The buyer-facing sentence for a refusal of `finance.quote_fx_conversion`; `null` when it is not offered. */
function refusalOf(error: { code?: string; message?: string }): string | null {
	const message = error.message ?? "";
	if (error.code === "PX503" && message.startsWith("fx_rate_stale")) return FX_STALE;
	if (error.code === "PX422") return FX_NOT_SETTLED;
	if (error.code === "42501" || error.code === "PK403") return FX_NOT_YOURS;
	return null;
}
// #endregion

// #region Reads
/** A `finance.fx_quotes` row, or a preview of one (no id yet), as the SSOT's fields. */
function fieldsOf(row: Record<string, unknown>): Record<string, unknown> {
	return {
		id: row.id ?? null,
		ownerType: row.owner_type,
		ownerId: row.owner_id,
		purpose: row.purpose,
		refTable: row.ref_table ?? null,
		refId: row.ref_id ?? null,
		fromCurrency: String(row.from_currency).trim(),
		toCurrency: String(row.to_currency).trim(),
		toMinor: Number(row.to_minor),
		principalMinor: Number(row.principal_minor),
		spreadBp: Number(row.spread_bp),
		spreadMinor: Number(row.spread_minor),
		fromMinor: Number(row.from_minor),
		fromRate: Number(row.from_rate),
		toRate: Number(row.to_rate),
		midRate: Number(row.mid_rate),
		rateAsOf: row.rate_as_of,
		rateProvider: row.rate_provider,
		createdBy: row.created_by,
		createdAt: row.created_at ?? null,
		expiresAt: row.expires_at,
		consumedAt: row.consumed_at ?? null,
	};
}

/** Map a `finance.fx_quotes` row (snake_case, as PostgREST returns it) onto the SSOT shape. */
export function quoteOf(row: Record<string, unknown>): FxConversionQuote {
	return FxConversionQuoteSchema.parse(fieldsOf(row));
}

const PricedQuoteSchema = FxConversionQuoteSchema.extend({
	id: FxConversionQuoteSchema.shape.id.nullable(),
	createdAt: FxConversionQuoteSchema.shape.createdAt.nullable(),
});

/** Map `finance.preview_fx_conversion`'s answer (a row with no id) onto {@link PricedQuote}. */
export function pricedOf(row: Record<string, unknown>): PricedQuote {
	return PricedQuoteSchema.parse(fieldsOf(row));
}

/** The card payment statuses whose money has arrived. */
const PAID_STATUSES = ["succeeded", "settled_unapplied"];

/** Errors that mean the FX tables or their link are not deployed here, which is not news. */
const NOT_DEPLOYED = ["42P01", "PGRST200", "PGRST205"];

// #endregion

// #region Locking
/** A quote is reused only while it has this long left, so a buyer reading it has time to pay on it. */
const REUSE_MARGIN_MS = 5 * 60 * 1000;

/** How {@link lockQuote} and {@link previewQuote} may answer. */
export interface LockOptions {
	/**
	 * The paying wallet's Available in the request's `fromCurrency`. A quote a card payment has already
	 * paid on is offered again only while this still covers it; without it, never.
	 */
	availableMinor?: number;
	/** `false` never reuses an unused quote: each card payment is bound to its own (`escrow_lock`). */
	reuse?: boolean;
	/**
	 * The charge the person confirmed, in `fromCurrency`'s minor units (a lock only). A quote at another
	 * figure is refused with the figure it costs now (`changed`), and none is written (PC409
	 * `price_changed`), so the dialog restates it for a second press.
	 */
	expectedFromMinor?: number;
	/**
	 * The card payment's attempt key (a lock only): a quote already bound to the payment that key began
	 * is that attempt's quote again, so a retried press replays its payment instead of being refused as
	 * a different request.
	 */
	attemptKey?: string;
	nowMs?: number;
}

/** The PostgREST headers that carry a development FX override to `finance.fn_dev_fx_checkout`, or none. */
export function fxCheckoutHeaders(actor: ReadActor): Record<string, string> {
	return actor.fxCheckoutOverride
		? { [FX_CHECKOUT_OVERRIDE_HEADER]: actor.fxCheckoutOverride }
		: {};
}

type FinanceDb = ReturnType<ReturnType<typeof getUserClient>["schema"]>;

/** The door's arguments for `request`, currencies upper-cased. */
function doorArgs(request: QuoteRequest): Record<string, unknown> {
	return {
		p_owner_type: request.ownerType,
		p_owner_id: request.ownerId,
		p_from_currency: request.fromCurrency.toUpperCase(),
		p_to_currency: request.toCurrency.toUpperCase(),
		p_to_minor: request.toMinor,
		p_purpose: request.purpose,
		p_ref_table: request.refTable,
		p_ref_id: request.refId,
	};
}

/** Log a door's refusal unless it is one a buyer is simply told about, and word it. */
function refused(
	scope: string,
	error: { code?: string; message?: string },
): { ok: false; reason: string | null } {
	const known = ["PX503", "PX500", "PX422", "42501", "PK403", "PGRST202"].includes(
		error.code ?? "",
	);
	if (!known) console.error(`[fx-quotes:${scope}]`, error.code, error.message);
	return { ok: false, reason: refusalOf(error) };
}

/**
 * A quote this request already holds, read only: the account's unused quote for exactly this request
 * that a card payment has already paid on, whatever its window, while the paying wallet still holds that
 * money (`availableMinor`); else, unless `reuse` is `false`, the caller's newest unused one while it has
 * {@link REUSE_MARGIN_MS} left. `null` when there is none.
 */
async function heldFor(
	db: FinanceDb,
	actor: ReadActor,
	request: QuoteRequest,
	options: LockOptions,
): Promise<{ quote: FxConversionQuote; paid: boolean } | null> {
	const from = request.fromCurrency.toUpperCase();
	const to = request.toCurrency.toUpperCase();
	const nowMs = options.nowMs ?? Date.now();
	if (options.availableMinor !== undefined) {
		const paid = await db.from("fx_quotes").select("*, inbound_payments!inner(status)")
			.eq("owner_type", request.ownerType).eq("owner_id", request.ownerId)
			.eq("purpose", request.purpose).eq("ref_table", request.refTable).eq("ref_id", request.refId)
			.eq("from_currency", from).eq("to_currency", to).eq("to_minor", request.toMinor)
			.is("consumed_at", null).in("inbound_payments.status", PAID_STATUSES)
			.order("created_at", { ascending: false }).limit(1).maybeSingle();
		if (paid.error && !NOT_DEPLOYED.includes(paid.error.code ?? "")) {
			console.error("[fx-quotes:paid]", paid.error.message);
		}
		const quote = paid.data ? quoteOf(paid.data as Record<string, unknown>) : null;
		if (quote && quote.fromMinor <= options.availableMinor) return { quote, paid: true };
	}
	if (options.reuse !== false) {
		const reuse = await db.from("fx_quotes").select("*")
			.eq("owner_type", request.ownerType).eq("owner_id", request.ownerId)
			.eq("purpose", request.purpose).eq("ref_table", request.refTable).eq("ref_id", request.refId)
			.eq("from_currency", from).eq("to_currency", to).eq("to_minor", request.toMinor)
			.eq("created_by", actor.userId).is("consumed_at", null)
			.gt("expires_at", new Date(nowMs + REUSE_MARGIN_MS).toISOString())
			.order("created_at", { ascending: false }).limit(1).maybeSingle();
		if (reuse.error && !NOT_DEPLOYED.includes(reuse.error.code ?? "")) {
			console.error("[fx-quotes:reuse]", reuse.error.message);
		}
		if (reuse.data) return { quote: quoteOf(reuse.data as Record<string, unknown>), paid: false };
	}
	return null;
}

/** The quote a card payment begun under `attemptKey` is bound to, or `null`. */
async function boundTo(
	db: FinanceDb,
	request: QuoteRequest,
	attemptKey: string,
): Promise<FxConversionQuote | null> {
	const bound = await db.from("fx_quotes").select("*, inbound_payments!inner(idempotency_key)")
		.eq("owner_type", request.ownerType).eq("owner_id", request.ownerId)
		.eq("purpose", request.purpose).eq("ref_table", request.refTable).eq("ref_id", request.refId)
		.eq("inbound_payments.idempotency_key", attemptKey).limit(1).maybeSingle();
	if (bound.error && !NOT_DEPLOYED.includes(bound.error.code ?? "")) {
		console.error("[fx-quotes:bound]", bound.error.message);
	}
	return bound.data ? quoteOf(bound.data as Record<string, unknown>) : null;
}

/** The new charge a PC409 `price_changed` from the lock names (its DETAIL), or `null`. */
function changedOf(
	error: { code?: string; message?: string; details?: string | null },
	fallbackCurrency: string,
): ChargeFigure | null {
	if (error.code !== "PC409" || !(error.message ?? "").startsWith("price_changed")) return null;
	let detail: { amount_minor?: unknown; currency?: unknown } = {};
	try {
		detail = JSON.parse(error.details ?? "{}");
	} catch {
		detail = {};
	}
	const minor = Number(detail.amount_minor);
	if (!Number.isInteger(minor) || minor <= 0) return null;
	return {
		minor,
		currency: typeof detail.currency === "string" ? detail.currency.trim() : fallbackCurrency,
	};
}

/**
 * What this purchase costs in the account's own currency, for a read (Decision #730): the quote it
 * already holds ({@link heldFor}), else `finance.preview_fx_conversion`'s figure, which writes nothing.
 * Its figure is the one {@link lockQuote} locks at the commit while the rate stands, since both price
 * through `finance.fn_price_fx_conversion`. Never throws: a door that refuses, or is not deployed,
 * answers `{ ok: false, reason }`. A development `off` override (Decision #436) answers that at once.
 */
export async function previewQuote(
	actor: ReadActor,
	request: QuoteRequest,
	options: Pick<LockOptions, "availableMinor" | "reuse" | "nowMs"> = {},
): Promise<QuotePreview> {
	if (!actor.accessToken || !actor.userId || actor.fxCheckoutOverride === "off") {
		return { ok: false, reason: null };
	}
	const db = getUserClient(actor.accessToken, fxCheckoutHeaders(actor)).schema("finance");
	const held = await heldFor(db, actor, request, options);
	if (held) return { ok: true, quote: held.quote };
	const { data, error } = await db.rpc("preview_fx_conversion", doorArgs(request));
	if (error) return refused("preview", error);
	return { ok: true, quote: pricedOf(data as Record<string, unknown>) };
}

/**
 * Lock a quote for this purchase, from a person's commit (Decision #730). With `attemptKey`, the quote
 * the card payment begun under it is bound to. Else the quote it already holds ({@link heldFor}): one a
 * card payment has already paid on, whatever its window, while the paying wallet still holds that money
 * (it arrived at that rate, so a retry of a purchase whose order or lock failed pays the figure that was
 * charged), or the caller's newest unused one while it has {@link REUSE_MARGIN_MS} left. Else a new one
 * from `finance.quote_fx_conversion`. With `expectedFromMinor`, a quote at another figure is refused
 * `changed` with the figure it costs now, and the database writes no new one (PC409 `price_changed`).
 * Never throws: a door that refuses, or is not deployed, answers `{ ok: false, reason }`. A development
 * `off` override (Decision #436) answers that at once, so a quote locked before the switch moved is not
 * reused.
 */
export async function lockQuote(
	actor: ReadActor,
	request: QuoteRequest,
	options: LockOptions = {},
): Promise<QuoteLock> {
	if (!actor.accessToken || !actor.userId || actor.fxCheckoutOverride === "off") {
		return { ok: false, reason: null };
	}
	const db = getUserClient(actor.accessToken, fxCheckoutHeaders(actor)).schema("finance");
	const expected = options.expectedFromMinor;
	const checked = (quote: FxConversionQuote, paid: boolean): QuoteLock =>
		expected === undefined || quote.fromMinor === expected ? { ok: true, quote, paid } : {
			ok: false,
			reason: null,
			changed: { minor: quote.fromMinor, currency: quote.fromCurrency },
		};

	if (options.attemptKey) {
		const bound = await boundTo(db, request, options.attemptKey);
		if (bound) return checked(bound, false);
	}
	const held = await heldFor(db, actor, request, options);
	if (held) return checked(held.quote, held.paid);

	const { data, error } = await db.rpc("quote_fx_conversion", {
		...doorArgs(request),
		...(expected !== undefined ? { p_expected_from_minor: expected } : {}),
	});
	if (error) {
		const changed = changedOf(error, request.fromCurrency.toUpperCase());
		if (changed) return { ok: false, reason: null, changed };
		return refused("lock", error);
	}
	return { ok: true, quote: quoteOf(data as Record<string, unknown>), paid: false };
}
// #endregion

// #region Presentation
/** A figure stated in its own currency, never converted. */
function exact(minor: number, currency: string): MoneyView {
	return { minor, currency, display: formatMoney(minor, currency, DEFAULT_LOCALE), origin: null };
}

/** `1 GBP = 1.17 EUR` — the mid-market rate to four places, the platform's one rate grammar. */
export function rateLabelOf(
	quote: Pick<PricedQuote, "fromCurrency" | "toCurrency" | "midRate">,
): string {
	const rate = Math.round(quote.midRate * 10_000) / 10_000;
	return `1 ${quote.fromCurrency} = ${rate} ${quote.toCurrency}`.slice(0, 80);
}

/** `1.5% conversion margin` — the disclosed margin, stated before the buyer confirms (ruling M5 (d)). */
export function marginLabelOf(spreadBp: number): string {
	return spreadBp > 0 ? `${spreadBp / 100}% conversion margin` : "No conversion margin";
}

/**
 * The quote as the checkout states it: exact figures in the buyer's currency and every label. A
 * preview's (no row yet) is `indicative`: its figure is locked only by the person's commit (#730).
 */
export function checkoutFxQuoteOf(quote: PricedQuote): CheckoutFxQuote {
	return {
		quoteId: quote.id,
		indicative: quote.id === null,
		fromCurrency: quote.fromCurrency,
		toCurrency: quote.toCurrency,
		principal: exact(quote.principalMinor, quote.fromCurrency),
		margin: exact(quote.spreadMinor, quote.fromCurrency),
		marginBp: quote.spreadBp,
		midRate: quote.midRate,
		rateLabel: rateLabelOf(quote),
		marginLabel: marginLabelOf(quote.spreadBp),
		asOf: quote.rateAsOf,
		asOfLabel: utcStamp(quote.rateAsOf),
		expiresAt: quote.expiresAt,
	};
}
// #endregion
