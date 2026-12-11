import type {
	CheckoutSettlement,
	FxRateTable,
	MoneyAggregate,
	MoneyOrigin,
	MoneyView,
} from "@projective/types/finance";
import {
	convertMinorUnits,
	currencyExponent,
	DEFAULT_LOCALE,
	DISPLAY_CURRENCIES,
	formatMoney,
	observedBefore,
	pairObservation,
	PLATFORM_BASE_CURRENCY,
	resolveRate,
} from "@projective/types/finance";
import { toSupportedLocale } from "@projective/types/org";
import { FxService } from "./FxService.ts";

/**
 * commerce-money — the one money projector every basket, checkout, order and wallet figure goes
 * through.
 *
 * A basket line is stored in the currency its listing was priced in; a buyer reads it in their own.
 * That conversion is a READ-TIME projection (Decision #69), and this module is the only place the
 * read paths perform it. It resolves the rate table ONCE per read and converts every figure against
 * that one table synchronously, so a checkout that prices forty lines cannot quote two of them at two
 * different rates — the failure a buyer has no way to detect.
 *
 * Three kinds of figure, deliberately told apart:
 *
 * - A **price** was SET in some currency. Converted into the display currency, it carries its
 *   origin, the exact multiplier applied, and when that rate was observed, by whom and whether it is
 *   stale (FA C6; Decision #337, ruling M5 (f)), so the surface can disclose all of them.
 * - A **derived** figure — a line total, a subtotal, a fee — is computed FROM already-converted
 *   minors and is therefore already in the display currency. It carries no origin: an origin is a
 *   property of a price, not of a sum of several. Summing converted minors (rather than converting a
 *   sum) is also what keeps `Σ lineTotal === subtotal − creatorDiscounts` exact to the minor unit.
 * - An **aggregate** sums money HELD in any currencies — a balance, a month's spend, a window's
 *   totals (FA C13). Each currency is summed exactly where it is held and converted once, and the
 *   result says what it is: an estimate when anything was converted, the oldest rate it used, whether
 *   any was stale, and which currencies no rate could convert. Those are never added and never
 *   silently dropped.
 *
 * **An unresolvable pair is never guessed.** If a stored currency cannot be converted into the
 * requested display currency the projector says so (`canConvert`), and the basket read picks a
 * currency every line CAN be shown in instead — a total that silently added dollars to pounds would
 * be a wrong number, which is worse than a number in the "wrong" currency.
 *
 * Every string is written in the viewer's locale (FA C12), resolved once per read.
 */

// #region Projector
/** A stored amount and the currency it is held in. */
export interface HeldAmount {
	minor: number;
	currency: string;
}

/** A money projector bound to one display currency, one locale and one rate table. */
export interface MoneyProjector {
	/** The currency every figure this projector returns is expressed in. */
	display: string;
	/** The locale every string this projector writes is formatted in. */
	locale: string;
	/** Whether a stored currency can be expressed in {@link display} at all. */
	canConvert(currency: string): boolean;
	/** A stored minor-unit amount, converted into {@link display} (rounded once, exponent-aware). */
	convertMinor(minor: number, currency: string): number;
	/** A stored PRICE as a {@link MoneyView}, carrying its origin when a conversion happened. */
	price(minor: number, currency: string): MoneyView;
	/** A DERIVED figure already in {@link display}. */
	derived(minor: number): MoneyView;
	/**
	 * Amounts held in any currencies as ONE {@link MoneyAggregate}: summed per currency, each sum
	 * converted once; a currency with no rate is left out and named in `excluded`.
	 */
	aggregate(amounts: readonly HeldAmount[]): MoneyAggregate;
	/**
	 * Aggregates already in {@link display} added up (or `minor`, when the caller nets them, e.g.
	 * `in − out`), carrying every part's marks. A part in another currency is never added: its currency
	 * joins `excluded`.
	 */
	combine(parts: readonly MoneyAggregate[], minor?: number): MoneyAggregate;
	/** What a checkout settles in and the observation behind its rates (see {@link settlementFor}). */
	settlementFor(prices: readonly MoneyView[]): CheckoutSettlement;
}

/** Normalise a currency code; `""` stays `""` so a caller can tell "absent" apart. */
function code(value: string | null | undefined): string {
	return (value ?? "").trim().toUpperCase();
}

/** The locale a read formats in: the viewer's offered locale, else {@link DEFAULT_LOCALE}. */
export function viewerLocale(raw: string | null | undefined): string {
	return toSupportedLocale(raw) ?? DEFAULT_LOCALE;
}

