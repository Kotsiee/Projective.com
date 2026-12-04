import { type ComponentChildren, Fragment, type JSX } from "preact";
import { useSignal } from "@preact/signals";
import "../styles/cash-flow-chart.css";
import { cx } from "../../core/cx.ts";
import { useId } from "../../fields/hooks/useId.ts";
import { SelectButton } from "../../fields/islands/SelectButton.tsx";
import { Icon } from "../../icons/mod.ts";
import { MoneyView } from "../components/MoneyView.tsx";
import { AreaChart, type AreaChartSeries } from "./AreaChart.tsx";
import { compactMoney } from "./geometry.ts";

// #region Types
/** One bucket of a {@link CashFlowChart}: money in, money out and their net, in minor units. */
export interface CashFlowPoint {
	/** The bucket's axis label ("5 Oct"). */
	label: string;
	inMinor: number;
	outMinor: number;
	/** In less out; may be negative. */
	netMinor: number;
}

/** The three series a {@link CashFlowChart} can show. */
export type CashFlowSeriesId = "in" | "out" | "net";

/** One window of the period switch. */
export interface CashFlowPeriod {
	key: string;
	/** The segment's label ("7D"). */
	label: string;
	/** The window's own address, so the switch works before hydration and opens in a new tab. */
	href?: string;
}

/** Props for {@link CashFlowChart}. */
export interface CashFlowChartProps {
	/** The root's id, for a `#cash-flow` link; the heading's id is derived from it. */
	id?: string;
	/** The chart's heading (default "Cash flow"). */
	title?: string;
	/** The heading's level in the host's outline (default 2). */
	headingLevel?: 2 | 3;
	points: readonly CashFlowPoint[];
	/** The ISO currency every point is in. */
	currency: string;
	/** Pin every figure to this currency instead of the viewer's display currency (ledger totals). */
	displayCurrency?: string;
	/**
	 * The toggles' figures, already rendered (a server-converted `MoneyView`, say). A series without one
	 * shows the sum of its points.
	 */
	totals?: Partial<Record<CashFlowSeriesId, ComponentChildren>>;
	/** The period switch's windows; no switch without them. */
	periods?: readonly CashFlowPeriod[];
	/** The current window's key. */
	period?: string;
	/**
	 * Hears a window chosen. When set the choice is made in place (the host refetches and keeps the
	 * address bar in step) and a segment's `href` is not followed; without it a segment navigates.
	 */
	onPeriodChange?: (key: string) => void;
	/** Beside the heading: the host's link or icon button ("Analytics →", Download). */
	headerAction?: ComponentChildren;
	/** Before the period switch: the host's filter (a `Select`). */
	filter?: ComponentChildren;
	/** The series shown at first (default in and out; net is one press away). */
	defaultSeries?: readonly CashFlowSeriesId[];
	/** A bucket's full name in the tooltip and the hidden table ("From 5 Oct"); defaults to its label. */
	bucketName?: (label: string, index: number) => string;
	/** The hidden table's first column header (default "Period"). */
	bucketHeader?: string;
	/** The next window is loading: the marks dim and the root is `aria-busy`. */
	loading?: boolean;
	/** Replaces the plot when the window could not be read. */
	error?: ComponentChildren;
	/** The empty window's note (default "No cash movement in this period"). */
	emptyText?: string;
	/** The locale of the compact axis ticks (default en-GB). */
	locale?: string;
	class?: string;
}
// #endregion

// #region Series
interface SeriesSpec {
	id: CashFlowSeriesId;
	label: string;
	short: string;
	tone: 1 | 2 | 3;
	mark: "area" | "line";
	dash: boolean;
	pick: (p: CashFlowPoint) => number;
}

/** In is the washed teal area; out a solid coral line; net the quiet dashed line (it is derived). */
const SERIES: readonly SeriesSpec[] = [
	{ id: "in", label: "Money in", short: "In", tone: 1, mark: "area", dash: false, pick: (p) => p.inMinor },
	{ id: "out", label: "Money out", short: "Out", tone: 2, mark: "line", dash: false, pick: (p) => p.outMinor },
	{ id: "net", label: "Net", short: "Net", tone: 3, mark: "line", dash: true, pick: (p) => p.netMinor },
];

const DEFAULT_SERIES: readonly CashFlowSeriesId[] = ["in", "out"];
// #endregion

/** A signed figure: a true minus sign when negative, never a hyphen. */
function Signed(
	{ minor, currency, displayCurrency, size = "body" }: {
		minor: number;
		currency: string;
		displayCurrency?: string;
		size?: "body" | "micro";
	},
): JSX.Element {
	return minor < 0
		? (
			<MoneyView
				minor={-minor}
				currency={currency}
				displayCurrency={displayCurrency}
				size={size}
				sign="−"
			/>
		)
		: <MoneyView minor={minor} currency={currency} displayCurrency={displayCurrency} size={size} />;
}

/**
 * CashFlowChart — money in, money out and net over a window, the one cash-flow chart Home and the
 * Wallet share (Decision #680).
 *
 * The head holds the title (and the host's action) at the start, the host's filter and the period
 * switch — a {@link SelectButton} radiogroup, links before hydration — at the end. Under it, one
 * `aria-pressed` toggle per series names the series and its total and shows or hides it; the last
 * series shown cannot be hidden. There is no legend: the toggles are the key.
 *
 * The plot is the shared {@link AreaChart}: in as the brand teal washed 18% → 0%, out as a solid
 * muted coral line, net as a dashed neutral line, at most three hairlines, a crosshair and a floating
 * tip reading the bucket's date, in, out and net. Each series keeps its colour when another is hidden.
 * A window where nothing moved draws one dashed baseline and a note. Every figure is a `MoneyView`, so
 * screen-sharing mode masks it; the axis ticks are compact and masked by the chart itself.
 *
 * It is not a tile: the host's grid supplies the region around it.
 */
