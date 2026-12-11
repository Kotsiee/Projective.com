import type { JSX } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { cx } from "../../core/cx.ts";
import {
	SCREEN_SHARE_AMOUNT_LABEL,
	SCREEN_SHARE_MASK,
	useScreenShareActive,
} from "../../utils/core/screen-share.ts";
import { MetaLineMarkup } from "./meta-line.tsx";
import {
	BASE_CURRENCY,
	type CurrencyRateTable,
	type EstimateNoteForm,
	estimateNoteItems,
	formatMoney,
	type MoneyEstimate,
	moneyEstimate,
	type MoneyParts,
	type MoneyValue,
	originText,
	type ProjectedMoney,
	projectMoney,
	signedSpoken,
	splitMoney,
	spokenMoneyLabel,
	useCurrencyView,
} from "./currency-store.ts";

/**
 * MoneyView — the single way a money figure reaches the screen.
 *
 * ## One component, three ways of learning the currency
 *
 * There is deliberately no separate "static" and "live" variant to keep in step. This single component
 * resolves its currency through {@link useCurrencyView}: explicit props → the request context (server
 * rendering) → the shared signal store (a hydrated island) → the figure's own currency.
 *
 * That makes it correct in all three places a money figure appears. In a **server component** it paints
 * the viewer's currency in the first byte from the request context, runs no client JS, and is updated
 * on a later currency switch by the app's DOM sweep. Inside a **hydrated island** it reads the store,
 * so a switch re-renders it instantly. Given **explicit props** it converts nothing it was not told to.
 *
 * ## The dual-currency rule
 *
 * The viewer's currency is the PRIMARY text. When the figure was priced in a different currency, it
 * is an estimate: `≈` stands before it and the origin follows it: `≈£78.50 (€90.00 EUR)`.
 *
 * The mark and the origin are always shown, never hidden behind a hover — a hover is not available on
 * touch, is not discoverable, and this is the fact that tells a reader whether the number they are
 * looking at is exact. The full statement ("approximately £78.50, converted from €90.00 EUR at a rate
 * of 0.872 from 1 Aug 2026") lives in the accessible label and the `title`.
 *
 * A same-currency figure renders with no marker at all. Nothing about it is approximate, and a
 * "(£12.00 GBP)" tail beside £12.00 would manufacture doubt about an exact number.
 *
 * ## Estimates and their rate (Decision #337, ruling M5 (f); FA C6, C13, D30)
 *
 * A total over several currencies (a `MoneyAggregate`) is an estimate when any part was converted,
 * and it takes the same `≈`. Every estimate carries a note, a `MetaLine` of facts in `tabular-nums`:
 * standalone (`hero`, `figure`, `key`) it sits on its own line under the figure, "At rates from
 * 1 Aug 2026", "At stale rates from 1 Aug 2026" once the rate is past the freshness window, and
 * "Excludes JPY · KRW" for the currencies a total leaves out because no rate converts them. Inline
 * (`body`, `micro`) only a stale rate and a left-out currency earn visible words; the date stays in
 * the label. `hideNote` drops the note where the surface states it once for many figures
 * (`MoneyNote`); the `≈` is never dropped.
 *
 * ## The data attributes
 *
 * Every instance emits `data-money` plus its origin `(minor, currency)`. That is the contract the
 * app's currency bridge uses to re-project figures rendered by *server* components — the ones with no
 * island of their own to re-render them — when the viewer switches currency. The island marks itself
 * `data-money-live` on mount so the bridge leaves reactive instances alone.
 *
 * ## Screen sharing mode
 *
 * While the mode is on (DESIGN_SYSTEM.md §B.14 tier A) the figure keeps its sign and currency symbol
 * and paints the fixed `ui-obscure__mask` run in the same register. It omits `data-money-minor`, the
 * origin, the reference and the figure-bearing `title`; its accessible name is "Amount hidden while
 * screen sharing", and `data-money-masked` tells both DOM sweeps to leave it alone.
 */

/** Type scale. `hero` is a balance identity; `figure` a plate headline; `micro` a dense table cell. */
export type MoneySize = "hero" | "figure" | "key" | "body" | "micro";

/** Semantic tone. `debit` is deliberately neutral — a debit is a movement, not a failure. */
export type MoneyTone = "default" | "credit" | "debit" | "fee" | "muted";

