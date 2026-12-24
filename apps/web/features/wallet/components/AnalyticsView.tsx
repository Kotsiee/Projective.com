import type { ComponentChildren, JSX } from "preact";
import { useSignal } from "@preact/signals";
import { Dialog, InlineNotice, Skeleton, SkeletonRegion } from "@projective/ui/feedback";
import { Select, SelectButton } from "@projective/ui/fields";
import { useIsMobile } from "@projective/ui/hooks";
import { MoneyNote, MoneyView } from "@projective/ui/display/money";
import { styleVars } from "@ui/core/style.ts";
import { displayLocale, timeAxis } from "@projective/ui/display";
import type { WalletFlowFilter } from "@projective/types/finance";
import type {
	ActivityView,
	KindSlice,
	MoneyAggregate,
	MoneyView as Money,
	ProjectAllocation,
	ReleaseItem,
} from "../types/wallet-types.ts";
import {
	type FlowPeriod,
	hasTrend,
	isElsewhere,
	ledgerKindLabel,
	periodPhrase,
} from "../core/wallet-model.ts";
import { FlowAreaChart } from "./FlowAreaChart.tsx";
import { CashFlowSkeleton, WalletCashFlow } from "./CashFlow.tsx";
import { DownloadButton } from "./WalletTools.tsx";
import { ExpandButton } from "./WalletExpand.tsx";
import { PhLine, PhMoney } from "./WalletSkeletons.tsx";

/** Props for {@link AnalyticsView}. */
export interface AnalyticsViewProps {
	/** The window on screen; the cash-flow chart's own switch picks it. */
	period: FlowPeriod;
	/** Each window's own address, for the switch's links. */
	hrefFor: (period: FlowPeriod) => string;
	onPeriodChange: (next: FlowPeriod) => void;
	/** Which lines the window's movements are summed over (`?source=`). */
	flows: WalletFlowFilter;
	onFlowsChange: (next: WalletFlowFilter) => void;
	activity: ActivityView | null;
	/** The currency the page is drawn in. */
	display: string;
	loading: boolean;
	error: string | null;
	onRetry: () => void;
	/** Saves every line of the window as CSV; resolves to a refusal's words, or `null`. */
	onDownload: () => Promise<string | null>;
	/** Whether the island has hydrated; relative dates are drawn against the browser's clock once known. */
	mounted: boolean;
	/**
	 * What stands in the wallet now, for the two KPIs a window does not sum: escrow held, and money
	 * still clearing. The server's own window figures win where it sends them.
	 */
	standing: { locked: Money; pending: Money };
}

/** The charts the page draws, each with an inspector of its own. */
type Chart = "flow" | "kinds" | "releases" | "projects";

const CHART_TITLE: Readonly<Record<Chart, string>> = {
	flow: "Cash flow",
	kinds: "By category",
	releases: "Release schedule",
	projects: "Top projects by allocation",
};

const FLOW_OPTIONS: { label: string; value: WalletFlowFilter }[] = [
	{ label: "All flows", value: "all" },
	{ label: "Escrow only", value: "escrow" },
	{ label: "Direct sales", value: "direct" },
];

/** A share in basis points as the whole percent a reader compares, with `<1%` for a sliver. */
function percentOf(shareBp: number): string {
	if (shareBp <= 0) return "0%";
	if (shareBp < 100) return "<1%";
	return `${Math.round(shareBp / 100)}%`;
}

