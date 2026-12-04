import { useSignal } from "@preact/signals";
import type { HomeReachPoint } from "@projective/types/home";
import { AreaChart, type AreaChartSeries } from "@projective/ui/display";
import { SelectButton } from "@projective/ui/fields";

/**
 * HomeReachChart — profile reach over the last 30 days (Decision #680): distinct signed-in viewers per
 * day, with the returning ones among them. An island because the audience switch and the crosshair are
 * interactive. "All" draws every viewer as the teal area with the returning ones as a line over it;
 * "Returning" draws only them. The figures are counts of people, aggregated server-side behind a
 * floor of three, so no lone visit can be read back — the server sends no series below it.
 *
 * "Hiring now" (viewers with an open brief) is not measured yet, so it is not offered as a choice: a
 * control that renders must do something (§B gate 11). The tile says so in words instead.
 */

/** Props for {@link HomeReachChart}. */
export interface HomeReachChartProps {
	series: HomeReachPoint[];
	locale: string;
}

type Audience = "all" | "returning";

const AUDIENCES = [
	{ label: "All", value: "all" },
	{ label: "Returning", value: "returning" },
];

export default function HomeReachChart(props: HomeReachChartProps) {
	const audience = useSignal<Audience>("all");
	const day = new Intl.DateTimeFormat(props.locale, {
		day: "numeric",
		month: "short",
		timeZone: "UTC",
	});
	const full = new Intl.DateTimeFormat(props.locale, {
		weekday: "short",
		day: "numeric",
		month: "short",
		timeZone: "UTC",
	});
	const at = (date: string) => new Date(`${date}T12:00:00Z`);
	const viewers: AreaChartSeries = {
		id: "viewers",
		label: "Viewers",
		values: props.series.map((p) => p.viewers),
		mark: "area",
		tone: 1,
	};
	const returning: AreaChartSeries = {
		id: "returning",
		label: "Returning viewers",
		shortLabel: "Returning",
		values: props.series.map((p) => p.returning),
		mark: audience.value === "all" ? "line" : "area",
		tone: 2,
	};
	const count = (n: number) => (n === 1 ? "1 person" : `${n} people`);
	return (
		<div class="home-reach">
			<SelectButton
				class="home-reach__audience"
				size="sm"
				aria-label="Viewers shown"
				options={AUDIENCES}
				value={audience.value}
				onValueChange={(next) => {
					if (next === "all" || next === "returning") audience.value = next;
				}}
			/>
			<AreaChart
				class="home-reach__chart"
				caption="Profile viewers per day over the last 30 days"
				captionHidden
				labels={props.series.map((p) => day.format(at(p.date)))}
				bucketName={(_, i) => (props.series[i] ? full.format(at(props.series[i].date)) : "")}
				bucketHeader="Day"
				series={audience.value === "all" ? [viewers, returning] : [returning]}
				formatValue={(value) => count(value)}
				formatTick={(value) => String(Math.round(value))}
				readout="tooltip"
				legend={audience.value === "all"}
				yTicks={2}
				empty="No one viewed your profile in these 30 days"
			/>
		</div>
	);
}
