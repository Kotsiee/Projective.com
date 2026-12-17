import type { JSX } from "preact";
// The operator pages share one sheet of section and heading rules.
import "../styles/ledger-health.css";
import type { PromotionReport as Report } from "@projective/types/catalogue";
import { type DataColumn, DataTable, MetaLine } from "@projective/ui/display";
import { MoneyView } from "@projective/ui/display/money";
import { Button } from "@projective/ui/fields";
import {
	ALLOCATION_LABEL,
	nicheLabel,
	OUTCOME_LABEL,
	REPORT_WINDOWS,
	type ReportWindow,
	share,
	slotFill,
	STATE_LABEL,
	switchLines,
	TIER_LABEL,
	UNCOUNTED_LABEL,
} from "../core/promotion-report.ts";

/** Props for {@link PromotionReport}. */
export interface PromotionReportProps {
	report: Report;
	days: ReportWindow;
}

// #region Columns
const count = (n: number) => n.toLocaleString("en-GB", { maximumFractionDigits: 1 });

const name = <T,>(header: string, value: (row: T) => string): DataColumn<T> => ({
	id: "name",
	header,
	type: "text",
	fill: true,
	minWidth: 176,
	value,
});

const figure = <T,>(
	id: string,
	header: string,
	value: (row: T) => string,
	priority?: number,
): DataColumn<T> => ({
	id,
	header,
	type: "custom",
	align: "end",
	width: 112,
	priority,
	render: (row) => <span class="ui-dt__num">{value(row)}</span>,
});

const TIER_COLUMNS: readonly DataColumn<Report["tiers"][number]>[] = [
	name("Why it was shown", (r) => TIER_LABEL[r.tier]),
	figure("views", "Views", (r) => count(r.views)),
	figure("clicks", "Clicks", (r) => count(r.clicks)),
	figure("rate", "Click rate", (r) => share(r.clicks, r.views)),
	figure("hides", "Hidden", (r) => count(r.hides), 1),
	figure("orders", "Sales", (r) => count(r.orders), 2),
	figure(
		"similarity",
		"Closeness",
		(r) => r.similarity === null ? "—" : r.similarity.toFixed(2),
		3,
	),
];

const UNCOUNTED_COLUMNS: readonly DataColumn<Report["uncounted"][number]>[] = [
	name("Why it didn't count", (r) => UNCOUNTED_LABEL[r.reason]),
	figure("clicks", "Clicks", (r) => count(r.clicks)),
];

const FLIGHT_COLUMNS: readonly DataColumn<Report["flights"][number]>[] = [
	name("Paid for by", (r) => ALLOCATION_LABEL[r.allocation]),
	{ id: "state", header: "State", type: "text", width: 136, value: (r) => STATE_LABEL[r.state] },
	figure("flights", "Promotions", (r) => count(r.flights)),
	figure("delivered", "Clicks given", (r) => count(r.delivered)),
];

const NICHE_COLUMNS: readonly DataColumn<Report["niches"][number]>[] = [
	name("Where", (r) => nicheLabel(r.niche)),
	figure("slots", "Slots", (r) => count(r.slots)),
	figure("filled", "Filled", (r) => share(r.filled, r.slots)),
	figure("live", "Running", (r) => count(r.live), 1),
	figure("queued", "Waiting", (r) => count(r.queued), 1),
	{
		id: "price",
		header: "Click price",
		type: "custom",
		align: "end",
		width: 112,
		priority: 2,
		render: (r) => <MoneyView minor={r.price_cents} currency="GBP" size="micro" exact />,
	},
];
// #endregion

/**
 * PromotionReport — the operator's read-only page on promoted listings (Decision #770): how many slots were
 * filled, what people did with them, which clicks did not count and why, and where there is room for more.
 * Counts only; no person and no listing is named.
 */
