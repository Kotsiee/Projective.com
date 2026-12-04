import type { HomeFlowPoint } from "@projective/types/home";
import { CashFlowChart, type CashFlowSeriesId, MoneyView } from "@projective/ui/display";

/**
 * HomeMoneyChart — the Analytics tab's money chart (Decision #680): the shared `CashFlowChart` Home
 * and the Wallet draw, fed the wallet's own `finance.ledger_flow` window. An island because the
 * chart's toggles and crosshair are interactive. The period switch is links (`?range=`), so the server
 * answers each window and the address is the state (ROUTING.md); it works before hydration.
 *
 * Totals cross the island boundary as minor units and are drawn here as `MoneyView`s pinned to the
 * window's currency, so screen sharing masks them like every other figure.
 */

/** One window of the switch. */
export interface HomeMoneyChartPeriod {
	key: string;
	label: string;
	href: string;
}

/** Props for {@link HomeMoneyChart}. */
export interface HomeMoneyChartProps {
	title: string;
	points: HomeFlowPoint[];
	currency: string;
	/** The window's totals as the server summed them (per currency, converted once). */
	totals: { in: number; out: number; net: number };
	periods: HomeMoneyChartPeriod[];
	period: string;
	/** The series shown at first. */
	defaultSeries?: CashFlowSeriesId[];
	emptyText: string;
	locale: string;
}

export default function HomeMoneyChart(props: HomeMoneyChartProps) {
	const figure = (minor: number) => (
		<MoneyView
			minor={Math.abs(minor)}
			currency={props.currency}
			displayCurrency={props.currency}
			sign={minor < 0 ? "−" : null}
		/>
	);
	return (
		<CashFlowChart
			id="home-money"
			title={props.title}
			points={props.points.map((p) => ({
				label: p.label,
				inMinor: p.inCents,
				outMinor: p.outCents,
				netMinor: p.netCents,
			}))}
			bucketName={(_, i) => props.points[i]?.name ?? props.points[i]?.label ?? ""}
			currency={props.currency}
			displayCurrency={props.currency}
			totals={{
				in: figure(props.totals.in),
				out: figure(props.totals.out),
				net: figure(props.totals.net),
			}}
			periods={props.periods}
			period={props.period}
			defaultSeries={props.defaultSeries}
			emptyText={props.emptyText}
			locale={props.locale}
		/>
	);
}