export function CashFlowChart(props: CashFlowChartProps): JSX.Element {
	const { points, currency, displayCurrency } = props;
	const ownId = useId(undefined, "ui-cashflow");
	const rootId = props.id ?? ownId;
	const titleId = `${rootId}-title`;
	const shown = useSignal<readonly CashFlowSeriesId[]>(props.defaultSeries ?? DEFAULT_SERIES);
	const Heading = props.headingLevel === 3 ? "h3" : "h2";
	const nameOf = (i: number) => props.bucketName?.(points[i]?.label ?? "", i) ?? points[i]?.label ?? "";

	const toggle = (id: CashFlowSeriesId) => {
		const now = shown.value;
		if (now.includes(id)) {
			if (now.length === 1) return;
			shown.value = now.filter((s) => s !== id);
		} else {
			shown.value = SERIES.map((s) => s.id).filter((s) => s === id || now.includes(s));
		}
	};

	const series: AreaChartSeries[] = SERIES.filter((s) => shown.value.includes(s.id)).map((s) => ({
		id: s.id,
		label: s.label,
		shortLabel: s.short,
		values: points.map(s.pick),
		mark: s.mark,
		dash: s.dash,
		tone: s.tone,
	}));

	const total = (s: SeriesSpec) =>
		props.totals?.[s.id] ?? (
			<Signed
				minor={points.reduce((sum, p) => sum + s.pick(p), 0)}
				currency={currency}
				displayCurrency={displayCurrency}
			/>
		);

	const tip = (i: number) => {
		const p = points[i];
		if (!p) return null;
		return (
			<div class="ui-cashflow__tip">
				<span class="ui-cashflow__tip-when">{nameOf(i)}</span>
				{SERIES.map((s) => (
					<Fragment key={s.id}>
						<span class="ui-cashflow__tip-name">
							<span
								class="ui-cashflow__mark"
								data-series={s.tone}
								data-mark={s.mark}
								data-dash={s.dash ? "true" : undefined}
								aria-hidden="true"
							/>
							{s.short}
						</span>
						<span class="ui-cashflow__tip-value">
							<Signed
								minor={s.pick(p)}
								currency={currency}
								displayCurrency={displayCurrency}
								size="micro"
							/>
						</span>
					</Fragment>
				))}
			</div>
		);
	};

	const periodOptions = (props.periods ?? []).map((p) => ({ label: p.label, value: p.key }));
	const hrefOf = (key: string) => props.periods?.find((p) => p.key === key)?.href ?? "";
	const linked = (props.periods ?? []).some((p) => p.href);

	return (
		<section
			id={rootId}
			class={cx("ui-cashflow", props.class)}
			aria-labelledby={titleId}
			aria-busy={props.loading ? "true" : undefined}
		>
			<header class="ui-cashflow__head">
				<div class="ui-cashflow__titles">
					<Heading id={titleId} class="ui-cashflow__title">{props.title ?? "Cash flow"}</Heading>
					{props.headerAction}
				</div>
				{props.filter || periodOptions.length > 0
					? (
						<div class="ui-cashflow__tools">
							{props.filter}
							{periodOptions.length > 0 && (
								<SelectButton
									class="ui-cashflow__periods"
									size="sm"
									aria-label="Period"
									options={periodOptions}
									value={props.period}
									hrefFor={linked ? hrefOf : undefined}
									onValueChange={(next) => {
										if (typeof next !== "string" || next === props.period) return;
										if (props.onPeriodChange) {
											props.onPeriodChange(next);
										} else if (linked) {
											location.assign(hrefOf(next));
										}
									}}
								/>
							)}
						</div>
					)
					: null}
			</header>

			<div class="ui-cashflow__toggles" role="group" aria-label="Series shown">
				{SERIES.map((s) => {
					const on = shown.value.includes(s.id);
					const last = on && shown.value.length === 1;
					return (
						<button
							key={s.id}
							type="button"
							class="ui-cashflow__toggle"
							data-series={s.tone}
							aria-pressed={on ? "true" : "false"}
							aria-disabled={last ? "true" : undefined}
							title={last ? "At least one series stays shown" : undefined}
							onClick={() => toggle(s.id)}
						>
							<span
								class="ui-cashflow__mark"
								data-series={s.tone}
								data-mark={s.mark}
								data-dash={s.dash ? "true" : undefined}
								aria-hidden="true"
							/>
							<span class="ui-cashflow__toggle-name">{s.short}</span>
							<span class="ui-cashflow__toggle-figure">{total(s)}</span>
						</button>
					);
				})}
			</div>

			{props.error
				? <p class="ui-cashflow__error" role="alert">{props.error}</p>
				: (
					<AreaChart
						caption={`${props.title ?? "Cash flow"}: money in, money out and net`}
						captionHidden
						labels={points.map((p) => p.label)}
						bucketName={props.bucketName}
						bucketHeader={props.bucketHeader}
						series={series}
						formatValue={(value) => (
							<Signed
								minor={value}
								currency={currency}
								displayCurrency={displayCurrency}
								size="micro"
							/>
						)}
						formatTick={(value) => compactMoney(value, currency, props.locale)}
						readout="tooltip"
						tooltip={tip}
						legend={false}
						yTicks={2}
						empty={
							<span class="ui-cashflow__empty">
								<span class="ui-cashflow__empty-mark" aria-hidden="true">
									<Icon name="analytics" size="sm" />
								</span>
								{props.emptyText ?? "No cash movement in this period"}
							</span>
						}
					/>
				)}
		</section>
	);
}
