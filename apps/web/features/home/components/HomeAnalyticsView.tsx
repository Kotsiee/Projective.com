import type { ComponentChildren } from "preact";
import { useContext } from "preact/hooks";
import type {
	HomeAnalyticsRange,
	HomeBuyerAnalytics,
	HomeFlow,
	HomeKeyword,
	HomeOffering,
	HomeReach,
	HomeRead,
	HomeRevenueSlice,
	HomeSellerAnalytics,
	HomeStandingTerm,
	HomeViewModel,
} from "@projective/types/home";
import { MetaLine, MoneyView, StatTile, StatTileRow } from "@projective/ui/display";
import { formatPercentBp } from "@projective/types/finance/format";
import { ProgressBar } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import { useMaskFigures } from "@projective/ui/utils/screen-share";
import HomeHint from "../islands/HomeHint.island.tsx";
import HomeMoneyChart from "../islands/HomeMoneyChart.island.tsx";
import HomeReachChart from "../islands/HomeReachChart.island.tsx";
import HomeSeriesChart from "../islands/HomeSeriesChart.island.tsx";
import { formatDate, WORK_IN_HAND_HINT, workInHandText } from "../core/home-view.ts";
import { homeIslandKey, HomeStampContext, HomeTabPathContext } from "../core/home-nav.ts";
import { HomeEmpty, HomeNotice, HomeSection } from "./HomeSection.tsx";

/**
 * HomeAnalyticsView — `/home/analytics` (Decision #680, refining #633 and #676): the same asymmetric
 * bento as the Overview and the Wallet, `1.65fr / 1fr`, in rows.
 *
 * A seller's: the figures that matter (net earnings, escrow held, who looked, how inquiries convert,
 * and a person's work in hand); money in over a chosen window beside where it came from, what they pay and what their
 * Standing earns; profile and discovery reach beside the best-performing listings;
 * how people find them — sources and search phrases; then what is on its way beside Standing's
 * pillars. A buyer's: what is committed, spend over a window, and the bench.
 *
 * Owner ruling (C): every figure is what the platform recorded. What is not measured yet — traffic
 * sources, viewers who are hiring now, portfolio views — says so with an icon-led note, never a
 * placeholder number. Every amount is a `MoneyView`; every region a bento tile that fails alone.
 */

type Analytics = Extract<HomeViewModel, { tab: "analytics" }>;

// #region Shared
/** The Money chart's windows, each the tab's own address (`?range=`). */
const RANGES: readonly { key: HomeAnalyticsRange; label: string }[] = [
	{ key: "7d", label: "7D" },
	{ key: "30d", label: "30D" },
	{ key: "90d", label: "90D" },
	{ key: "12m", label: "1Y" },
];

const RANGE_WORDS: Readonly<Record<HomeAnalyticsRange, string>> = {
	"7d": "the last 7 days",
	"30d": "the last 30 days",
	"90d": "the last 90 days",
	"12m": "the last year",
};

/**
 * A money tile's value: the figure as a `MoneyView`, pinned to its own currency. `MoneyView` is an
 * island, so it takes the body's per-request key (`homeIslandKey`, Decision #704).
 */
function money(cents: number, currency: string, key: string | undefined) {
	return (
		<MoneyView
			key={key}
			minor={cents}
			currency={currency}
			displayCurrency={currency}
			size="figure"
		/>
	);
}

/** A whole number with its thousands grouped, in the viewer's locale. */
function count(n: number, locale: string): string {
	return new Intl.NumberFormat(locale).format(n);
}

/** The reach tile's qualifier: what the figure counts, and the listing views beside it when read. */
function reachCaption(read: boolean, listingViews: number | null, locale: string): string {
	if (!read) return "Profile viewers not read";
	return listingViews === null
		? "Distinct profile viewers"
		: `Distinct profile viewers, and ${count(listingViews, locale)} listing views`;
}

/** A region with no heading of its own (a chart carries its title): the tile alone. */
function Tile({ children, class: cls }: { children: ComponentChildren; class?: string }) {
	return (
		<div class={cls ? `home-sec home-sec--tile ${cls}` : "home-sec home-sec--tile"}>{children}</div>
	);
}

/**
 * The money chart, or what stands in for it: the shared `CashFlowChart` over the chosen window when
 * the flow was read, its failure in its place when it was not, and — for a view model built before
 * Decision #680 — the 30-day series it carried.
 */
