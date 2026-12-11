import { computed, type ReadonlySignal, signal } from "@preact/signals";
import { currencyExponent, formatMoney } from "@projective/types/finance/format";
import { createContext } from "preact";
import { useContext } from "preact/hooks";

/**
 * currency-store — the portable, signal-first presentation layer for money.
 *
 * One global store holds the viewer's display currency, their locale, and the FX rate table; every
 * {@link MoneyView} on the page reads it, so flipping the currency re-renders every figure at once
 * with no page load and no per-component wiring. This is the same shape as `@projective/ui/system`'s
 * `dsConfig` (a package-owned global signal the app writes to), for the same reason: a preference
 * that affects every surface cannot be threaded through props.
 *
 * ## Portability (the `packages/ui` contract)
 *
 * This module imports `@preact/signals` and ONE dependency-free leaf,
 * `@projective/types/finance/format`: the minor-unit exponent and {@link formatMoney} have a single
 * home (Decision #338, ruling P5 (e)), and this store re-exports both, so a server-formatted figure
 * and its hydrated twin go through the same function. It deliberately does NOT import the
 * `@projective/types/finance` barrel, which would carry Zod and every finance schema into each page's
 * client bundle. The money shape here stays STRUCTURAL ({@link MoneyValue}), assignable from the Zod
 * `MoneyView` without an adapter, exactly as `PaymentCardData` is assignable from `SavedCard`
 * (Decision #68).
 *
 * ## What this does NOT do
 *
 * It never decides what anyone is charged. A conversion here is a **read-time projection over an
 * immutable origin**: the origin `(minor, currency)` travels with every figure and is what gets
 * rendered when no rate is available. Settlement uses the FX snapshot committed on the row, server-
 * side, and nothing in this file can influence it.
 */

// #region Shapes
/** The origin `(amount, currency)` a figure was actually priced in. */
export interface MoneyOriginValue {
	minor: number;
	currency: string;
	/** Server-formatted origin label ("€1,200.00"). */
	display: string;
	/** The rate applied to reach the display amount (`display = origin × fxRate`). */
	fxRate: number;
	/** When that rate was observed (ISO-8601), when the server says. */
	asOf?: string;
	/** Whether that rate is older than the freshness window (Decision #337, ruling M5 (f)). */
	stale?: boolean;
	/** Who published that rate; `seed` is reference data, not a live observation. */
	provider?: string;
}

/**
 * A money figure as the server resolved it. Structurally identical to the Zod
 * `@projective/types/finance` `MoneyView`, so a caller passes one straight in, and to its
 * `MoneyAggregate` (a total over several currencies), whose four marks are the optional fields.
 */
export interface MoneyValue {
	minor: number;
	currency: string;
	display: string;
	origin: MoneyOriginValue | null;
	/** An aggregate: whether any part was converted, so the figure is an estimate. */
	estimated?: boolean;
	/** An aggregate: the OLDEST rate the conversion used; `null` when nothing was converted. */
	asOf?: string | null;
	/** An aggregate: whether any rate it used is stale. */
	stale?: boolean;
	/** An aggregate: the currencies held but left out because no rate converts them. */
	excluded?: readonly string[];
}

/** `quote code → multiplier from base`. */
export interface CurrencyRateTable {
	base: string;
	rates: Record<string, number>;
	/** The newest observation instant in this table (ISO-8601). */
	asOf: string;
	/** Rate source — `seed` marks reference data rather than a live observation. */
	provider: string;
	/** Whether the table is old enough that derived figures should be disclosed as approximate. */
	stale: boolean;
}

/** The SSR-resolved values the app hands the store on boot. */
export interface CurrencyBootstrap {
	displayCurrency: string;
	locale: string;
	table: CurrencyRateTable | null;
}

/** A figure resolved for the current viewer — what {@link MoneyView} actually paints. */
export interface ProjectedMoney {
	/** The primary text: the amount in the viewer's display currency. */
	display: string;
	/** The currency {@link display} is expressed in. */
	currency: string;
	/** Integer minor units behind {@link display}. */
	minor: number;
	/** The origin label + code, when the figure was priced in another currency; else `null`. */
	origin: { display: string; currency: string; minor: number } | null;
	/** Whether a currency conversion was applied to reach {@link display}. */
	converted: boolean;
	/** The rate applied (`1` when not converted). */
	rate: number;
	/** The observation instant the rate came from, when known. */
	asOf: string | null;
	/** Whether that rate is older than the freshness window. */
	stale: boolean;
}
// #endregion