/** What an exact figure was listed at in another currency, printed after it as a secondary statement. */
export interface MoneyReference {
	/** The listed figure, in its own currency, as the server formatted it. */
	value: MoneyValue;
	/** The server's rate statement (`1 GBP = 1.17 EUR`), printed verbatim after the figure. */
	rateLabel?: string | null;
	/** The words that introduce the figure (default `Listed at`). */
	label?: string;
}

export interface MoneyViewProps {
	/**
	 * The server-resolved figure. Structurally the Zod `MoneyView` from `@projective/types/finance`,
	 * so a caller passes one straight in.
	 *
	 * Mutually exclusive with {@link minor} + {@link currency}, which are the shorthand for a plain
	 * priced amount that never went through the wallet projection (an Explore card, a catalogue price).
	 */
	value?: MoneyValue;
	/** Shorthand: an integer minor-unit amount. Used with {@link currency} when {@link value} is absent. */
	minor?: number;
	/** Shorthand: the ISO-4217 currency {@link minor} is priced in. */
	currency?: string;
	/** The viewer's display currency. The island supplies this from the store. */
	displayCurrency?: string;
	/** The BCP-47 locale to format with. The island supplies this from the store. */
	locale?: string;
	/** The FX table used to convert. Without one, a cross-currency figure renders in its origin. */
	table?: CurrencyRateTable | null;
	/** Type scale (default `body`). */
	size?: MoneySize;
	/** Semantic tone (default `default`). */
	tone?: MoneyTone;
	/** A leading `+`/`−`. Presentational only — amounts are unsigned with a separate direction. */
	sign?: "+" | "−" | null;
	/** Suppress the origin disclosure (a dense table that discloses once in its own header). */
	hideOrigin?: boolean;
	/**
	 * Suppress the estimate note (the rate's date, a stale rate, the currencies left out) where the
	 * surface states it once for a group of figures, through `MoneyNote`. The `≈` mark stays.
	 */
	hideNote?: boolean;
	/**
	 * With the {@link minor} + {@link currency} shorthand: the estimate marks of the total the figure
	 * restates (a negative net printed by its magnitude with `sign="−"`), so the restatement is marked
	 * exactly as the total was.
	 */
	marks?: Pick<MoneyValue, "estimated" | "asOf" | "stale" | "excluded"> | null;
	/**
	 * The figure is exact in its own currency: a charge, not an estimate. It is printed as given, never
	 * converted or marked `≈`, and carries no `data-money`, so the currency sweep leaves it alone.
	 */
	exact?: boolean;
	/** With {@link exact}: the figure it was listed at in another currency, and the rate between them. */
	reference?: MoneyReference | null;
	class?: string;
}

/** Normalise the two input forms into one {@link MoneyValue}. */
function toValue(props: MoneyViewProps, locale: string): MoneyValue {
	if (props.value) return props.value;
	const currency = (props.currency ?? BASE_CURRENCY).toUpperCase();
	const minor = props.minor ?? 0;
	const marks = props.marks;
	return {
		minor,
		currency,
		display: formatMoney(minor, currency, locale),
		origin: null,
		...(marks
			? {
				estimated: marks.estimated,
				asOf: marks.asOf,
				stale: marks.stale,
				excluded: marks.excluded,
			}
			: {}),
	};
}

/** Standalone sizes put the estimate note on a line of its own; the rest keep it inline. */
function noteForm(size: MoneySize): EstimateNoteForm {
	return size === "hero" || size === "figure" || size === "key" ? "line" : "inline";
}

/** The estimate note: a `MetaLine` of tabular facts, hidden from assistive tech (the label says it). */
function EstimateNote({ items }: { items: readonly string[] }): JSX.Element | null {
	if (items.length === 0) return null;
	return (
		<span class="ui-money__note" aria-hidden="true">
			<MetaLineMarkup as="span" items={items.map((text) => ({ text, tabular: true }))} />
		</span>
	);
}

/**
 * The spoken form. Names which figure is the estimate and which is exact, in that order, because the
 * compact visual cannot: a screen-reader user hears "approximately £78.50, converted from €90.00
 * EUR" and knows immediately that the euro amount is the agreed one.
 */