/**
 * Build a projector for `display`, writing in `locale` (the request's resolved locale).
 *
 * Async only because the rate table is: once it is in hand every conversion is synchronous, so a
 * read resolves it once at the top and hands the projector down.
 */
export async function moneyProjector(
	display: string,
	locale?: string | null,
): Promise<MoneyProjector> {
	const table = await FxService.rates(PLATFORM_BASE_CURRENCY);
	return projectorFor(code(display) || PLATFORM_BASE_CURRENCY, table, locale);
}

/**
 * The synchronous projector over an already-resolved table: what a read that holds the table builds
 * each of its projectors with (a wallet resolution's views, `wallet-scope.ts`), and what tests use.
 */
export function projectorFor(
	display: string,
	table: FxRateTable,
	locale?: string | null,
): MoneyProjector {
	const target = code(display);
	const lang = viewerLocale(locale);

	const rateFor = (currency: string): number | null => {
		const from = code(currency);
		if (!from) return null;
		if (from === target) return 1;
		return resolveRate(table, from, target);
	};

	const convertMinor = (minor: number, currency: string): number => {
		const from = code(currency);
		const rate = rateFor(from);
		if (rate === null || from === target) return Math.trunc(minor);
		return convertMinorUnits(
			Math.trunc(minor),
			rate,
			currencyExponent(from),
			currencyExponent(target),
		);
	};

	const derived = (minor: number): MoneyView => ({
		minor,
		currency: target,
		display: formatMoney(minor, target, lang),
		origin: null,
	});

	/** The origin of a figure converted from `from` at `rate`, with that rate's observation. */
	const originOf = (minor: number, from: string, rate: number): MoneyOrigin => {
		const seen = pairObservation(table, from, target);
		return {
			minor,
			currency: from,
			display: formatMoney(minor, from, lang),
			fxRate: rate,
			asOf: seen?.asOf ?? table.asOf,
			stale: seen?.stale ?? table.stale,
			provider: seen?.provider ?? table.provider,
		};
	};

	const aggregate = (amounts: readonly HeldAmount[]): MoneyAggregate => {
		const held = new Map<string, number>();
		for (const amount of amounts) {
			const from = code(amount.currency) || target;
			held.set(from, (held.get(from) ?? 0) + Math.trunc(amount.minor));
		}
		let minor = 0;
		let exact = false;
		let asOf: string | null = null;
		let stale = false;
		const excluded: string[] = [];
		const converted: MoneyOrigin[] = [];
		for (const [from, sum] of held) {
			// A currency holding nothing adds nothing and hides nothing, so it is neither converted nor
			// excluded.
			if (sum === 0) continue;
			if (from === target) {
				minor += sum;
				exact = true;
				continue;
			}
			const rate = rateFor(from);
			if (rate === null) {
				excluded.push(from);
				continue;
			}
			minor += convertMinorUnits(sum, rate, currencyExponent(from), currencyExponent(target));
			const origin = originOf(sum, from, rate);
			converted.push(origin);
			stale ||= origin.stale;
			if (asOf === null || observedBefore(origin.asOf, asOf)) asOf = origin.asOf;
		}
		return {
			...derived(minor),
			// One converted currency and nothing else is a price in that currency: it keeps its origin, so
			// the surface can state what is actually held.
			origin: converted.length === 1 && !exact ? converted[0] : null,
			estimated: converted.length > 0,
			asOf,
			stale,
			excluded: excluded.sort(),
		};
	};

	const combine = (parts: readonly MoneyAggregate[], minor?: number): MoneyAggregate => {
		const excluded = new Set<string>();
		let sum = 0;
		let estimated = false;
		let stale = false;
		let asOf: string | null = null;
		for (const part of parts) {
			if (code(part.currency) !== target) {
				excluded.add(code(part.currency));
				continue;
			}
			sum += part.minor;
			estimated ||= part.estimated;
			stale ||= part.stale;
			for (const c of part.excluded) excluded.add(c);
			if (part.asOf !== null && (asOf === null || observedBefore(part.asOf, asOf))) {
				asOf = part.asOf;
			}
		}
		return {
			...derived(Math.trunc(minor ?? sum)),
			estimated,
			asOf,
			stale,
			excluded: [...excluded].sort(),
		};
	};

	return {
		display: target,
		locale: lang,
		canConvert: (currency) => rateFor(currency) !== null,
		convertMinor,
		derived,
		aggregate,
		combine,
		price(minor, currency) {
			const from = code(currency) || target;
			if (from === target) return derived(Math.trunc(minor));
			const rate = rateFor(from);
			// Unreachable when the caller checked `canConvert` first; kept honest regardless — an
			// unconvertible price is shown in its OWN currency, never relabelled.
			if (rate === null) {
				return {
					minor: Math.trunc(minor),
					currency: from,
					display: formatMoney(Math.trunc(minor), from, lang),
					origin: null,
				};
			}
			const converted = convertMinor(minor, from);
			return {
				minor: converted,
				currency: target,
				display: formatMoney(converted, target, lang),
				origin: originOf(Math.trunc(minor), from, rate),
			};
		},
		settlementFor: (prices) => settlementOf(prices, target, table, lang),
	};
}
// #endregion

