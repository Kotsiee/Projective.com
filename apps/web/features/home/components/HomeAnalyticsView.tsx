import type {
	HomeBuyerAnalytics,
	HomeSellerAnalytics,
	HomeStandingTerm,
	HomeViewModel,
} from "@projective/types/home";
import { MetaLine, MoneyView, StatTile, StatTileRow } from "@projective/ui/display";
import { ProgressBar } from "@projective/ui/feedback";
import HomeSeriesChart from "../islands/HomeSeriesChart.island.tsx";
import { formatDate } from "../core/home-view.ts";
import { HomeNotice, HomeSection } from "./HomeSection.tsx";

/**
 * HomeAnalyticsView — `/home/analytics` (Decisions #633, #676): an unboxed row of stat tiles parted
 * by hairlines (`StatTileRow`), then the last 30 days on an `AreaChart` (a `--primary` wash over a dashed
 * £0 baseline; a sentence when nothing came in), what is expected next, Standing's pillars as
 * segmented gauges beside the commission ladder they earn down and, for a business, the bench's
 * re-hire rate. Every figure is a `MoneyView`; a metric with no source is absent, never faked. The
 * page adds no fill (§B.8.2).
 */

type Analytics = Extract<HomeViewModel, { tab: "analytics" }>;

/** A money tile's value: the figure as a `MoneyView`, pinned to its own currency. */
function money(cents: number, currency: string) {
	return <MoneyView minor={cents} currency={currency} displayCurrency={currency} size="figure" />;
}

// #region Seller
/** How many segments a Standing gauge is drawn in: one per ten points. */
const GAUGE_SEGMENTS = 10;

/**
 * One Standing pillar as a segmented gauge (Decision #676): ten segments, one per ten points, lit up
 * to the score. A pillar with no stored term reads "Not measured yet" over an unlit gauge, never a
 * guess (#633 (c)).
 */
function Pillar({ label, term }: { label: string; term: HomeStandingTerm | null }) {
	const score = term ? Math.round(term.score) : null;
	const lit = score === null ? 0 : Math.round(score / (100 / GAUGE_SEGMENTS));
	return (
		<li class="home-pillar">
			<div class="home-pillar__head">
				<span>{label}</span>
				<span class="home-pillar__score" data-missing={term ? undefined : "true"}>
					{score !== null ? `${score} / 100` : "Not measured yet"}
				</span>
			</div>
			<div
				class="home-gauge"
				role={score !== null ? "meter" : undefined}
				aria-valuemin={score !== null ? 0 : undefined}
				aria-valuemax={score !== null ? 100 : undefined}
				aria-valuenow={score ?? undefined}
				aria-label={score !== null ? `${label}: ${score} of 100` : undefined}
				aria-hidden={score === null ? "true" : undefined}
				data-missing={score === null ? "true" : undefined}
			>
				{Array.from(
					{ length: GAUGE_SEGMENTS },
					(_, i) => <span key={i} class="home-gauge__seg" data-on={i < lit ? "true" : undefined} />,
				)}
			</div>
			{term?.baseline
				? <MetaLine size="xs" items={["The platform baseline, until you have more history"]} />
				: null}
		</li>
	);
}

type Commission = NonNullable<NonNullable<HomeSellerAnalytics["standing"]>["commission"]>;

/** A basis-point rate as the page prints it: one decimal place ("8.0%", "6.5%"). */
export function rateText(bp: number): string {
	return `${(bp / 100).toFixed(1)}%`;
}

/** What the next rung still needs, in words — "15 more Reliability points and 12 more completed stages". */
export function nextRungNeeds(c: Pick<Commission, "scoreToNext" | "stagesToNext">): string | null {
	const points = Math.ceil(c.scoreToNext);
	const parts = [
		points > 0 ? `${points} more Reliability ${points === 1 ? "point" : "points"}` : null,
		c.stagesToNext > 0
			? `${c.stagesToNext} more completed ${c.stagesToNext === 1 ? "stage" : "stages"}`
			: null,
	].filter((p): p is string => p !== null);
	return parts.length > 0 ? parts.join(" and ") : null;
}