function spokenLabel(
	projected: ProjectedMoney,
	origin: ProjectedMoney["origin"],
	estimate: MoneyEstimate,
	locale: string,
	sign: "+" | "−" | null,
): string {
	return spokenMoneyLabel(projected.display, origin, projected.rate, estimate, locale, sign);
}

function referenceText(reference: MoneyReference): string {
	const rate = reference.rateLabel ? ` at ${reference.rateLabel}` : "";
	return `${
		reference.label ?? "Listed at"
	} ${reference.value.display} ${reference.value.currency.toUpperCase()}${rate}`;
}

interface MaskedMoneyProps {
	host: { current: HTMLSpanElement | null };
	parts: MoneyParts;
	/** The origin currency code, or `null` for an exact figure (which carries no `data-money`). */
	currency: string | null;
	size: MoneySize;
	tone: MoneyTone;
	sign: "+" | "−" | null;
	exact: boolean;
	class?: string;
}

function MaskedMoney(props: MaskedMoneyProps): JSX.Element {
	const { parts, size, sign } = props;
	return (
		<span
			ref={props.host}
			class={cx(
				"ui-money",
				`ui-money--${size}`,
				`ui-money--${props.tone}`,
				props.exact && "ui-money--exact",
				"ui-obscure",
				"ui-obscure--mask",
				props.class,
			)}
			data-money={props.currency ? "" : undefined}
			data-money-currency={props.currency ?? undefined}
			data-money-size={props.currency ? size : undefined}
			data-money-masked=""
		>
			<span class="ui-money__amount ui-money__num" aria-hidden="true">
				{sign ? <span class="ui-money__sign">{sign}</span> : null}
				{parts.symbol ? <span class="ui-money__symbol">{parts.symbol}</span> : null}
				<span class="ui-obscure__mask">{SCREEN_SHARE_MASK}</span>
				{parts.suffix ? <span class="ui-money__symbol">{parts.suffix}</span> : null}
			</span>
			<span class="ui-visually-hidden">{SCREEN_SHARE_AMOUNT_LABEL}</span>
		</span>
	);
}

function exactLabel(
	value: MoneyValue,
	reference: MoneyReference | null,
	sign: "+" | "−" | null,
): string {
	const figure = signedSpoken(value.display, sign);
	return reference ? `${figure}, exactly. ${referenceText(reference)}.` : `${figure}, exactly`;
}