function MoneyChart(
	{ flow, title, emptyText, legacy, locale, outOnly }: {
		flow: HomeRead<HomeFlow> | undefined;
		title: string;
		emptyText: string;
		legacy: { dates: string[]; values: number[]; currency: string; seriesLabel: string };
		locale: string;
		outOnly?: boolean;
	},
) {
	const stamp = useContext(HomeStampContext);
	const paths = useContext(HomeTabPathContext);
	if (flow && !flow.ok) {
		return (
			<HomeSection id="home-money" title={title} tile>
				<HomeNotice text={flow.message} />
			</HomeSection>
		);
	}
	if (!flow) {
		return (
			<HomeSection id="home-money" title={`${title}, last 30 days`} tile class="home-chart">
				<HomeSeriesChart
					key={homeIslandKey(stamp, "series")}
					caption={`${legacy.seriesLabel} per day over the last 30 days`}
					seriesLabel={legacy.seriesLabel}
					dates={legacy.dates}
					values={legacy.values}
					currency={legacy.currency}
					locale={locale}
					empty={emptyText}
				/>
			</HomeSection>
		);
	}
	const data = flow.data;
	return (
		<Tile class="home-chart">
			<HomeMoneyChart
				key={homeIslandKey(stamp, "money")}
				title={title}
				points={data.points}
				currency={data.currency}
				totals={{
					in: data.totals.in.cents,
					out: data.totals.out.cents,
					net: data.totals.net.cents,
				}}
				periods={RANGES.map((r) => ({
					key: r.key,
					label: r.label,
					href: r.key === "30d" ? paths.analytics : `${paths.analytics}?range=${r.key}`,
				}))}
				period={data.range}
				defaultSeries={outOnly ? ["out"] : ["in", "out"]}
				emptyText={`${emptyText.replace(/\.$/, "")} in ${RANGE_WORDS[data.range]}.`}
				locale={locale}
			/>
		</Tile>
	);
}
// #endregion

// #region Seller — figures
/**
 * The bento's first row: net earnings, escrow held, who looked, how inquiries convert and, for a person,
 * when their work in hand should be finished (Decision #769).
 */
function SellerFigures(
	{ data, locale, timeZone }: { data: HomeSellerAnalytics; locale: string; timeZone: string },
) {
	const stamp = useContext(HomeStampContext);
	const net = data.netEarnings30d;
	const reach = data.reach?.ok ? data.reach.data : null;
	const listingViews = reach?.listings?.views ?? null;
	const conversion = data.conversion30d ?? null;
	return (
		<section class="home-sec home-sec--tile home-analytics__full" aria-label="Key figures">
			<StatTileRow label="Key figures" class="home-stats">
				<StatTile
					label="Net earnings (30 days)"
					value={net ? money(net.cents, net.currency, homeIslandKey(stamp, "net")) : "—"}
					caption={net ? "Earned, less fees and refunds" : "Couldn't be read just now"}
				/>
				<StatTile
					label="In escrow"
					value={money(data.inEscrowCents, data.currency, homeIslandKey(stamp, "escrow"))}
					caption="Held for active work"
				/>
				<StatTile
					label="Profile & listing views"
					value={reach && !reach.floored && reach.viewers !== null
						? count(reach.viewers, locale)
						: reach?.floored
						? "Under 3"
						: "—"}
					caption={reachCaption(reach !== null, listingViews, locale)}
				/>
				<StatTile
					label="Inquiry conversion"
					value={conversion?.ratePct !== null && conversion?.ratePct !== undefined
						? `${conversion.ratePct}%`
						: "—"}
					caption={conversion
						? conversion.inquiries === 0
							? "No inquiries in 30 days"
							: `${conversion.converted} of ${conversion.inquiries} became paid work`
						: "Couldn't be read just now"}
				/>
				{data.workInHand
					? (
						<StatTile
							label="Work in hand"
							value={workInHandText(data.workInHand, locale, timeZone)}
							caption={data.workInHand.until === null
								? "Nothing left to deliver"
								: "When it should be finished"}
							control={<HomeHint label="About work in hand" text={WORK_IN_HAND_HINT} />}
						/>
					)
					: null}
			</StatTileRow>
		</section>
	);
}
// #endregion

