import type { ComponentChildren, JSX } from "preact";
import { CashFlowChart, type CashFlowPoint } from "@projective/ui/display";
import { MoneyView } from "@projective/ui/display/money";
import type { ActivityView, MoneyView as Money } from "../types/wallet-types.ts";
import { type FlowPeriod, periodLabel, rangeChoicesFor } from "../core/wallet-model.ts";

/** Props for {@link WalletCashFlow}. */
export interface WalletCashFlowProps {
	/** The chart's id, for an in-page `#cash-flow` link. */
	id?: string;
	/** The window on screen. */
	period: FlowPeriod;
	activity: ActivityView | null;
	/** The currency the page is drawn in, for the frame drawn before the first window lands. */
	display: string;
	loading: boolean;
	error: string | null;
	onRetry: () => void;
	/** A window chosen in the chart's own switch; the host refetches and keeps the address in step. */
	onPeriodChange: (next: FlowPeriod) => void;
	/** Each window's own address, so the switch works before hydration and in a new tab. */
	hrefFor: (period: FlowPeriod) => string;
	/** Beside the heading: the overview's "Analytics" link, the analytics page's Download. */
	headerAction?: ComponentChildren;
	/** Before the window switch: the analytics page's flows filter. */
	filter?: ComponentChildren;
}

const BUCKET_HEADER: Readonly<Record<ActivityView["grain"], string>> = {
	day: "Day",
	week: "Week",
	month: "Month",
};

/** A signed total: a net below zero prints its true minus, never a hyphen. */
function Net({ value }: { value: Money }): JSX.Element {
	return value.minor < 0
		? <MoneyView minor={-value.minor} currency={value.currency} size="body" sign="−" />
		: <MoneyView value={value} size="body" hideOrigin />;
}

/** The window's server totals, as the series toggles carry them. */
function totalsOf(a: ActivityView): Record<"in" | "out" | "net", ComponentChildren> {
	return {
		in: (
			<MoneyView
				value={a.totalIn}
				size="body"
				sign={a.totalIn.minor > 0 ? "+" : undefined}
				tone={a.totalIn.minor > 0 ? "credit" : "default"}
				hideOrigin
			/>
		),
		out: (
			<MoneyView
				value={a.totalOut}
				size="body"
				sign={a.totalOut.minor > 0 ? "−" : undefined}
				hideOrigin
			/>
		),
		net: <Net value={a.net} />,
	};
}

function pointsOf(a: ActivityView | null): CashFlowPoint[] {
	return (a?.flow ?? []).map((p) => ({
		label: p.label,
		inMinor: p.inMinor,
		outMinor: p.outMinor,
		netMinor: p.netMinor,
	}));
}

/**
 * The wallet's cash flow (Decision #681): the shared `CashFlowChart` fed the window's server-summed
 * buckets and totals, with the 7D · 1M · 3M · 1Y · All switch in its own header — the one window
 * control on the Overview and the Analytics page. In, Out and Net are the chart's series toggles, all
 * three on; every figure is pinned to the currency the server drew the window in, so the chart never
 * converts again. A window that could not be read says so in place of the plot, with a retry.
 */
export function WalletCashFlow(props: WalletCashFlowProps): JSX.Element {
	const a = props.activity;
	const currency = a?.totalIn.currency ?? props.display;
	const grain = a?.grain ?? "day";
	const periods = rangeChoicesFor(props.period).map((p) => ({
		key: p,
		label: periodLabel(p),
		href: props.hrefFor(p),
	}));
	return (
		<CashFlowChart
			id={props.id}
			class="wlt-cashflow"
			points={pointsOf(a)}
			currency={currency}
			displayCurrency={currency}
			totals={a ? totalsOf(a) : undefined}
			periods={periods}
			period={props.period}
			onPeriodChange={(key) => props.onPeriodChange(key as FlowPeriod)}
			headerAction={props.headerAction}
			filter={props.filter}
			defaultSeries={["in", "out", "net"]}
			bucketName={(label) => grain === "week" ? `Week from ${label}` : label}
			bucketHeader={BUCKET_HEADER[grain]}
			loading={props.loading}
			emptyText="No cash movement in this window"
			error={props.error
				? (
					<>
						{props.error}{" "}
						<button
							type="button"
							class="wlt-textlink wlt-textlink--button"
							disabled={props.loading}
							onClick={props.onRetry}
						>
							Try again
						</button>
					</>
				)
				: undefined}
		/>
	);
}
