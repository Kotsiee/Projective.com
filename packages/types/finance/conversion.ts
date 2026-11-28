import { z } from "zod";
import {
	basisPoints,
	currency,
	minorUnitsNonNeg,
	minorUnitsPositive,
	timestamp,
	uuid,
} from "./common.ts";
import { parseFixedRate } from "./fx.ts";

/**
 * finance conversion — converting between one's own wallets at a disclosed margin (FBP DB18; Decision
 * #337 ruling M5 (c), (d); Decision #435 (C)). The account sends an amount of one currency and receives
 * the other at mid-market, less a margin it is shown before it commits. The database prices and moves
 * the money (`finance.preview_own_wallet_conversion`, `finance.convert_between_own_wallets`); this file
 * holds the shapes it answers with and the parity-pinned mirror of its arithmetic, so a figure shown and
 * the figure moved cannot drift apart. Off until counsel answers #435 (a): `fx_checkout_enabled`.
 */

// #region Arithmetic
/** What sending an amount buys, in each currency's minor units. */
export interface OwnConversionFigures {
	/** The disclosed margin, out of the amount sent, truncated (Decision #187). */
	spreadMinor: number;
	/** What is converted at mid-market: the amount sent less the margin. */
	principalMinor: number;
	/** What arrives: the principal at mid-market, floored in the target's minor units. */
	toMinor: number;
}

/**
 * What `fromMinor` buys of the other currency — the exact mirror of `finance.fn_fx_own_conversion_minor`.
 * The margin is `spreadBp` on the principal, so it is `fromMinor × bp ÷ (10000 + bp)`, truncated; the
 * principal converts at `toRate ÷ fromRate` (both platform-base rates, `amount_quote = amount_base ×
 * rate`) and is floored. Integer arithmetic throughout, pinned to `supabase/probes/wallet_conversion.sql`'s
 * vectors by `conversion.test.ts`.
 */
export function ownConversionMinor(input: {
	fromMinor: number;
	fromRate: string | number;
	toRate: string | number;
	fromExponent: number;
	toExponent: number;
	spreadBp: number;
}): OwnConversionFigures {
	const bp = BigInt(Math.max(Math.trunc(input.spreadBp), 0));
	const sent = BigInt(input.fromMinor);
	const spread = (sent * bp) / (10_000n + bp);
	const principal = sent - spread;
	const received = (principal * parseFixedRate(input.toRate) * 10n ** BigInt(input.toExponent)) /
		(parseFixedRate(input.fromRate) * 10n ** BigInt(input.fromExponent));
	return {
		spreadMinor: Number(spread),
		principalMinor: Number(principal),
		toMinor: Number(received),
	};
}
// #endregion

// #region Shapes
/**
 * What converting would give right now (`finance.preview_own_wallet_conversion`): the rate and its date,
 * the margin and the amount received, and what the source wallet has Available, so the dialog states the
 * margin before the commit.
 */
export const OwnConversionPreviewSchema = z.object({
	fromWalletId: uuid,
	fromCurrency: currency,
	toCurrency: currency,
	fromMinor: minorUnitsPositive,
	principalMinor: minorUnitsPositive,
	spreadBp: basisPoints,
	spreadMinor: minorUnitsNonNeg,
	toMinor: minorUnitsPositive,
	/** One {@link fromCurrency} buys `midRate` of {@link toCurrency} at mid-market, as stored (ten places). */
	midRate: z.string().max(32),
	/** When the older of the two rates was observed: the one the freshness rule judged. */
	rateAsOf: timestamp,
	rateProvider: z.string().max(120),
	availableMinor: minorUnitsNonNeg,
});
export type OwnConversionPreview = z.infer<typeof OwnConversionPreviewSchema>;

/** A finished conversion (`finance.convert_between_own_wallets`); `replayed` when the attempt key had run. */
export const OwnConversionResultSchema = z.object({
	conversionId: uuid,
	fromWalletId: uuid,
	toWalletId: uuid,
	fromCurrency: currency,
	toCurrency: currency,
	fromMinor: minorUnitsPositive,
	principalMinor: minorUnitsPositive,
	spreadBp: basisPoints,
	spreadMinor: minorUnitsNonNeg,
	toMinor: minorUnitsPositive,
	midRate: z.string().max(32),
	rateAsOf: timestamp,
	replayed: z.boolean(),
});
export type OwnConversionResult = z.infer<typeof OwnConversionResultSchema>;

/** The new figure a PC409 `rate_changed` refusal names, so the dialog re-shows it rather than guessing. */
export const RateChangedDetailSchema = z.object({
	toMinor: minorUnitsPositive,
	toCurrency: currency,
});
export type RateChangedDetail = z.infer<typeof RateChangedDetailSchema>;
// #endregion

// #region Mapping
/** A number column PostgREST returns as text or number, as a stored decimal string. */
function decimalText(value: unknown): string {
	return typeof value === "number" ? value.toFixed(10) : String(value ?? "");
}

/** Map `finance.preview_own_wallet_conversion`'s answer (snake_case jsonb) onto {@link OwnConversionPreview}. */
export function ownConversionPreviewOf(row: Record<string, unknown>): OwnConversionPreview {
	return OwnConversionPreviewSchema.parse({
		fromWalletId: row.from_wallet_id,
		fromCurrency: row.from_currency,
		toCurrency: row.to_currency,
		fromMinor: Number(row.from_minor),
		principalMinor: Number(row.principal_minor),
		spreadBp: Number(row.spread_bp),
		spreadMinor: Number(row.spread_minor),
		toMinor: Number(row.to_minor),
		midRate: decimalText(row.mid_rate),
		rateAsOf: String(row.rate_as_of ?? ""),
		rateProvider: String(row.rate_provider ?? ""),
		availableMinor: Number(row.available_minor),
	});
}

/** Map `finance.convert_between_own_wallets`'s answer onto {@link OwnConversionResult}. */
export function ownConversionResultOf(row: Record<string, unknown>): OwnConversionResult {
	return OwnConversionResultSchema.parse({
		conversionId: row.conversion_id,
		fromWalletId: row.from_wallet_id,
		toWalletId: row.to_wallet_id,
		fromCurrency: row.from_currency,
		toCurrency: row.to_currency,
		fromMinor: Number(row.from_minor),
		principalMinor: Number(row.principal_minor),
		spreadBp: Number(row.spread_bp),
		spreadMinor: Number(row.spread_minor),
		toMinor: Number(row.to_minor),
		midRate: decimalText(row.mid_rate),
		rateAsOf: String(row.rate_as_of ?? ""),
		replayed: row.replayed === true,
	});
}

/** The figure a `rate_changed` refusal's DETAIL names, or `null` when it names none. */
export function rateChangedDetailOf(details: string | null | undefined): RateChangedDetail | null {
	try {
		const raw = JSON.parse(details ?? "{}") as Record<string, unknown>;
		const parsed = RateChangedDetailSchema.safeParse({
			toMinor: Number(raw.to_minor),
			toCurrency: raw.to_currency,
		});
		return parsed.success ? parsed.data : null;
	} catch {
		return null;
	}
}
// #endregion