// #region Seller — revenue and commission
/** Where the window's earnings came from: each line's share of what was earned, as a bar and a figure. */
function RevenueMix({ slices }: { slices: HomeRevenueSlice[] | null | undefined }) {
	const stamp = useContext(HomeStampContext);
	if (slices === undefined) return null;
	const earned = (slices ?? []).filter((s) => s.amount.cents > 0);
	return (
		<HomeSection
			id="home-mix"
			title="Revenue mix, 30 days"
			tile
			hint="Each line's share of what you earned over the last 30 days: stage releases, service orders and product sales, counted as they clear."
		>
			{slices === null
				? <HomeNotice text="Where your earnings came from couldn't be read just now." />
				: earned
						.length === 0
				? (
					<HomeEmpty icon="wallet" title="Nothing earned yet" />
				)
				: (
					<ul class="home-mix">
						{earned.map((slice) => {
							const pct = Math.round(slice.shareBp / 100);
							return (
								<li key={slice.key} class="home-mix__line" data-source={slice.key}>
									<div class="home-mix__head">
										<span class="home-mix__name">{slice.label}</span>
										<span class="home-mix__figure">
											<MoneyView
												key={homeIslandKey(stamp, `mix:${slice.key}`)}
												minor={slice.amount.cents}
												currency={slice.amount.currency}
												displayCurrency={slice.amount.currency}
												size="body"
											/>
											<span class="home-mix__share">{pct}%</span>
										</span>
									</div>
									<ProgressBar value={pct} aria-label={`${slice.label}: ${pct}% of earnings`} />
								</li>
							);
						})}
					</ul>
				)}
		</HomeSection>
	);
}

type Standing = NonNullable<HomeSellerAnalytics["standing"]>;
type Rewards = NonNullable<Standing["rewards"]>;
type Fees = NonNullable<Standing["fees"]>;

/** What the next rung still needs, in words — "15 more Reliability points and 12 more completed stages". */
export function nextRungNeeds(c: Pick<Rewards, "scoreToNext" | "stagesToNext">): string | null {
	const points = Math.ceil(c.scoreToNext);
	const parts = [
		points > 0 ? `${points} more Reliability ${points === 1 ? "point" : "points"}` : null,
		c.stagesToNext > 0
			? `${c.stagesToNext} more completed ${c.stagesToNext === 1 ? "stage" : "stages"}`
			: null,
	].filter((p): p is string => p !== null);
	return parts.length > 0 ? parts.join(" and ") : null;
}

/** One rung's rewards in words: "5 days · 1 placement". */
export function rungRewards(r: Rewards["ladder"][number]): string[] {
	return [
		`${r.clearingDays} ${r.clearingDays === 1 ? "day" : "days"}`,
		...(r.earnedPlacements > 0
			? [`${r.earnedPlacements} ${r.earnedPlacements === 1 ? "placement" : "placements"}`]
			: []),
	];
}

const REWARDS_HINT =
	"How soon money clears once a client approves your work, and how many Promoted placements you earn each quarter. Work that is approved automatically always clears in 7 days. Standing is earned from delivered work (completed stages, on-time delivery, reviews). It can't be bought, and it never changes what you pay.";

/**
 * What Standing earns (finance-model.md §16.3): the current rung's clearing days in the figure register,
 * the ladder with the current rung marked, and what the next rung needs; the rules that frame it live
 * in the section's hint.
 */
function StandingRewards({ rewards, level }: { rewards: Rewards; level: number }) {
	const needs = nextRungNeeds(rewards);
	const current = rewards.ladder.find((r) => r.level === level) ?? rewards.ladder[0];
	if (!current) return null;
	return (
		<HomeSection id="home-rewards" title="What your Standing earns" tile hint={REWARDS_HINT}>
			<div class="home-tiers">
				<div class="home-tiers__now">
					<p class="home-tiers__figure">
						{current.clearingDays} {current.clearingDays === 1 ? "day" : "days"}
					</p>
					<p class="home-row__note">To clear after a client approves</p>
				</div>
				<ol class="home-ladder" aria-label="Rewards by Standing">
					{rewards.ladder.map((rung) => (
						<li
							key={rung.level}
							class="home-ladder__rung"
							data-state={rung.level < level
								? "passed"
								: rung.level === level
								? "current"
								: "ahead"}
							aria-current={rung.level === level ? "step" : undefined}
						>
							<span class="home-ladder__name">{rung.label}</span>
							{rungRewards(rung).map((text) => (
								<span key={text} class="home-ladder__rate">{text}</span>
							))}
						</li>
					))}
				</ol>
				<MetaLine
					items={[
						rewards.nextLabel
							? `Next rung: ${rewards.nextLabel}${needs ? `, with ${needs}` : ""}`
							: "You are on the top rung",
					]}
				/>
			</div>
		</HomeSection>
	);
}