// #region Exponents + formatting
/**
 * The minor-unit exponent for a currency (default 2) and the one minor-units → text formatter, from
 * their home in `@projective/types/finance/format`. `formatMoney` is deterministic given
 * `(minor, currency, locale)`, which is what lets SSR and a hydrated island paint the same bytes.
 */
export { currencyExponent, formatMoney };

/** The parts of a formatted amount, so minor units can be de-emphasised without re-composing it. */
export interface MoneyParts {
	/** Everything before the first digit — `"£"`, `"US$"`, or `""` in a suffix-currency locale. */
	symbol: string;
	/** The major units WITH their group separators, e.g. `"1,246"`. */
	major: string;
	/** The minor units and their separator, e.g. `".29"`. `null` for a zero-decimal currency. */
	minor: string | null;
	/** Anything trailing the numeric run — a suffixed code or symbol, e.g. `" kr"`. */
	suffix: string;
}

/**
 * Split a formatted currency string into symbol / major / minor / suffix.
 *
 * **A string SPLIT, never a re-format.** `Intl` has already applied the locale's grouping, symbol
 * position and decimal separator; re-deriving any of that on the client is how a server-rendered
 * figure and its hydrated twin come to disagree. The minor run is recognised as the last separator
 * followed by exactly `currencyExponent(code)` digits at the END of the numeric run, so a
 * zero-decimal currency (JPY, KRW) correctly yields `minor: null` and a thousands separator is never
 * mistaken for a decimal one.
 *
 * Total: an unparseable string returns itself as `major`, which renders identically to not splitting
 * at all.
 */