// #region Settlement
/** `13 Aug 2026 23:38 UTC` — the FX observation instant, stated in UTC so it is unambiguous. */
export function utcStamp(isoInstant: string, locale: string = DEFAULT_LOCALE): string {
	const ms = Date.parse(isoInstant);
	if (!Number.isFinite(ms)) return isoInstant.slice(0, 80);
	return `${
		new Intl.DateTimeFormat(viewerLocale(locale), {
			day: "numeric",
			month: "short",
			year: "numeric",
			hour: "2-digit",
			minute: "2-digit",
			hour12: false,
			timeZone: "UTC",
		}).format(new Date(ms)).replace(",", "")
	} UTC`.slice(0, 80);
}

/**
 * A rate as a person reads it: four significant figures in the viewer's locale (FA C9), so NGN → GBP
 * at 0.00050505… reads `0.0005051`, not the `0.0005` four decimal places made of it, 1% off.
 */
export function formatRate(rate: number, locale: string = DEFAULT_LOCALE): string {
	return new Intl.NumberFormat(viewerLocale(locale), { maximumSignificantDigits: 4 }).format(rate);
}

/** `1 NGN = 0.0005051 GBP`. */
export function rateLabel(
	from: string,
	rate: number,
	to: string,
	locale: string = DEFAULT_LOCALE,
): string {
	return `1 ${code(from)} = ${formatRate(rate, locale)} ${code(to)}`.slice(0, 80);
}

/**
 * What a checkout settles in, and the FX observations behind it.
 *
 * **The rates are READ OFF the prices that were actually converted, never resolved again** — reprinting
 * the multiplier a price carries is the only way the rate the buyer is shown and the figure they are
 * charged cannot disagree. Every origin currency gets its own rate (`rates`, FA C9); the observation
 * stated is the OLDEST of them, stale when any is. `rateLabel` and `originCurrency` name the first
 * converted origin, for a surface that shows one. Every FX field is `null` (and `rates` empty) when
 * nothing was converted: on a same-currency checkout there is no rate to quote, and printing one would
 * assert a conversion that never happened.
 */
function settlementOf(
	prices: readonly MoneyView[],
	display: string,
	table: FxRateTable,
	locale: string,
): CheckoutSettlement {
	const symbol = DISPLAY_CURRENCIES.find((entry) => entry.code === display)?.symbol ?? display;
	const base: CheckoutSettlement = {
		currency: display,
		symbol,
		label: symbol === display ? display : `${display} (${symbol})`,
		fxRate: null,
		fxBase: null,
		fxAsOf: null,
		rateLabel: null,
		asOfLabel: null,
		originCurrency: null,
		rates: [],
		stale: false,
		provider: null,
	};

	const origins = new Map<string, MoneyOrigin>();
	for (const price of prices) {
		const origin = price.origin;
		if (!origin) continue;
		const from = code(origin.currency);
		if (from && from !== display && !origins.has(from)) origins.set(from, origin);
	}
	const [first] = origins.values();
	if (!first) return base;

	const rates = [...origins].slice(0, 12).map(([from, origin]) => ({
		currency: from,
		rate: origin.fxRate,
		label: rateLabel(from, origin.fxRate, display, locale),
	}));
	let oldest = first;
	for (const origin of origins.values()) {
		if (observedBefore(origin.asOf, oldest.asOf)) oldest = origin;
	}
	return {
		...base,
		fxRate: first.fxRate,
		fxBase: table.base,
		fxAsOf: oldest.asOf,
		rateLabel: rates[0].label,
		asOfLabel: utcStamp(oldest.asOf, locale),
		originCurrency: code(first.currency),
		rates,
		stale: [...origins.values()].some((origin) => origin.stale),
		provider: oldest.provider,
	};
}
// #endregion