export default function PromotionReport({ report, days }: PromotionReportProps): JSX.Element {
	const { offered, filled } = slotFill(report.slots);
	const total = report.slots.reduce((sum, row) => sum + row.slots, 0);
	const slotColumns: readonly DataColumn<Report["slots"][number]>[] = [
		name("What happened", (r) => OUTCOME_LABEL[r.outcome]),
		figure("slots", "Slots", (r) => count(r.slots)),
		figure("share", "Share", (r) => share(r.slots, total)),
	];

	return (
		<div class="ledger">
			<header class="ledger__head">
				<h1 class="ledger__title">Promotions</h1>
				<p class="ledger__lede">
					{offered === 0
						? `No slot could have held a promotion in the last ${days} days.`
						: `${count(filled)} of ${count(offered)} slots filled (${
							share(filled, offered)
						}) in the last ${days} days.`}
				</p>
				<MetaLine
					items={switchLines(report).map(({ label, on }) => `${label}: ${on ? "on" : "off"}`)}
				/>
				<nav class="ledger__periods" aria-label="Period">
					{REPORT_WINDOWS.map((window) => (
						<Button
							key={window}
							href={`/admin/promotions?days=${window}`}
							label={`${window} days`}
							severity={window === days ? "primary" : "secondary"}
							variant={window === days ? "filled" : "text"}
							size="sm"
							aria-current={window === days ? "page" : undefined}
						/>
					))}
				</nav>
			</header>

			<Section
				id="slots"
				title="Slots"
				lede="One slot for each group of results a person was shown. Pages for under-18s and crawlers are never counted."
				empty="No searches have been counted yet."
				rows={report.slots}
				rowKey={(r) => r.outcome}
				columns={slotColumns}
			/>
			<Section
				id="tiers"
				title="What people did"
				lede="A view is half the card on screen for a second. Clicks by a seller on their own promotion are left out."
				empty="No promotion has been seen yet."
				rows={report.tiers}
				rowKey={(r) => r.tier}
				columns={TIER_COLUMNS}
			/>
			<Section
				id="uncounted"
				title="Clicks that didn't count"
				lede="These never used up a seller's clicks or cost them anything."
				empty="Every click counted."
				rows={report.uncounted}
				rowKey={(r) => r.reason}
				columns={UNCOUNTED_COLUMNS}
			/>
			<Section
				id="flights"
				title="Promotions"
				lede="By what pays for them. Waiting ones start when their category has room."
				empty="Nobody has promoted anything in this period."
				rows={report.flights}
				rowKey={(r) => `${r.allocation} ${r.state}`}
				columns={FLIGHT_COLUMNS}
			/>
			<Section
				id="niches"
				title="Categories"
				lede="Where there is room for more promotions, and this week's price for a click."
				empty="No category has had a slot yet."
				rows={report.niches}
				rowKey={(r) => r.niche}
				columns={NICHE_COLUMNS}
			/>

			<section class="ledger-section" aria-labelledby="promo-report-charged">
				<h2 class="ledger-section__title" id="promo-report-charged">Charged</h2>
				{report.charged.length === 0
					? <p class="ledger-section__empty">Nothing has been charged for clicks in this period.</p>
					: (
						<MetaLine
							items={report.charged.map(({ currency, amount_cents }) => ({
								text: currency,
								tabular: true,
								node: <MoneyView minor={amount_cents} currency={currency} size="micro" exact />,
							}))}
						/>
					)}
			</section>
		</div>
	);
}

function Section<T>(
	{ id, title, lede, empty, rows, rowKey, columns }: {
		id: string;
		title: string;
		lede: string;
		empty: string;
		rows: T[];
		rowKey: (row: T) => string;
		columns: readonly DataColumn<T>[];
	},
): JSX.Element {
	const titleId = `promo-report-${id}`;
	return (
		<section class="ledger-section" aria-labelledby={titleId}>
			<h2 class="ledger-section__title" id={titleId}>{title}</h2>
			<p class="ledger-section__lede">{lede}</p>
			{rows.length === 0 ? <p class="ledger-section__empty">{empty}</p> : (
				<DataTable
					rows={rows}
					rowKey={rowKey}
					columns={columns}
					aria-label={title}
					virtualize={false}
					columnChooser={false}
					reorderable={false}
				/>
			)}
		</section>
	);
}
