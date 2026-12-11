import type { JSX } from "preact";
import { cx } from "../../core/cx.ts";
import { useScreenShareActive } from "../../utils/core/screen-share.ts";
import { type MetaLineElement, MetaLineMarkup, type MetaLineSize } from "./meta-line.tsx";
import {
	BASE_CURRENCY,
	combineEstimates,
	estimateNoteItems,
	EXACT_ESTIMATE,
	type MoneyEstimate,
	moneyEstimate,
	type MoneyValue,
	projectMoney,
	useCurrencyView,
} from "./currency-store.ts";

// #region Hook
/** What a group of figures discloses, and the locale its note is written in. */
export interface MoneyEstimateView {
	estimate: MoneyEstimate;
	locale: string;
}

/**
 * The combined estimate of several figures as the viewer sees them: each projected into the viewer's
 * currency exactly as `MoneyView` projects it, then combined (an estimate if any is, as old as the
 * oldest rate, stale if any is, every left-out currency). A hook because the viewer's currency is:
 * inside an island it follows the store, so a currency switch re-states the note with the figures.
 */
export function useMoneyEstimate(
	values: readonly (MoneyValue | null | undefined)[],
): MoneyEstimateView {
	const present = values.filter((value): value is MoneyValue => Boolean(value));
	const view = useCurrencyView({}, present[0]?.currency.toUpperCase() ?? BASE_CURRENCY);
	if (present.length === 0) return { estimate: EXACT_ESTIMATE, locale: view.locale };
	const estimate = combineEstimates(present.map((value) =>
		moneyEstimate(
			value,
			projectMoney(value, view.displayCurrency, view.locale, view.table),
		)
	));
	return { estimate, locale: view.locale };
}
// #endregion

// #region Component
/** Props for {@link MoneyNote}. */
export interface MoneyNoteProps {
	/** The figures the note speaks for; they are printed with `hideNote` beside it. */
	values?: readonly (MoneyValue | null | undefined)[];
	/** An estimate the surface already holds (a checkout settlement's), combined with {@link values}'. */
	estimate?: MoneyEstimate | null;
	/**
	 * Facts that qualify the estimate, such as each rate's statement (`1 USD = 0.7874 GBP`), printed after
	 * its own and only while the figures ARE an estimate: a viewer reading them in their origin currency is
	 * shown no rate. A rate is a figure (DESIGN_SYSTEM §B.14 tier A), so these are left out while screen
	 * sharing.
	 */
	extra?: readonly (string | null | undefined | false)[];
	/** Rendered element (default `p`). */
	as?: MetaLineElement;
	/** Type step (default `sm`). */
	size?: MetaLineSize;
	class?: string;
}

/**
 * MoneyNote — the estimate note for a GROUP of figures, stated once (Decision #337, ruling M5 (f)):
 * "At rates from 1 Aug 2026" (or "At stale rates from …"), "Excludes JPY · KRW", then any
 * {@link MoneyNoteProps.extra} facts, as one `MetaLine` in `tabular-nums`. The figures it speaks for
 * render with `MoneyView hideNote`, so a strip of five totals says its rate's date once rather than
 * five times; each keeps its own `≈`. Renders nothing when no figure is an estimate and nothing is
 * left out.
 */
export function MoneyNoteMarkup(props: MoneyNoteProps): JSX.Element | null {
	const own = useMoneyEstimate(props.values ?? []);
	const sharing = useScreenShareActive();
	const estimate = props.estimate ? combineEstimates([own.estimate, props.estimate]) : own.estimate;
	const items = [
		...estimateNoteItems(estimate, own.locale, "line"),
		...(sharing || !estimate.estimated
			? []
			: (props.extra ?? []).filter((item): item is string => Boolean(item))),
	];
	if (items.length === 0) return null;
	return (
		<MetaLineMarkup
			as={props.as ?? "p"}
			size={props.size ?? "sm"}
			class={cx("ui-money-note", props.class)}
			items={items.map((text) => ({ text, tabular: true }))}
		/>
	);
}
// #endregion
