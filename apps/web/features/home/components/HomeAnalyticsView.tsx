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
 * HomeAnalyticsView — `/home/analytics` (Decision #633): an unboxed row of stat tiles parted by
 * hairlines (`StatTileRow`), then the last 30 days on an `AreaChart`, what is expected next, Standing's
 * pillars as progress bars and, for a business, the bench's re-hire rate. Every figure is a
 * `MoneyView`; a metric with no source is absent, never faked. The page adds no fill (§B.8.2).
 */

type Analytics = Extract<HomeViewModel, { tab: "analytics" }>;

/** A money tile's value: the figure as a `MoneyView`, pinned to its own currency. */
function money(cents: number, currency: string) {
	return <MoneyView minor={cents} currency={currency} displayCurrency={currency} size="figure" />;
}

// #region Seller
function Pillar({ label, term }: { label: string; term: HomeStandingTerm | null }) {
	return (
		<li class="home-pillar">
			<div class="home-pillar__head">
				<span>{label}</span>
				<span class="home-pillar__score" data-missing={term ? undefined : "true"}>
					{term ? `${Math.round(term.score)} / 100` : "Not measured yet"}
				</span>
			</div>
			{term
				? (
					<ProgressBar
						value={Math.round(term.score)}
						aria-label={`${label}: ${Math.round(term.score)} of 100`}
					/>
				)
				: null}
			{term?.baseline
				? <MetaLine size="xs" items={["The platform baseline, until you have more history"]} />
				: null}
		</li>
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
								value={`${data.workload.currentWi.toFixed(1)} of ${data.workload.maxWi.toFixed(1)}`}
								caption={standing ? `${standing.label} standing` : undefined}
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
					empty="Nothing came in over the last 30 days."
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
						title="Standing"
						aside={
							<MetaLine
								as="span"
								items={[
									standing.label,
									{ text: `Reliability ${Math.round(standing.score)} / 100`, tabular: true },
								]}
							/>
						}
					>
						<ul class="home-pillars">
							<Pillar label="Velocity" term={standing.pillars.velocity} />
							<Pillar label="Accuracy" term={standing.pillars.accuracy} />
							<Pillar label="Deadline adherence" term={standing.pillars.deadlineAdherence} />
						</ul>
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