/** A bracket's bounds in words: "First £1,000", "Up to £4,000", "Above £4,000". */
export function bracketLabel(tiers: Fees["stageTiers"], at: number): string {
	const upTo = tiers[at]?.upTo ?? null;
	const from = tiers[at - 1]?.upTo ?? null;
	if (upTo === null) return from === null ? "Every stage" : `Above ${from}`;
	return from === null ? `First ${upTo}` : `Up to ${upTo}`;
}

/**
 * What the seller pays (finance-model.md §1.1–§1.2): the stage brackets and the product rate. A bracket's
 * bound is a formatted amount: masked while screen sharing, and never a `key`, which reaches the DOM.
 */
function SellerFees({ fees }: { fees: Fees }) {
	const mask = useMaskFigures();
	return (
		<HomeSection
			id="home-fees"
			title="What you pay"
			tile
			hint="The commission on each stage falls as one client pays you more, counted when the money is released. It starts again with each new client. It is the same on every plan and at every Standing."
		>
			<ol class="home-ladder" aria-label="Commission by what one client has paid you">
				{fees.stageTiers.map((tier, at) => (
					<li key={at} class="home-ladder__rung" data-state="plain">
						<span class="home-ladder__rate">{formatPercentBp(tier.rateBp)}</span>
						<span class="home-ladder__name">{mask(bracketLabel(fees.stageTiers, at))}</span>
					</li>
				))}
			</ol>
			<MetaLine items={[`Product sales pay ${formatPercentBp(fees.productBp)}`]} />
		</HomeSection>
	);
}
// #endregion

// #region Seller — reach, offerings, discovery
/** Who looked over the last 30 days, behind the privacy floor, with the listings' own reach. */
function Reach(
	{ read, locale }: { read: HomeRead<HomeReach> | null | undefined; locale: string },
) {
	const stamp = useContext(HomeStampContext);
	if (read === undefined) return null;
	return (
		<HomeSection
			id="home-reach"
			title="Profile & discovery reach"
			tile
			hint={`Who viewed the profile over the last 30 days, and how often your listings were shown and opened from Explore. Figures appear once three different people have viewed it, so no single visit can be traced. ${
				read === null
					? "Who views a team's profile isn't recorded yet; its listings' reach is under Top performing."
					: read.ok && read.data.series.length > 0
					? "Viewers who are hiring now aren't measured yet."
					: "Views by day and viewers who are hiring now aren't measured yet."
			}`}
		>
			{read === null
				? (
					<HomeEmpty icon="eye" title="Not measured for a team yet" />
				)
				: !read.ok
				? <HomeNotice text={read.message} />
				: (
					<>
						{read.data.floored
							? (
								<HomeEmpty icon="eye" title="Fewer than three viewers so far" />
							)
							: (
								<>
									<MetaLine
										items={[
											{ text: `${count(read.data.viewers ?? 0, locale)} viewers`, tabular: true },
											{
												text: `${count(read.data.returning ?? 0, locale)} returning`,
												tabular: true,
											},
										]}
									/>
									{read.data.series.length > 0
										? (
											<HomeReachChart
												key={homeIslandKey(stamp, "reach")}
												series={read.data.series}
												locale={locale}
											/>
										)
										: null}
								</>
							)}
						{read.data.listings
							? (
								<MetaLine
									items={[
										"Your listings",
										{
											text: `${count(read.data.listings.impressions, locale)} search impressions`,
											tabular: true,
										},
										{ text: `${count(read.data.listings.clicks, locale)} clicks`, tabular: true },
										{
											text: `${count(read.data.listings.views, locale)} page views`,
											tabular: true,
										},
									]}
								/>
							)
							: null}
					</>
				)}
		</HomeSection>
	);
}