/**
 * The marketplace commission Standing earns down (finance-model.md §16.3): the current rate in the
 * figure register, the five-rung ladder with the current rung marked, what the next rung needs, and
 * the two rules that frame it — no plan buys a lower rate, and the flat project fee never tapers.
 */
function CommissionTier({ commission, level }: { commission: Commission; level: number }) {
	const needs = nextRungNeeds(commission);
	return (
		<div class="home-commission" aria-labelledby="home-commission-title">
			<div class="home-commission__now">
				<p id="home-commission-title" class="home-commission__label">Your commission</p>
				<p class="home-commission__rate">{rateText(commission.currentBp)}</p>
				<p class="home-row__note">On product sales in the marketplace.</p>
			</div>
			<ol class="home-ladder" aria-label="Commission by Standing">
				{commission.ladder.map((rung) => (
					<li
						key={rung.level}
						class="home-ladder__rung"
						data-state={rung.level < level ? "passed" : rung.level === level ? "current" : "ahead"}
						aria-current={rung.level === level ? "step" : undefined}
					>
						<span class="home-ladder__name">{rung.label}</span>
						<span class="home-ladder__rate">{rateText(rung.commissionBp)}</span>
					</li>
				))}
			</ol>
			<MetaLine
				items={[
					commission.nextLabel && commission.nextBp !== null
						? `${commission.nextLabel} takes it to ${rateText(commission.nextBp)}${
							needs ? `: ${needs}` : ""
						}`
						: commission.nextLabel
						? `Next rung: ${commission.nextLabel}${needs ? `, with ${needs}` : ""}`
						: "You are on the top rung",
				]}
			/>
			<p class="home-row__note">
				Standing is earned from delivered work (completed stages, on-time delivery, reviews), and no
				plan buys a lower rate. The {rateText(commission.platformFeeBp)}{" "}
				project fee on each stage never tapers.
			</p>
		</div>
	);
}

function SellerAnalytics(
	{ data, locale, timeZone }: { data: HomeSellerAnalytics; locale: string; timeZone: string },
) {
	const standing = data.standing;
	return (
		<>
			<section class="home-sec" aria-label="Money in flight">
				<StatTileRow label="Money in flight and workload" class="home-stats">
					<StatTile label="In escrow" value={money(data.inEscrowCents, data.currency)} />
					<StatTile label="Clearing (7 days)" value={money(data.clearing7dCents, data.currency)} />
					<StatTile label="Available" value={money(data.availableCents, data.currency)} />
					{data.workload
						? (
							<StatTile
								label="Workload"
								value={`${data.workload.currentWi.toFixed(1)} / ${data.workload.maxWi.toFixed(1)}`}
								srValue={`${data.workload.currentWi.toFixed(1)} of ${
									data.workload.maxWi.toFixed(1)
								}`}
								caption="Live capacity"
							/>
						)
						: standing
						? (
							<StatTile
								label="Standing"
								value={standing.label}
								caption={`Reliability ${Math.round(standing.score)} / 100`}
							/>
						)
						: null}
				</StatTileRow>
			</section>

			<HomeSection id="home-earnings" title="Money in, last 30 days" class="home-chart">
				<HomeSeriesChart
					caption="Money in per day over the last 30 days"
					seriesLabel="Money in"
					dates={data.earnings30d.map((p) => p.date)}
					values={data.earnings30d.map((p) => p.cents)}
					currency={data.currency}
					locale={locale}
					empty="Nothing came in over the last 30 days. Stage payouts released from escrow and product sales chart here as they clear."
				/>
			</HomeSection>

			<HomeSection id="home-pipeline" title="On its way">
				{data.pipeline.length === 0
					? <MetaLine class="home-sec__empty" items={["Nothing is waiting to clear or release."]} />
					: (
						<ol class="home-list">
							{data.pipeline.map((item, index) => (
								<li key={`${item.label}-${index}`}>
									<div class="home-row">
										<span class="home-row__glyph" aria-hidden="true" />
										<div class="home-row__text">
											<p class="home-row__title">
												{item.href ? <a href={item.href}>{item.label}</a> : item.label}
											</p>
											<MetaLine
												items={[
													item.basis === "clearing"
														? "Clearing"
														: item.basis === "stage_due"
														? "In escrow, due on delivery"
														: "Awaiting the client's approval",
													item.date
														? {
															text: formatDate(`${item.date}T12:00:00Z`, locale, timeZone),
															tabular: true,
														}
														: null,
												]}
											/>
										</div>
										<div class="home-row__end home-row__figure">
											<MoneyView
												minor={item.cents}
												currency={data.currency}
												displayCurrency={data.currency}
												size="body"
											/>
										</div>
									</div>
								</li>
							))}
						</ol>
					)}
			</HomeSection>

			{standing
				? (
					<HomeSection
						id="home-standing"
						title="Standing and commission"
						aside={
							<MetaLine
								as="span"
								items={[
									`${standing.label} standing`,
									{ text: `Reliability ${Math.round(standing.score)} / 100`, tabular: true },
								]}
							/>
						}
					>
						<div class="home-standing">
							<ul class="home-pillars">
								<Pillar label="Velocity" term={standing.pillars.velocity} />
								<Pillar label="Accuracy" term={standing.pillars.accuracy} />
								<Pillar label="Deadline adherence" term={standing.pillars.deadlineAdherence} />
							</ul>
							{standing.commission
								? <CommissionTier commission={standing.commission} level={standing.level} />
								: null}
						</div>
					</HomeSection>
				)
				: null}
		</>
	);
}
// #endregion