export function MoneyView(props: MoneyViewProps): JSX.Element {
	const own = (props.value?.currency ?? props.currency ?? BASE_CURRENCY).toUpperCase();
	const exact = props.exact ?? false;
	const view = useCurrencyView(
		{
			displayCurrency: exact ? own : props.displayCurrency,
			locale: props.locale,
			table: props.table,
		},
		own,
	);

	const value = toValue(props, view.locale);
	const projected = projectMoney(value, view.displayCurrency, view.locale, view.table);
	const origin = props.hideOrigin || exact ? null : projected.origin;
	const reference = exact ? props.reference ?? null : null;
	const estimate = moneyEstimate(value, projected);

	const { size = "body", tone = "default", sign = null } = props;

	/*
	 * The figure is rendered in PARTS so the minor units can sit a step smaller and raised — the
	 * treatment the design uses on every price. It is a SPLIT of the string `Intl` already produced,
	 * never a re-format: see `splitMoney`. An unparseable string returns itself as `major`, so the
	 * fallback is exactly "render it unsplit".
	 *
	 * The parts must stay structural rather than cosmetic, because the app's currency sweep rebuilds
	 * this same subtree when it re-projects a server-rendered figure. If the two ever disagreed, a
	 * swept figure would lose its pence styling while the one beside it kept it.
	 */
	const parts = splitMoney(projected.display, projected.currency);

	// `data-money-live` tells the app's DOM sweep to leave this instance alone, because it will
	// re-render itself from the store. It can ONLY be set from an effect — which is exactly right:
	// an effect runs on hydration and never during SSR, so the flag answers "is this instance
	// actually reactive" with the one signal that genuinely knows, rather than with a guess. Screen
	// sharing mode swaps the plain figure for `MaskedMoney` and back, and each swap mounts a new
	// element, so the flag is set again whenever the branch changes; without it the next sweep would
	// rewrite a live figure and the bridge would count it as masked from the first byte.
	const host = useRef<HTMLSpanElement>(null);
	const masked = useScreenShareActive();
	useEffect(() => {
		if (host.current) host.current.dataset.moneyLive = "1";
	}, [masked]);

	if (masked) {
		return (
			<MaskedMoney
				host={host}
				parts={exact ? splitMoney(value.display, own) : parts}
				currency={exact ? null : (value.origin?.currency ?? value.currency).toUpperCase()}
				size={size}
				tone={tone}
				sign={sign}
				exact={exact}
				class={props.class}
			/>
		);
	}

	if (exact) {
		const exactParts = splitMoney(value.display, own);
		return (
			<span
				class={cx(
					"ui-money",
					`ui-money--${size}`,
					`ui-money--${tone}`,
					"ui-money--exact",
					props.class,
				)}
			>
				<span class="ui-money__amount ui-money__num" aria-hidden="true">
					{sign ? <span class="ui-money__sign">{sign}</span> : null}
					{exactParts.symbol ? <span class="ui-money__symbol">{exactParts.symbol}</span> : null}
					<span class="ui-money__major">{exactParts.major}</span>
					{exactParts.minor ? <span class="ui-money__minor">{exactParts.minor}</span> : null}
					{exactParts.suffix ? <span class="ui-money__symbol">{exactParts.suffix}</span> : null}
				</span>
				{reference
					? (
						<span class="ui-money__reference" aria-hidden="true">
							{reference.label ?? "Listed at"}{" "}
							<span class="ui-money__num">{reference.value.display}</span>{" "}
							{reference.value.currency.toUpperCase()}
							{reference.rateLabel
								? <span class="ui-money__num">{` at ${reference.rateLabel}`}</span>
								: null}
						</span>
					)
					: null}
				<span class="ui-visually-hidden">{exactLabel(value, reference, sign)}</span>
			</span>
		);
	}

	const noteItems = props.hideNote ? [] : estimateNoteItems(estimate, view.locale, noteForm(size));
	const spoken = spokenLabel(projected, origin, estimate, view.locale, sign);
	const excluded = value.excluded ?? [];
	// A sum's marks travel only when it has no single origin: a figure with one is re-derived from that
	// origin by the sweep, and shown in the origin's own currency it is exact again.
	const summed = (value.estimated ?? false) && value.origin === null;

	return (
		<span
			ref={host}
			class={cx(
				"ui-money",
				`ui-money--${size}`,
				`ui-money--${tone}`,
				estimate.estimated && "ui-money--estimate",
				props.class,
			)}
			// The bridge's contract: the immutable origin, so a re-projection never converts a
			// conversion. Read by `apps/web/features/shell/islands/CurrencyBridge` — see the class doc.
			data-money=""
			data-money-minor={value.origin?.minor ?? value.minor}
			data-money-currency={(value.origin?.currency ?? value.currency).toUpperCase()}
			data-money-size={size}
			// Carried so a re-projection cannot re-introduce a disclosure the caller suppressed.
			data-money-hide-origin={props.hideOrigin ? "1" : undefined}
			data-money-hide-note={props.hideNote ? "1" : undefined}
			// A total's own marks, so a re-projected total is still marked as the server marked it.
			data-money-estimated={summed ? "1" : undefined}
			data-money-as-of={summed ? value.asOf ?? undefined : undefined}
			data-money-stale={summed && value.stale ? "1" : undefined}
			data-money-excluded={excluded.length > 0 ? excluded.join(" ") : undefined}
			title={origin || estimate.estimated || excluded.length > 0 ? spoken : undefined}
		>
			<span class="ui-money__amount ui-money__num" aria-hidden="true">
				{estimate.estimated ? <span class="ui-money__approx">≈</span> : null}
				{sign ? <span class="ui-money__sign">{sign}</span> : null}
				{parts.symbol ? <span class="ui-money__symbol">{parts.symbol}</span> : null}
				<span class="ui-money__major">{parts.major}</span>
				{parts.minor ? <span class="ui-money__minor">{parts.minor}</span> : null}
				{parts.suffix ? <span class="ui-money__symbol">{parts.suffix}</span> : null}
			</span>
			{origin
				? (
					<span class="ui-money__origin ui-money__num" aria-hidden="true">
						({originText(origin)})
					</span>
				)
				: null}
			<EstimateNote items={noteItems} />
			<span class="ui-visually-hidden">{spoken}</span>
		</span>
	);
}