/** The listings that did the most over the last 30 days: orders first, then views. */
function TopOfferings(
	{ read, locale }: { read: HomeRead<HomeOffering[]> | null | undefined; locale: string },
) {
	const stamp = useContext(HomeStampContext);
	if (read === undefined) return null;
	return (
		<HomeSection
			id="home-offerings"
			title="Top performing"
			tile
			hint="Your services and products over the last 30 days, orders first, then views. Portfolio pieces' views aren't measured yet."
		>
			{read === null || (read.ok && read.data.length === 0)
				? (
					<HomeEmpty
						icon="service"
						title="No listing has been seen yet"
						action={{ label: "Your catalogue", href: "/catalogue" }}
					/>
				)
				: !read.ok
				? <HomeNotice text={read.message} />
				: (
					<ol class="home-list">
						{read.data.map((offering) => (
							<li key={offering.id}>
								<div class="home-row">
									<span class="home-row__glyph" aria-hidden="true">
										<Icon name={offering.kind === "service" ? "service" : "box"} size="sm" />
									</span>
									<div class="home-row__text">
										<p class="home-row__title">
											<a class="ui-hit-line" href={offering.href}>{offering.title}</a>
										</p>
										<MetaLine
											items={[
												offering.kind === "service" ? "Service" : "Product",
												{ text: `${count(offering.views, locale)} views`, tabular: true },
												{
													text: offering.orders === 1
														? "1 order"
														: `${count(offering.orders, locale)} orders`,
													tabular: true,
												},
											]}
										/>
									</div>
									<div class="home-row__end home-row__figure">
										{offering.gross
											? (
												<MoneyView
													key={homeIslandKey(stamp, `offering:${offering.id}`)}
													minor={offering.gross.cents}
													currency={offering.gross.currency}
													displayCurrency={offering.gross.currency}
													size="body"
												/>
											)
											: null}
									</div>
								</div>
							</li>
						))}
					</ol>
				)}
		</HomeSection>
	);
}

/** The search phrases the listings were shown for, with how often they were clicked. */
function Keywords(
	{ read, locale }: { read: HomeRead<HomeKeyword[]> | null | undefined; locale: string },
) {
	if (read === null || (read?.ok && read.data.length === 0)) {
		return (
			<HomeEmpty icon="search" title="No search phrases yet" />
		);
	}
	if (!read) return null;
	if (!read.ok) return <HomeNotice text={read.message} />;
	const top = Math.max(1, ...read.data.map((k) => k.impressions));
	return (
		<ol class="home-list">
			{read.data.map((keyword) => {
				const ctr = keyword.impressions > 0
					? Math.round((keyword.clicks / keyword.impressions) * 100)
					: 0;
				return (
					<li key={keyword.query}>
						<div class="home-keyword">
							<div class="home-keyword__head">
								<span class="home-keyword__query">{keyword.query}</span>
								<MetaLine
									as="span"
									items={[
										{ text: `${count(keyword.impressions, locale)} shown`, tabular: true },
										{ text: `${ctr}% clicked`, tabular: true },
									]}
								/>
							</div>
							<ProgressBar
								value={Math.round((keyword.impressions / top) * 100)}
								aria-label={`${keyword.query}: shown ${keyword.impressions} times`}
							/>
						</div>
					</li>
				);
			})}
		</ol>
	);
}

/** How people find the seller: where they come from (not measured yet) and what they searched. */
function Discovery(
	{ keywords, locale }: { keywords: HomeRead<HomeKeyword[]> | null | undefined; locale: string },
) {
	if (keywords === undefined) return null;
	return (
		<HomeSection
			id="home-discovery"
			title="How people find you"
			tile
			class="home-analytics__full"
			hint="Where visitors arrive from (Explore, search, a shared link) once it is tracked, and the Explore search phrases your listings were shown for, with how often each was clicked."
		>
			<div class="home-discovery">
				<div class="home-discovery__part">
					<h3 class="home-sub">Sources</h3>
					<HomeEmpty
						icon="globe"
						title="Not measured yet"
					/>
				</div>
				<div class="home-discovery__part">
					<h3 class="home-sub">Search keywords</h3>
					<Keywords read={keywords} locale={locale} />
				</div>
			</div>
		</HomeSection>
	);
}
// #endregion

// #region Seller — what is on its way, Standing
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