function capitalise(phrase: string): string {
	const text = phrase.replace(/^the /, "");
	return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Whether a chart has anything to inspect. */
function hasData(chart: Chart, a: ActivityView): boolean {
	if (chart === "flow") return hasTrend(a.flow);
	if (chart === "kinds") return a.byKind.length > 0;
	if (chart === "releases") return a.releases.length > 0;
	return a.topProjects.length > 0;
}

/**
 * One tile of the board: a heading in the section-header register, the chart's tier-5 Expand at the
 * head's end where there is something to expand (Decision #337, ruling E3 FA (h)), and the content.
 */
function Tile(
	props: {
		id: string;
		title: string;
		onInspect?: () => void;
		children: ComponentChildren;
	},
): JSX.Element {
	return (
		<section class="wlt-tile wlt-section" aria-labelledby={props.id}>
			<header class="wlt-section__head">
				<h2 id={props.id} class="wlt-section__title">{props.title}</h2>
				{props.onInspect && (
					<span class="wlt-section__tools">
						<ExpandButton what={props.title.toLowerCase()} onExpand={props.onInspect} />
					</span>
				)}
			</header>
			{props.children}
		</section>
	);
}

// #region KPI strip
/** A total as the server sends it: an aggregate carries its estimate marks, a plain figure none. */
type Total = Money & Partial<Pick<MoneyAggregate, "estimated" | "asOf" | "stale" | "excluded">>;

interface Kpi {
	key: string;
	label: string;
	value: Total;
	sign?: "+" | "−";
	hint: string;
}

/**
 * The five figures across the top (Decision #681): what moved in the window — In, Out, Net, narrowed by
 * the flows filter — and what stands now, read whole: escrow held, and the clearances still to land.
 */
function kpisOf(a: ActivityView, standing: AnalyticsViewProps["standing"]): Kpi[] {
	return [
		{
			key: "in",
			label: "In",
			value: a.totalIn,
			sign: a.totalIn.minor > 0 ? "+" : undefined,
			hint: "Everything credited in the window",
		},
		{
			key: "out",
			label: "Out",
			value: a.totalOut,
			sign: a.totalOut.minor > 0 ? "−" : undefined,
			hint: "Everything debited in the window",
		},
		{ key: "net", label: "Net", value: a.net, hint: "In less out" },
		{
			key: "locked",
			label: "Locked in escrow",
			value: a.lockedCapital ?? standing.locked,
			hint: "Held in escrow on active stages now",
		},
		{
			key: "projected",
			label: "Projected clearances",
			value: a.projectedIncome ?? standing.pending,
			hint: a.projectedIncome
				? "Escrow on your stages, before commission, plus releases still clearing"
				: "Money still clearing into this wallet",
		},
	];
}

/**
 * A signed figure: a negative prints its true minus beside a positive figure, never a hyphen, and keeps
 * the total's estimate marks, so a negative net is marked `≈` exactly as a positive one.
 */
function Signed({ value, size }: { value: Total; size: "key" | "body" }): JSX.Element {
	return value.minor < 0
		? (
			<MoneyView
				minor={-value.minor}
				currency={value.currency}
				marks={value}
				size={size}
				sign="−"
				hideNote
			/>
		)
		: <MoneyView value={value} size={size} hideOrigin hideNote />;
}

/**
 * The strip, its estimate stated once beneath it (`MoneyNote`; each figure keeps its own `≈`).
 * `noted={false}` where a note further down the same panel already speaks for these figures.
 */
function KpiStrip({ kpis, noted = true }: { kpis: readonly Kpi[]; noted?: boolean }): JSX.Element {
	return (
		<>
			<dl class="wlt-kpis">
				{kpis.map((kpi) => (
					<div key={kpi.key} class="wlt-kpi" data-kpi={kpi.key}>
						<dt class="wlt-kpi__label">
							{kpi.label}
							<span class="ui-visually-hidden">. {kpi.hint}</span>
						</dt>
						<dd class="wlt-kpi__value">
							{kpi.key === "net" ? <Signed value={kpi.value} size="key" /> : (
								<MoneyView
									value={kpi.value}
									size="key"
									sign={kpi.sign}
									tone={kpi.key === "in" && kpi.sign ? "credit" : "default"}
									hideOrigin
									hideNote
								/>
							)}
						</dd>
					</div>
				))}
			</dl>
			{noted && <MoneyNote values={kpis.map((kpi) => kpi.value)} size="xs" />}
		</>
	);
}
// #endregion

// #region Category volume
/** The category bars, their estimate stated once beneath them unless `noted={false}`. */
function KindBreakdown(
	{ slices, phrase, noted = true }: {
		slices: readonly KindSlice[];
		phrase: string;
		noted?: boolean;
	},
): JSX.Element {
	if (slices.length === 0) return <p class="wlt-empty">Nothing moved over {phrase}.</p>;
	return (
		<>
			<ul class="wlt-bars">
				{slices.map((slice) => (
					<li key={slice.kind} class="wlt-bars__row">
						<span class="wlt-bars__label">{ledgerKindLabel(slice.kind)}</span>
						<MoneyView
							value={slice.volume}
							size="body"
							hideOrigin
							hideNote
							class="wlt-bars__value"
						/>
						<span class="wlt-bars__track" aria-hidden="true">
							<span
								class="wlt-bars__fill"
								style={styleVars({ "--wlt-share": Math.min(1, slice.shareBp / 10000) })}
							/>
						</span>
						<span class="wlt-bars__meta">
							{percentOf(slice.shareBp)}
							<span class="wlt-dot" aria-hidden="true">·</span>
							{slice.lines} {slice.lines === 1 ? "line" : "lines"}
							{slice.amountIn.minor > 0 && slice.amountOut.minor > 0 && (
								<>
									<span class="wlt-dot" aria-hidden="true">·</span>
									<MoneyView value={slice.amountIn} size="micro" hideOrigin hideNote /> in
								</>
							)}
						</span>
					</li>
				))}
			</ul>
			{noted && (
				<MoneyNote values={slices.flatMap((slice) => [slice.volume, slice.amountIn])} size="xs" />
			)}
		</>
	);
}
// #endregion

// #region Release schedule
const BASIS_NOTE: Readonly<Record<ReleaseItem["basis"], string>> = {
	clearing: "Clearing its 7-day window",
	stage_due: "Projected from the stage's due date",
	awaiting_approval: "Released when the work is approved",
};

/**
 * The schedule's legend: each state present, its word beside its own mark, so the encoding is named
 * and not only coloured (FA D13) — clearing money is the hatched ring, escrow the solid disc. The
 * words are the inspector's state filter's.
 */
const RELEASE_KEY: readonly { state: ReleaseItem["state"]; label: string }[] = [
	{ state: "pending", label: "Clearing" },
	{ state: "locked", label: "In escrow" },
];

function whenOf(item: ReleaseItem, now: number | null, timeZone: string): string {
	if (!item.at) return "No date yet";
	const at = Date.parse(item.at);
	const date = new Date(at).toLocaleDateString(displayLocale.value, {
		day: "numeric",
		month: "short",
		timeZone,
	});
	if (now === null) return date;
	const days = Math.ceil((at - now) / 86_400_000);
	if (days <= 0) return `${date} · now`;
	return `${date} · in ${days} ${days === 1 ? "day" : "days"}`;
}

function ReleaseTimeline(
	{ items, mounted, timeZone }: {
		items: readonly ReleaseItem[];
		mounted: boolean;
		timeZone: string;
	},
): JSX.Element {
	if (items.length === 0) {
		return (
			<p class="wlt-empty">
				Nothing is waiting to clear. Escrow and releases will be scheduled here.
			</p>
		);
	}
	// The axis is measured from the browser's clock, so it is only drawn once the island knows it.
	const now = mounted ? Date.now() : null;
	const axis = now !== null ? timeAxis(items, now, 14, timeZone, displayLocale.value) : null;
	const keys = RELEASE_KEY.filter((k) => items.some((item) => item.state === k.state));
	return (
		<div class="wlt-rel">
			{axis && axis.placed.length > 0 && (
				<div class="wlt-rel__axis" aria-hidden="true">
					<span class="wlt-rel__rule" />
					{axis.ticks.map((tick) => (
						<span
							key={tick.label}
							class="wlt-rel__tick"
							style={styleVars({ "--wlt-x": tick.ratio })}
						>
							{tick.label}
						</span>
					))}
					{axis.placed.map((p) => (
						<span
							key={p.id}
							class="wlt-rel__pip"
							data-state={p.item.state}
							style={styleVars({ "--wlt-x": p.ratio })}
						/>
					))}
				</div>
			)}
			<p class="wlt-rel__legend">
				{keys.map((k) => (
					<span key={k.state} class="wlt-rel__key" data-state={k.state}>
						<span class="wlt-rel__mark" aria-hidden="true" />
						{k.label}
					</span>
				))}
			</p>
			<ol class="wlt-rel__list">
				{items.map((item) => (
					<li key={item.id} class="wlt-rel__row" data-state={item.state}>
						<span class="wlt-rel__mark" aria-hidden="true" />
						<span class="wlt-rel__body">
							{isElsewhere(item.href)
								? <a class="wlt-rel__name ui-hit-line" href={item.href}>{item.label}</a>
								: <span class="wlt-rel__name">{item.label}</span>}
							<span class="wlt-rel__meta">{BASIS_NOTE[item.basis]}</span>
						</span>
						<span class="wlt-rel__trail">
							<MoneyView value={item.amount} size="body" hideOrigin hideNote />
							<span class="wlt-rel__when">{whenOf(item, now, timeZone)}</span>
						</span>
					</li>
				))}
			</ol>
			<MoneyNote values={items.map((item) => item.amount)} size="xs" />
		</div>
	);
}
// #endregion

// #region Top projects
/** Each project's figures, its own capital first. */
function projectFigures(p: ProjectAllocation): Money[] {
	return [p.allocated, p.moved, p.held, p.clearing];
}

/** The project bars, their estimate stated once beneath them unless `noted={false}`. */
function TopProjects(
	{ projects, noted = true }: { projects: readonly ProjectAllocation[]; noted?: boolean },
): JSX.Element {
	if (projects.length === 0) {
		return <p class="wlt-empty">No capital is allocated to a project right now.</p>;
	}
	return (
		<>
			<ul class="wlt-bars">
				{projects.map((p) => (
					<li key={p.id} class="wlt-bars__row">
						{isElsewhere(p.href)
							? (
								<a class="wlt-bars__label wlt-bars__label--link ui-hit-line" href={p.href}>
									{p.name}
								</a>
							)
							: <span class="wlt-bars__label">{p.name}</span>}
						<MoneyView
							value={p.allocated.minor > 0 ? p.allocated : p.moved}
							size="body"
							hideOrigin
							hideNote
							class="wlt-bars__value"
						/>
						<span class="wlt-bars__track" aria-hidden="true">
							<span
								class="wlt-bars__fill"
								style={styleVars({ "--wlt-share": Math.min(1, p.shareBp / 10000) })}
							/>
						</span>
						<span class="wlt-bars__meta">
							{p.allocated.minor > 0
								? (
									<>
										{percentOf(p.shareBp)}
										{p.held.minor > 0 && (
											<>
												<span class="wlt-dot" aria-hidden="true">·</span>
												<MoneyView value={p.held} size="micro" hideOrigin hideNote /> held
											</>
										)}
										{p.clearing.minor > 0 && (
											<>
												<span class="wlt-dot" aria-hidden="true">·</span>
												<MoneyView value={p.clearing} size="micro" hideOrigin hideNote /> clearing
											</>
										)}
									</>
								)
								: <>Moved in this window, nothing held</>}
						</span>
					</li>
				))}
			</ul>
			{noted && <MoneyNote values={projects.flatMap(projectFigures)} size="xs" />}
		</>
	);
}
// #endregion

// #region Placeholders
/** The strip's cells — the five {@link kpisOf} draws. */
const KPI_COUNT = 5;
/** Placeholder rows per ranked-bars tile and for the release schedule. */
const BAR_ROWS = 4;
const RELEASE_ROWS = 3;

/** Said in a tile whose window could not be read; the retry is the cash flow's own. */
const UNREAD = "Couldn't be loaded. Try again from the cash flow.";

/**
 * The KPI strip with no window on hand: the tile and its five cells, each a label line over a
 * `key`-size figure in `MoneyView`'s own amount element.
 */
function KpiStripSkeleton(): JSX.Element {
	return (
		<SkeletonRegion class="wlt-tile wlt-tile--kpis" label="Loading the summary">
			<div class="wlt-kpis">
				{Array.from({ length: KPI_COUNT }, (_, i) => (
					<div key={i} class="wlt-kpi">
						<span class="wlt-kpi__label">
							<PhLine width={i % 2 ? "48%" : "62%"} />
						</span>
						<span class="wlt-kpi__value">
							<PhMoney size="key" width="4.5em" />
						</span>
					</div>
				))}
			</div>
		</SkeletonRegion>
	);
}

/** Ranked bars with no window on hand: each row's label, figure, track and meta where a row puts them. */
function BarsSkeleton({ label }: { label: string }): JSX.Element {
	return (
		<SkeletonRegion label={label}>
			<ul class="wlt-bars">
				{Array.from({ length: BAR_ROWS }, (_, i) => (
					<li key={i} class="wlt-bars__row">
						<span class="wlt-bars__label">
							<PhLine width={i % 2 ? "46%" : "64%"} />
						</span>
						<PhMoney size="body" width="4em" class="wlt-bars__value" />
						<span class="wlt-bars__track">
							<Skeleton
								animation="shimmer"
								height="100%"
								radius="var(--radius-full)"
							/>
						</span>
						<span class="wlt-bars__meta">
							<PhLine width="9em" />
						</span>
					</li>
				))}
			</ul>
		</SkeletonRegion>
	);
}

/**
 * The release schedule with no window on hand: the axis's rule, then rows of the state pip, the
 * name and its basis, and the figure over its date.
 */
function ReleaseSkeleton(): JSX.Element {
	return (
		<SkeletonRegion label="Loading the release schedule">
			<div class="wlt-rel">
				<div class="wlt-rel__axis">
					<span class="wlt-rel__rule" />
				</div>
				<ol class="wlt-rel__list">
					{Array.from({ length: RELEASE_ROWS }, (_, i) => (
						<li key={i} class="wlt-rel__row">
							<Skeleton
								shape="circle"
								animation="shimmer"
								width="var(--pip-dot)"
								height="var(--pip-dot)"
							/>
							<span class="wlt-rel__body">
								<span class="wlt-rel__name">
									<PhLine width={i % 2 ? "52%" : "68%"} />
								</span>
								<span class="wlt-rel__meta">
									<PhLine width="72%" />
								</span>
							</span>
							<span class="wlt-rel__trail">
								<PhMoney size="body" width="4em" />
								<span class="wlt-rel__when">
									<PhLine width="6em" />
								</span>
							</span>
						</li>
					))}
				</ol>
			</div>
		</SkeletonRegion>
	);
}

/** A board tile still on its way: the real tile and head, its title as text (it is known), no ids. */
function TileSkeleton(
	{ title, children }: { title: string; children: ComponentChildren },
): JSX.Element {
	return (
		<section class="wlt-tile wlt-section">
			<header class="wlt-section__head">
				<h2 class="wlt-section__title">{title}</h2>
			</header>
			{children}
		</section>
	);
}

/**
 * `/wallet/analytics` while its sheet is on the way (a swap's placeholder, Decision #704): the board
 * with every tile in place — the KPI strip, the cash flow with its three head controls (flows, window,
 * Download), then each chart tile under its real title over its own placeholder — so the answer lands
 * without moving a tile.
 */
export function AnalyticsBoardSkeleton(): JSX.Element {
	return (
		<div class="wlt-board wlt-an">
			<KpiStripSkeleton />
			<div class="wlt-board__row wlt-board__row--wide">
				<div class="wlt-tile wlt-tile--chart">
					<CashFlowSkeleton tools={3} />
				</div>
				<TileSkeleton title={CHART_TITLE.kinds}>
					<BarsSkeleton label="Loading the category volume" />
				</TileSkeleton>
			</div>
			<div class="wlt-board__row">
				<TileSkeleton title={CHART_TITLE.releases}>
					<ReleaseSkeleton />
				</TileSkeleton>
				<TileSkeleton title={CHART_TITLE.projects}>
					<BarsSkeleton label="Loading the top projects" />
				</TileSkeleton>
			</div>
		</div>
	);
}
// #endregion

// #region Inspector
const SERIES_OPTIONS = [
	{ label: "Money in", value: "in" },
	{ label: "Money out", value: "out" },
	{ label: "Net", value: "net" },
];

const ORDER_OPTIONS = [
	{ label: "Largest first", value: "size" },
	{ label: "A–Z", value: "name" },
];

const STATE_OPTIONS = [
	{ label: "All", value: "all" },
	{ label: "Clearing", value: "pending" },
	{ label: "In escrow", value: "locked" },
];

/**
 * One table of the inspector's side panel — every figure the server's own — and, given `notes`, the
 * estimate of the figures the whole inspector shows, stated once beneath it.
 */
function FactTable(
	{ caption, head, rows, notes }: {
		caption: string;
		head: readonly string[];
		rows: readonly { key: string; cells: readonly ComponentChildren[] }[];
		notes?: readonly Money[];
	},
): JSX.Element {
	return (
		<>
			<table class="wlt-inspect__table">
				<caption class="wlt-inspect__caption">{caption}</caption>
				<thead>
					<tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr>
				</thead>
				<tbody>
					{rows.map((row) => (
						<tr key={row.key}>
							{row.cells.map((cell, i) =>
								i === 0 ? <th key={i} scope="row">{cell}</th> : <td key={i}>{cell}</td>
							)}
						</tr>
					))}
				</tbody>
			</table>
			{notes && <MoneyNote values={notes} size="xs" />}
		</>
	);
}

function money(value: Money): JSX.Element {
	return <MoneyView value={value} size="micro" hideOrigin hideNote />;
}

/**
 * A bucket's figure, in its total's currency and carrying the total's estimate marks (a bucket is a
 * slice of the same sum; a zero is exact in any currency, so it carries none); a negative net prints
 * its true minus.
 */
function minor(amount: number, total: Total): JSX.Element {
	return (
		<MoneyView
			minor={Math.abs(amount)}
			currency={total.currency}
			marks={amount === 0 ? null : total}
			size="micro"
			sign={amount < 0 ? "−" : null}
			hideNote
		/>
	);
}

/**
 * One chart, inspected: the media and document inspectors' split — the chart drawn large on the left,
 * its figures and the controls that re-cut it on the right. The controls only re-draw what the server
 * already sent (which series, which order, which releases); nothing is recomputed. Remounted per
 * opening (`key`), so every inspection starts on the chart as the page shows it.
 */
function ChartInspector(
	{ chart, activity: a, kpis, phrase, mounted }: {
		chart: Chart;
		activity: ActivityView;
		kpis: readonly Kpi[];
		phrase: string;
		mounted: boolean;
	},
): JSX.Element {
	const series = useSignal<string[]>(SERIES_OPTIONS.map((o) => o.value));
	const order = useSignal("size");
	const state = useSignal("all");
	const byName = order.value === "name";

	let stage: JSX.Element;
	let lens: JSX.Element;
	let facts: JSX.Element;

	if (chart === "flow") {
		stage = series.value.length > 0
			? (
				<FlowAreaChart
					points={a.flow}
					currency={a.totalIn.currency}
					phrase={phrase}
					spans={a.grain !== "day"}
					show={series.value}
				/>
			)
			: <p class="wlt-empty">Choose at least one series to draw.</p>;
		lens = <SelectButton multiple aria-label="Series" options={SERIES_OPTIONS} value={series} />;
		facts = (
			<>
				<KpiStrip kpis={kpis} noted={false} />
				<FactTable
					caption={`Each ${a.grain} money moved`}
					head={["From", "In", "Out", "Net"]}
					rows={a.flow.filter((p) => p.inMinor > 0 || p.outMinor > 0).map((p) => ({
						key: p.start,
						cells: [
							p.label,
							minor(p.inMinor, a.totalIn),
							minor(p.outMinor, a.totalOut),
							minor(p.netMinor, a.net),
						],
					}))}
					notes={kpis.map((kpi) => kpi.value)}
				/>
			</>
		);
	} else if (chart === "kinds") {
		const slices = byName
			? [...a.byKind].sort((x, y) => ledgerKindLabel(x.kind).localeCompare(ledgerKindLabel(y.kind)))
			: a.byKind;
		stage = <KindBreakdown slices={slices} phrase={phrase} noted={false} />;
		lens = <SelectButton aria-label="Order" options={ORDER_OPTIONS} value={order} />;
		facts = (
			<FactTable
				caption="Each category, both ways"
				head={["Category", "In", "Out", "Lines"]}
				rows={slices.map((s) => ({
					key: s.kind,
					cells: [ledgerKindLabel(s.kind), money(s.amountIn), money(s.amountOut), s.lines],
				}))}
				notes={slices.flatMap((s) => [s.volume, s.amountIn, s.amountOut])}
			/>
		);
	} else if (chart === "releases") {
		const items = state.value === "all"
			? a.releases
			: a.releases.filter((r) => r.state === state.value);
		stage = items.length > 0
			? <ReleaseTimeline items={items} mounted={mounted} timeZone={a.timezone} />
			: <p class="wlt-empty">Nothing in this state is waiting to clear.</p>;
		lens = <SelectButton aria-label="Show" options={STATE_OPTIONS} value={state} />;
		facts = (
			<FactTable
				caption="Why each release is dated"
				head={["Basis", "Releases"]}
				rows={(Object.keys(BASIS_NOTE) as ReleaseItem["basis"][])
					.map((basis) => ({ basis, count: items.filter((r) => r.basis === basis).length }))
					.filter((row) => row.count > 0)
					.map((row) => ({ key: row.basis, cells: [BASIS_NOTE[row.basis], row.count] }))}
			/>
		);
	} else {
		const projects = byName
			? [...a.topProjects].sort((x, y) => x.name.localeCompare(y.name))
			: a.topProjects;
		stage = <TopProjects projects={projects} noted={false} />;
		lens = <SelectButton aria-label="Order" options={ORDER_OPTIONS} value={order} />;
		facts = (
			<FactTable
				caption="Where each project's money stands"
				head={["Project", "Held", "Clearing", "Moved"]}
				rows={projects.map((p) => ({
					key: p.id,
					cells: [p.name, money(p.held), money(p.clearing), money(p.moved)],
				}))}
				notes={projects.flatMap(projectFigures)}
			/>
		);
	}

	return (
		<div class="wlt-inspect">
			<div class="wlt-inspect__stage">{stage}</div>
			<aside class="wlt-inspect__aside" aria-label={`${CHART_TITLE[chart]} details`}>
				<p class="wlt-inspect__window">{capitalise(phrase)}</p>
				<div class="wlt-inspect__lens">{lens}</div>
				{facts}
			</aside>
		</div>
	);
}
// #endregion

/**
 * `/wallet/analytics` on the asymmetric board (Decision #681, DESIGN_SYSTEM §B.4): the five KPIs across
 * the top; the cash flow (1.65fr) beside the category volume (1fr); the release schedule beside the top
 * projects (1fr · 1fr). The cash-flow tile's own header carries everything that re-cuts the page — the
 * flows filter (All flows · Escrow only · Direct sales), the window switch and Download — so no toolbar
 * or footer band repeats them.
 *
 * Every figure is the server's; the charts are the same figures drawn, each with a readable twin, and
 * every chart with something to show opens in an inspector ({@link ChartInspector}).
 */
export function AnalyticsView(props: AnalyticsViewProps): JSX.Element {
	const a = props.activity;
	const phrase = periodPhrase(props.period);
	const mobile = useIsMobile();
	const inspecting = useSignal(false);
	const chart = useSignal<Chart>("flow");
	const opened = useSignal(0);
	const downloadError = useSignal<string | null>(null);
	const kpis = a ? kpisOf(a, props.standing) : null;
	const inspect = (c: Chart) =>
		a && hasData(c, a)
			? () => {
				chart.value = c;
				opened.value += 1;
				inspecting.value = true;
			}
			: undefined;
	const inspectFlow = inspect("flow");

	return (
		<div
			class="wlt-board wlt-an"
			aria-busy={props.loading ? "true" : "false"}
			data-loading={props.loading ? "true" : undefined}
		>
			{kpis
				? (
					<section class="wlt-tile wlt-tile--kpis" aria-labelledby="wlt-an-kpis">
						<h2 id="wlt-an-kpis" class="ui-visually-hidden">Summary, {capitalise(phrase)}</h2>
						<KpiStrip kpis={kpis} />
					</section>
				)
				: props.loading && <KpiStripSkeleton />}

			<div class="wlt-board__row wlt-board__row--wide">
				<div class="wlt-tile wlt-tile--chart">
					<WalletCashFlow
						id="wlt-an-flow"
						period={props.period}
						activity={a}
						display={props.display}
						loading={props.loading}
						error={props.error}
						onRetry={props.onRetry}
						onPeriodChange={props.onPeriodChange}
						hrefFor={props.hrefFor}
						filter={
							<Select
								class="ui-field--bare wlt-an__flows"
								size="sm"
								aria-label="Flows"
								options={FLOW_OPTIONS}
								value={props.flows}
								onValueChange={(next) => {
									if (next && next !== props.flows) props.onFlowsChange(next as WalletFlowFilter);
								}}
							/>
						}
						headerAction={
							<span class="wlt-section__tools">
								<DownloadButton
									disabled={!a || props.loading}
									onDownload={props.onDownload}
									onFailed={(message) => (downloadError.value = message)}
								/>
								{inspectFlow && (
									<ExpandButton what={CHART_TITLE.flow.toLowerCase()} onExpand={inspectFlow} />
								)}
							</span>
						}
					/>
					{downloadError.value && (
						<InlineNotice
							text={downloadError.value}
							align="start"
							class="wlt-notice"
						/>
					)}
				</div>
				<Tile id="wlt-an-kinds" title={CHART_TITLE.kinds} onInspect={inspect("kinds")}>
					{a
						? <KindBreakdown slices={a.byKind} phrase={phrase} />
						: props.loading
						? <BarsSkeleton label="Loading the category volume" />
						: <p class="wlt-empty">{UNREAD}</p>}
				</Tile>
			</div>

			<div class="wlt-board__row">
				<Tile
					id="wlt-an-releases"
					title={CHART_TITLE.releases}
					onInspect={inspect("releases")}
				>
					{a
						? <ReleaseTimeline items={a.releases} mounted={props.mounted} timeZone={a.timezone} />
						: props.loading
						? <ReleaseSkeleton />
						: <p class="wlt-empty">{UNREAD}</p>}
				</Tile>
				<Tile id="wlt-an-projects" title={CHART_TITLE.projects} onInspect={inspect("projects")}>
					{a
						? <TopProjects projects={a.topProjects} />
						: props.loading
						? <BarsSkeleton label="Loading the top projects" />
						: <p class="wlt-empty">{UNREAD}</p>}
				</Tile>
			</div>

			{a && kpis && (
				<Dialog
					visible={inspecting}
					header={CHART_TITLE[chart.value]}
					position={mobile ? "bottom" : "center"}
					width="var(--overlay-w-xl)"
					class="wlt-inspect-dlg"
				>
					<ChartInspector
						key={opened.value}
						chart={chart.value}
						activity={a}
						kpis={kpis}
						phrase={phrase}
						mounted={props.mounted}
					/>
				</Dialog>
			)}
		</div>
	);
}