// #region Buyer
function BuyerAnalytics({ data, locale }: { data: HomeBuyerAnalytics; locale: string }) {
	return (
		<>
			<section class="home-sec" aria-label="Money committed">
				<StatTileRow label="Money committed and engagements" class="home-stats">
					<StatTile label="Active escrow" value={money(data.activeEscrowCents, data.currency)} />
					<StatTile label="Available pool" value={money(data.availablePoolCents, data.currency)} />
					{data.awaitingApprovalCents !== null
						? (
							<StatTile
								label="Awaiting approval"
								value={money(data.awaitingApprovalCents, data.currency)}
							/>
						)
						: null}
					{data.activeEngagements !== null
						? <StatTile label="Active engagements" value={String(data.activeEngagements)} />
						: null}
				</StatTileRow>
			</section>

			<HomeSection id="home-spend" title="Spend, last 30 days" class="home-chart">
				<HomeSeriesChart
					caption="Money out per day over the last 30 days"
					seriesLabel="Spend"
					dates={data.spend30d.map((p) => p.date)}
					values={data.spend30d.map((p) => p.cents)}
					currency={data.currency}
					locale={locale}
					empty="Nothing was spent over the last 30 days."
				/>
			</HomeSection>

			{data.bench
				? (
					<HomeSection
						id="home-bench"
						title="Bench"
						link={{ label: "Open the bench", href: data.bench.href }}
					>
						<div class="home-pillar">
							<div class="home-pillar__head">
								<span>Hired again</span>
								<span class="home-pillar__score">{data.bench.rehireRatePct}%</span>
							</div>
							<ProgressBar
								value={data.bench.rehireRatePct}
								aria-label={`${data.bench.rehireRatePct}% of the bench hired again`}
							/>
							<MetaLine
								items={[
									{ text: `${data.bench.size} on the bench`, tabular: true },
									{ text: `${data.bench.rehired} hired more than once`, tabular: true },
								]}
							/>
						</div>
					</HomeSection>
				)
				: null}
		</>
	);
}
// #endregion

/** Analytics for the acting principal: the seller's side or the buyer's. */
export function HomeAnalyticsView({ home }: { home: Analytics }) {
	const read = home.analytics;
	if (!read.ok) {
		return (
			<HomeSection id="home-analytics" title="Analytics">
				<HomeNotice text={read.message} />
			</HomeSection>
		);
	}
	return (
		<div class="home-analytics">
			{read.data.side === "seller"
				? (
					<SellerAnalytics
						data={read.data}
						locale={home.viewer.locale}
						timeZone={home.viewer.timeZone}
					/>
				)
				: <BuyerAnalytics data={read.data} locale={home.viewer.locale} />}
		</div>
	);
}