function OnItsWay(
	{ data, locale, timeZone }: { data: HomeSellerAnalytics; locale: string; timeZone: string },
) {
	const stamp = useContext(HomeStampContext);
	return (
		<HomeSection
			id="home-pipeline"
			title="On its way"
			tile
			hint="Escrow due on delivery and releases in their clearing window, by date."
		>
			{data.pipeline.length === 0
				? (
					<HomeEmpty icon="clock" title="Nothing waiting to clear" />
				)
				: (
					<ol class="home-list">
						{data.pipeline.map((item, index) => (
							<li key={`${item.label}-${index}`}>
								<div class="home-row">
									<span class="home-row__glyph" aria-hidden="true">
										<Icon name={item.basis === "clearing" ? "clock" : "lock"} size="sm" />
									</span>
									<div class="home-row__text">
										<p class="home-row__title">
											{item.href ? <a class="ui-hit-line" href={item.href}>{item.label}</a> : item.label}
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
											key={homeIslandKey(stamp, `way:${index}`)}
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
	);
}

function StandingPillars({ standing }: { standing: NonNullable<HomeSellerAnalytics["standing"]> }) {
	return (
		<HomeSection
			id="home-standing"
			title="Standing"
			tile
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
	);
}
// #endregion

// #region Seller
function SellerAnalytics(
	{ data, locale, timeZone }: { data: HomeSellerAnalytics; locale: string; timeZone: string },
) {
	const standing = data.standing;
	return (
		<>
			<SellerFigures data={data} locale={locale} timeZone={timeZone} />

			<div class="home-analytics__main">
				<MoneyChart
					flow={data.flow}
					title="Money in"
					emptyText="Nothing came in. Stage releases and sales chart here as they clear."
					legacy={{
						dates: data.earnings30d.map((p) => p.date),
						values: data.earnings30d.map((p) => p.cents),
						currency: data.currency,
						seriesLabel: "Money in",
					}}
					locale={locale}
				/>
				<Reach read={data.reach} locale={locale} />
				<OnItsWay data={data} locale={locale} timeZone={timeZone} />
			</div>

			<div class="home-analytics__aside">
				<RevenueMix slices={data.revenueMix} />
				{standing?.fees ? <SellerFees fees={standing.fees} /> : null}
				{standing?.rewards
					? <StandingRewards rewards={standing.rewards} level={standing.level} />
					: null}
				<TopOfferings read={data.offerings} locale={locale} />
				{standing ? <StandingPillars standing={standing} /> : null}
			</div>

			<Discovery keywords={data.keywords} locale={locale} />
		</>
	);
}
// #endregion

// #region Buyer
function BuyerAnalytics({ data, locale }: { data: HomeBuyerAnalytics; locale: string }) {
	const stamp = useContext(HomeStampContext);
	return (
		<>
			<section class="home-sec home-sec--tile home-analytics__full" aria-label="Money committed">
				<StatTileRow label="Money committed and engagements" class="home-stats">
					<StatTile
						label="Active escrow"
						value={money(data.activeEscrowCents, data.currency, homeIslandKey(stamp, "active"))}
					/>
					<StatTile
						label="Available pool"
						value={money(data.availablePoolCents, data.currency, homeIslandKey(stamp, "pool"))}
					/>
					{data.awaitingApprovalCents !== null
						? (
							<StatTile
								label="Awaiting approval"
								value={money(
									data.awaitingApprovalCents,
									data.currency,
									homeIslandKey(stamp, "awaiting"),
								)}
							/>
						)
						: null}
					{data.activeEngagements !== null
						? <StatTile label="Active engagements" value={String(data.activeEngagements)} />
						: null}
				</StatTileRow>
			</section>

			<div class={data.bench ? "home-analytics__main" : "home-analytics__full"}>
				<MoneyChart
					flow={data.flow}
					title="Spend"
					emptyText="Nothing was spent."
					legacy={{
						dates: data.spend30d.map((p) => p.date),
						values: data.spend30d.map((p) => p.cents),
						currency: data.currency,
						seriesLabel: "Spend",
					}}
					locale={locale}
					outOnly
				/>
			</div>

			{data.bench
				? (
					<div class="home-analytics__aside">
						<HomeSection
							id="home-bench"
							title="Bench"
							tile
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
					</div>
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
			<HomeSection id="home-analytics" title="Analytics" tile>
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