export function splitMoney(display: string, code: string): MoneyParts {
	const exp = currencyExponent(code);
	// The numeric run: digits plus the separators a locale may place inside a number (including the
	// narrow no-break space several locales group with).
	const match = /[\d][\d\s.,  ']*[\d]|\d/.exec(display);
	if (!match) return { symbol: "", major: display, minor: null, suffix: "" };

	const start = match.index;
	const end = start + match[0].length;
	const symbol = display.slice(0, start);
	const suffix = display.slice(end);
	let major = match[0];
	let minor: string | null = null;

	if (exp > 0) {
		const tail = new RegExp(`[.,]\\d{${exp}}$`).exec(major);
		if (tail) {
			minor = tail[0];
			major = major.slice(0, tail.index);
		}
	}
	return { symbol, major, minor, suffix };
}

/**
 * A converted figure's origin as its estimate note names it: the formatted amount and its ISO code,
 * so a bare symbol is never ambiguous (`$90.00 USD`). Where the locale already writes the code
 * (`54 000,00 USD` in `fr-FR`), the code is not repeated.
 */
export function originText(origin: { display: string; currency: string }): string {
	const code = origin.currency.toUpperCase();
	return origin.display.includes(code) ? origin.display : `${origin.display} ${code}`;
}

/**
 * An FX rate as a figure's estimate names it: up to six decimals, trailing zeros dropped, `en-GB`
 * grouping (`1.17`, `0.853412`, `182.4`). The one rate label (Decision #338, ruling P5 (e)), so a
 * re-rendered `MoneyView` and a figure the DOM sweep rewrote read the same rate.
 */
export function fxRateLabel(rate: number): string {
	return rate.toLocaleString("en-GB", { maximumFractionDigits: 6 });
}

/**
 * The spoken form of a figure. Names which figure is the estimate and which is exact, in that order,
 * because the compact visual cannot: a screen-reader user hears "approximately £78.50, converted from
 * €90.00 EUR at a rate of 0.872222" and knows the euro amount is the agreed one. With no origin it is
 * the display text alone. `MoneyView` and the app's DOM sweep both speak through it.
 *
 * Given the figure's {@link MoneyEstimate}, it also says what the visible marks say: the rate's date,
 * whether that rate is stale, and the currencies a total leaves out ("approximately £1,234.56 at
 * rates from 1 Aug 2026, now stale; excludes JPY and KRW").
 *
 * Given the figure's `sign` (`MoneyView`'s presentational `+` / `−`), it says it as a word, because
 * the visible run is hidden from assistive tech and a debit must never be heard as a credit
 * ("approximately minus £2,047.25 at rates from 1 Aug 2026, now stale").
 */
export function spokenMoneyLabel(
	display: string,
	origin: { display: string; currency: string } | null,
	rate: number,
	estimate: MoneyEstimate | null = null,
	locale: string = BASE_LOCALE,
	sign: string | null = null,
): string {
	const approximate = origin !== null || (estimate?.estimated ?? false);
	const figure = signedSpoken(display, sign);
	let text = !approximate
		? figure
		: origin
		? `approximately ${figure}, converted from ${originText(origin)} at a rate of ${
			fxRateLabel(rate)
		}`
		: `approximately ${figure}`;
	if (estimate?.estimated && estimate.asOf) {
		text += `${origin ? "" : " at rates"} from ${rateDateLabel(estimate.asOf, locale)}`;
		if (estimate.stale) text += ", now stale";
	}
	if (estimate && estimate.excluded.length > 0) {
		text += `; excludes ${spokenList(estimate.excluded)}`;
	}
	return text;
}

/** The words a figure's sign is spoken as; any other mark is spoken as written. */
const SIGN_WORDS: Readonly<Record<string, string>> = { "+": "plus", "−": "minus", "-": "minus" };

/**
 * A figure's text with its sign said aloud ("minus £2,059.06"), or the text alone when it has none.
 * The one spoken sign, shared by `spokenMoneyLabel` and `MoneyView`'s exact label.
 */
export function signedSpoken(display: string, sign: string | null | undefined): string {
	if (!sign) return display;
	return `${SIGN_WORDS[sign] ?? sign} ${display}`;
}

/** "JPY", "JPY and KRW", "AED, JPY and KRW". */
function spokenList(codes: readonly string[]): string {
	if (codes.length < 2) return codes.join("");
	return `${codes.slice(0, -1).join(", ")} and ${codes[codes.length - 1]}`;
}
// #endregion

// #region Estimates
/**
 * What a figure is honest about (FA C6, C13; Decision #337, ruling M5 (f)): whether it is an estimate
 * reached through a conversion, the date of the OLDEST rate behind it, whether any of those rates is
 * stale, and the currencies a total leaves out because no rate converts them.
 */
export interface MoneyEstimate {
	estimated: boolean;
	asOf: string | null;
	stale: boolean;
	excluded: readonly string[];
}

/** A figure with nothing to disclose. */
export const EXACT_ESTIMATE: MoneyEstimate = Object.freeze({
	estimated: false,
	asOf: null,
	stale: false,
	excluded: Object.freeze([]) as readonly string[],
});

/** Whether ISO instant `a` was observed before `b`; an unparseable instant never wins. */
function observedEarlier(a: string, b: string): boolean {
	const ta = Date.parse(a);
	const tb = Date.parse(b);
	if (Number.isNaN(ta)) return false;
	return Number.isNaN(tb) || ta < tb;
}

/** The older of two observation instants, either of which may be unknown. */
function olderOf(a: string | null, b: string | null): string | null {
	if (a === null) return b;
	if (b === null) return a;
	return observedEarlier(b, a) ? b : a;
}

/**
 * The estimate behind one projected figure: the value's own marks (a `MoneyAggregate`'s), joined
 * with the conversion {@link projectMoney} applied to reach the viewer's currency.
 *
 * - A figure shown in the currency it was priced in is exact, whatever it was summed from.
 * - A figure the server converted states its origin's rate date and staleness.
 * - A figure converted here, from a newer table, is as old as the older of the value's marks and the
 *   table's, and stale when either is.
 *
 * `excluded` always survives: a currency a total left out is still left out in any currency.
 */
export function moneyEstimate(value: MoneyValue, projected: ProjectedMoney): MoneyEstimate {
	const excluded = value.excluded ?? [];
	const originCurrency = value.origin?.currency.toUpperCase() ?? null;
	const inOrigin = !projected.converted && originCurrency !== null &&
		projected.currency === originCurrency;
	const summed = !inOrigin && (value.estimated ?? false);
	const estimated = projected.converted || summed;
	if (!estimated) {
		return excluded.length > 0 ? { ...EXACT_ESTIMATE, excluded } : EXACT_ESTIMATE;
	}
	return {
		estimated: true,
		asOf: olderOf(summed ? value.asOf ?? null : null, projected.converted ? projected.asOf : null),
		stale: (summed && (value.stale ?? false)) || (projected.converted && projected.stale),
		excluded,
	};
}

/**
 * Several figures' estimates as one disclosure (a strip of totals noted once): an estimate if any
 * is, as old as the oldest, stale if any is, and every currency any of them leaves out, sorted.
 */
export function combineEstimates(list: readonly MoneyEstimate[]): MoneyEstimate {
	let estimated = false;
	let asOf: string | null = null;
	let stale = false;
	const excluded = new Set<string>();
	for (const item of list) {
		if (item.estimated) {
			estimated = true;
			asOf = olderOf(asOf, item.asOf);
			stale ||= item.stale;
		}
		for (const code of item.excluded) excluded.add(code.toUpperCase());
	}
	return { estimated, asOf, stale, excluded: [...excluded].sort() };
}

/**
 * A rate's observation date as an estimate note names it, in the viewer's locale and in UTC (so the
 * server's render and the hydrated one print the same day): "1 Aug 2026". An unparseable instant is
 * printed as given.
 */
export function rateDateLabel(asOf: string, locale: string): string {
	const at = Date.parse(asOf);
	if (Number.isNaN(at)) return asOf;
	const options: Intl.DateTimeFormatOptions = {
		day: "numeric",
		month: "short",
		year: "numeric",
		timeZone: "UTC",
	};
	try {
		return new Intl.DateTimeFormat(locale, options).format(at);
	} catch {
		return new Intl.DateTimeFormat(BASE_LOCALE, options).format(at);
	}
}

/**
 * Where an estimate note sits: `line`, a meta line of its own under a standalone figure; `inline`,
 * after a figure inside a sentence, a row or a cell, where only a stale rate or a left-out currency
 * earns visible words (the rate's date stays in the figure's accessible name and title).
 */
export type EstimateNoteForm = "line" | "inline";

/**
 * The facts an estimate note states, in reading order, each a `MetaLine` item (Decision #337, ruling
 * M5 (f); FA D30): "At rates from 1 Aug 2026" (or "At stale rates from …"), then "Excludes JPY · KRW".
 * Empty when there is nothing to say.
 */
export function estimateNoteItems(
	estimate: MoneyEstimate,
	locale: string,
	form: EstimateNoteForm = "line",
): string[] {
	const items: string[] = [];
	if (estimate.estimated) {
		if (form === "line" && estimate.asOf) {
			items.push(
				`At ${estimate.stale ? "stale " : ""}rates from ${rateDateLabel(estimate.asOf, locale)}`,
			);
		} else if (estimate.stale) {
			items.push("stale rate");
		}
	}
	if (estimate.excluded.length > 0) {
		items.push(`${form === "line" ? "Excludes" : "excludes"} ${estimate.excluded.join(" · ")}`);
	}
	return items;
}
// #endregion

// #region Conversion
/**
 * The multiplier from `from` into `to`, or `null` when the table cannot answer.
 *
 * Identity → `1`; one side is the table's base → a single hop; otherwise triangulate through the
 * base. `null` means "do not convert" and must never be read as "assume 1" — see the module doc.
 */
export function resolveRate(
	table: Pick<CurrencyRateTable, "base" | "rates"> | null,
	from: string,
	to: string,
): number | null {
	const src = (from ?? "").toUpperCase();
	const dst = (to ?? "").toUpperCase();
	if (!src || !dst) return null;
	if (src === dst) return 1;
	if (!table) return null;

	const base = table.base.toUpperCase();
	if (src === base) {
		const direct = table.rates[dst];
		return typeof direct === "number" && direct > 0 ? direct : null;
	}
	if (dst === base) {
		const inverse = table.rates[src];
		return typeof inverse === "number" && inverse > 0 ? 1 / inverse : null;
	}

	const toBase = table.rates[src];
	const fromBase = table.rates[dst];
	if (typeof toBase !== "number" || toBase <= 0) return null;
	if (typeof fromBase !== "number" || fromBase <= 0) return null;
	return fromBase / toBase;
}

/**
 * Convert minor units across currencies whose exponents may differ.
 *
 * The exponent shift is the part that is easy to lose: 1000 JPY minor units is ¥1000, while 1000 GBP
 * minor units is £10.00, so a straight minor→minor multiply would inflate a yen figure a hundredfold.
 * Rounds exactly once, at the end — rounding twice accumulates a bias that surfaces as penny drift.
 */
export function convertMinorUnits(
	minor: number,
	rate: number,
	fromExponent: number,
	toExponent: number,
): number {
	const major = minor / 10 ** fromExponent;
	return Math.round(major * rate * 10 ** toExponent);
}
// #endregion

// #region The store
/** The DOM contract the app uses to pre-paint the store before hydration (see `bootstrapCurrency`). */
const ROOT_CURRENCY_ATTR = "currency";
const ROOT_LOCALE_ATTR = "currencyLocale";
const RATES_SCRIPT_ID = "pj-fx-rates";

/**
 * The narrowest possible view of the document this module touches.
 *
 * Declared structurally and read off `globalThis` rather than relying on the ambient DOM lib: this
 * file is otherwise runtime-agnostic (signals and arithmetic), and pulling `lib.dom` in for two
 * property reads would make it un-typecheckable in a non-DOM context — which is exactly where its
 * unit tests run.
 */
interface MinimalDocument {
	documentElement: { dataset: Record<string, string | undefined> };
	getElementById(id: string): { textContent: string | null } | null;
}

/** The document, when there is one. `null` on the server and in a test runner. */
function doc(): MinimalDocument | null {
	return (globalThis as { document?: MinimalDocument }).document ?? null;
}

/** The platform base — the fallback whenever nothing has been bootstrapped. */
export const BASE_CURRENCY = "GBP";
/** The fallback locale. */
export const BASE_LOCALE = "en-GB";

const currencySignal = signal<string>(BASE_CURRENCY);
const localeSignal = signal<string>(BASE_LOCALE);
const tableSignal = signal<CurrencyRateTable | null>(null);

/** The viewer's active display currency. Read by every {@link MoneyView}. */
export const displayCurrency: ReadonlySignal<string> = computed(() => currencySignal.value);
/** The viewer's active BCP-47 locale. */
export const displayLocale: ReadonlySignal<string> = computed(() => localeSignal.value);
/** The active FX rate table, or `null` before bootstrap. */
export const fxTable: ReadonlySignal<CurrencyRateTable | null> = computed(() => tableSignal.value);

/**
 * Seed the store from server-resolved values. Idempotent, so calling it from more than one island on
 * the same page is safe.
 *
 * The app calls this explicitly with its SSR values. As a fallback — for a page whose only money is
 * inside a component that hydrates before the app's bootstrap island does — {@link hydrateFromDom}
 * reads the same values off the document. Both paths write the same signals, so whichever lands first
 * wins and the second is a no-op.
 */
export function bootstrapCurrency(init: Partial<CurrencyBootstrap>): void {
	if (init.displayCurrency) currencySignal.value = init.displayCurrency.toUpperCase();
	if (init.locale) localeSignal.value = init.locale;
	if (init.table) tableSignal.value = init.table;
}

/** Set the active display currency. Every mounted figure re-renders; nothing is persisted here. */
export function setDisplayCurrency(code: string): void {
	const next = (code ?? "").trim().toUpperCase();
	if (next.length === 3 && next !== currencySignal.value) currencySignal.value = next;
}

/** Replace the active rate table (e.g. after fetching a base the SSR table did not carry). */
export function setRateTable(table: CurrencyRateTable | null): void {
	tableSignal.value = table;
}

/** Set the active locale. */
export function setDisplayLocale(locale: string): void {
	if (locale) localeSignal.value = locale;
}

/**
 * Read the pre-paint DOM contract the app writes in `_app.tsx`: `:root[data-currency]`,
 * `:root[data-currency-locale]`, and a `<script type="application/json" id="pj-fx-rates">` holding
 * the rate table. Mirrors how `data-theme` is pre-painted — the same first-paint discipline, for the
 * same reason: a figure that flashes the wrong currency is worse than one that takes a moment.
 *
 * SSR-safe (no-ops without a `document`) and never throws on malformed JSON.
 */
export function hydrateFromDom(): void {
	const document = doc();
	if (!document) return;

	const dataset = document.documentElement.dataset;
	const code = dataset[ROOT_CURRENCY_ATTR];
	const locale = dataset[ROOT_LOCALE_ATTR];
	if (code) currencySignal.value = code.toUpperCase();
	if (locale) localeSignal.value = locale;

	if (tableSignal.value) return;
	try {
		const el = document.getElementById(RATES_SCRIPT_ID);
		if (el?.textContent) tableSignal.value = JSON.parse(el.textContent) as CurrencyRateTable;
	} catch {
		// A malformed table means figures render in their origin currency — degraded, never wrong.
	}
}
// #endregion

// #region Request-scoped context (SSR)
/** The resolved presentation triple a subtree formats money with. */
export interface CurrencyView {
	displayCurrency: string;
	locale: string;
	table: CurrencyRateTable | null;
}

/**
 * The per-request currency, for **server rendering**.
 *
 * The signal store above cannot serve SSR: it is module-level, and a server process renders many
 * viewers' requests concurrently, so one request writing "EUR" into a shared signal would change what
 * another request is midway through rendering. That is a data race over money, and the fact that it
 * would only fire under concurrency is precisely what makes it unacceptable — it would pass every
 * manual test and mis-price a page in production.
 *
 * Preact context is request-scoped by construction (it lives in the render tree, not in a module), so
 * the app wraps each request's tree in a provider and every server-rendered figure below reads the
 * right currency with no prop threading.
 *
 * On the CLIENT, context does not cross an island boundary — each island is its own hydration root.
 * That is fine and intended: an island reads the signal store instead, which is what makes a currency
 * switch instant. So the resolution order in {@link useCurrencyView} is props → context → signals →
 * the figure's own currency, and each link covers exactly the case the one before it cannot.
 */
export const CurrencyContext = createContext<CurrencyView | null>(null);

/**
 * The **ambient** currency resolver — the host application's escape hatch for server rendering.
 *
 * Context alone is not sufficient here, and this was established by measurement, not assumption: in
 * this app a provider mounted at the document root is NOT visible to a server component rendered
 * deeper in the page, because an island boundary sits between them and the framework renders island
 * subtrees in a pass that does not carry the outer context. An app-side `useContext` probe placed
 * beside a money figure returned `null` while the same probe directly under the provider returned the
 * real value.
 *
 * So the host may install a resolver that answers "what is the current request's currency" by
 * whatever mechanism is actually reliable in its runtime — in this app, `AsyncLocalStorage`, which is
 * request-scoped across async boundaries and therefore safe under the concurrent rendering that makes
 * a module-level signal unusable on the server.
 *
 * Two properties keep this from being a back door: it is only ever READ during render, and it is
 * never set on the client (where the signal store is both correct and reactive). A host that installs
 * nothing gets exactly the previous behaviour.
 */
let ambientResolver: (() => CurrencyView | null) | null = null;

/** Install (or clear, with `null`) the host's request-scoped currency resolver. */
export function setAmbientCurrencyResolver(resolver: (() => CurrencyView | null) | null): void {
	ambientResolver = resolver;
}

/**
 * Resolve the currency, locale and table for one figure.
 *
 * In order: explicit props (a surface pinning an invoice to its own snapshot currency) → the request
 * context → the host's ambient resolver (server rendering) → the live signal store (a hydrated
 * island) → the figure's own currency, which means "do not convert" and is the right answer when
 * nothing has told us otherwise.
 *
 * Each link covers precisely the case the one before it cannot, and every one of them is total, so a
 * figure always renders — in the worst case in the currency it was priced in.
 */
export function useCurrencyView(
	overrides: Partial<CurrencyView>,
	fallbackCurrency: string,
): CurrencyView {
	const ctx = useContext(CurrencyContext);
	const ambient = ctx ?? ambientResolver?.() ?? null;
	return {
		displayCurrency: overrides.displayCurrency ?? ambient?.displayCurrency ??
			currencySignal.value ?? fallbackCurrency,
		locale: overrides.locale ?? ambient?.locale ?? localeSignal.value,
		table: overrides.table ?? ambient?.table ?? tableSignal.value,
	};
}
// #endregion

// #region Projection
/**
 * Resolve a figure for the current viewer.
 *
 * The rule, stated once: **the ORIGIN is the truth**. Whatever currency the server happened to
 * resolve `value` into, the amount that was actually priced, stored and agreed is `value.origin ??
 * value` — so that is what gets converted, never a previously-converted figure (converting a
 * conversion compounds two roundings and drifts).
 *
 * Three outcomes, checked in this order — the order is the point:
 *  1. the target is the currency the **server already resolved** → return the server's own `display`
 *     verbatim. The server converted using the authoritative snapshot rate, so re-deriving it here
 *     from a possibly-newer table would move the number under the reader for no reason, and would
 *     make SSR and hydration disagree byte-for-byte;
 *  2. the target IS the origin currency → the exact origin, with no estimate marker, because nothing
 *     about it is approximate;
 *  3. otherwise → the origin converted at the table's rate, marked `converted`.
 *
 * When no rate resolves, the ORIGIN is returned unchanged. Never a guessed rate, and never the origin
 * amount relabelled with the target's symbol — that is the one failure mode that yields a wrong number
 * instead of a missing one.
 */
export function projectMoney(
	value: MoneyValue,
	targetCurrency: string,
	locale: string,
	table: CurrencyRateTable | null,
): ProjectedMoney {
	const resolved = value.currency.toUpperCase();
	const target = (targetCurrency ?? "").toUpperCase() || resolved;
	const origin = value.origin
		? { minor: value.origin.minor, currency: value.origin.currency.toUpperCase() }
		: { minor: value.minor, currency: resolved };

	// (1) The server already answered this exact question. Trust it — it used the snapshot rate.
	if (target === resolved) {
		const disclose = value.origin && origin.currency !== resolved;
		return {
			display: value.display,
			currency: resolved,
			minor: value.minor,
			origin: disclose
				? { display: value.origin!.display, currency: origin.currency, minor: origin.minor }
				: null,
			converted: Boolean(disclose),
			rate: value.origin?.fxRate ?? 1,
			asOf: disclose ? value.origin!.asOf ?? null : null,
			stale: disclose ? value.origin!.stale ?? false : false,
		};
	}

	// (2) The viewer wants the currency this was actually priced in — an exact figure, no marker.
	if (origin.currency === target) {
		return {
			display: value.origin?.display ?? formatMoney(origin.minor, origin.currency, locale),
			currency: target,
			minor: origin.minor,
			origin: null,
			converted: false,
			rate: 1,
			asOf: null,
			stale: false,
		};
	}

	const rate = resolveRate(table, origin.currency, target);
	if (rate === null) {
		// Unpriceable pair — show what we actually know, in the currency it is actually in.
		return {
			display: value.origin?.display ?? formatMoney(origin.minor, origin.currency, locale),
			currency: origin.currency,
			minor: origin.minor,
			origin: null,
			converted: false,
			rate: 1,
			asOf: null,
			stale: false,
		};
	}

	const minor = convertMinorUnits(
		origin.minor,
		rate,
		currencyExponent(origin.currency),
		currencyExponent(target),
	);

	return {
		display: formatMoney(minor, target, locale),
		currency: target,
		minor,
		origin: {
			display: value.origin?.display ?? formatMoney(origin.minor, origin.currency, locale),
			currency: origin.currency,
			minor: origin.minor,
		},
		converted: true,
		rate,
		asOf: table?.asOf ?? null,
		stale: table?.stale ?? false,
	};
}
// #endregion
