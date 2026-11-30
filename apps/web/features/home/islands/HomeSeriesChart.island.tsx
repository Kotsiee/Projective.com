import { AreaChart, MoneyView } from "@projective/ui/display";
import { compactMoney } from "@ui/display/charts/geometry.ts";

/**
 * HomeSeriesChart — a 30-day money series on `@projective/ui`'s `AreaChart` (Analytics: a seller's
 * money in, a buyer's money out). An island because the chart reads the pointer and the keyboard.
 * Every value is a `MoneyView` and every tick `compactMoney`; the chart is `sensitive`, so screen
 * sharing masks its figures (DESIGN_SYSTEM §B.14).
 */

export interface HomeSeriesChartProps {
	/** What the chart shows, for its caption and its table. */
	caption: string;
	/** The series' name ("Money in", "Spend"). */
	seriesLabel: string;
	/** One `YYYY-MM-DD` per day, oldest first. */
	dates: string[];
	/** Minor units per day, aligned with {@link dates}. */
	values: number[];
	currency: string;
	locale: string;
	/** What the chart says when every day is empty. */
	empty: string;
}

export default function HomeSeriesChart(props: HomeSeriesChartProps) {
	const labels = props.dates.map((date) => {
		const at = new Date(`${date}T12:00:00Z`);
		return Number.isNaN(at.getTime())
			? date
			: new Intl.DateTimeFormat(props.locale, { day: "numeric", month: "short", timeZone: "UTC" })
				.format(at);
	});
	return (
		<AreaChart
			class="home-chart__area"
			caption={props.caption}
			captionHidden
			labels={labels}
			bucketHeader="Day"
			series={[{ id: "series", label: props.seriesLabel, values: props.values }]}
			formatValue={(value) => (
				<MoneyView
					minor={value}
					currency={props.currency}
					displayCurrency={props.currency}
					size="micro"
				/>
			)}
			formatTick={(value) => compactMoney(value, props.currency, props.locale)}
			hint="Use the arrow keys to read each day"
			empty={props.values.some((v) => v !== 0) ? undefined : props.empty}
		/>
	);
}
