import type { JSX } from "preact";
import type { HomeTab } from "@projective/types/home";
import { Skeleton, SkeletonRegion } from "@projective/ui/feedback";

// #region Stylesheet carrier
// The swap host reaches this module from an island graph, so the placeholder rules travel with it.
import "../styles/home-swap.css";
// #endregion

/**
 * HomeTabSkeleton — a `/home` tab body still loading, the swap's placeholder (Decision #704, on #699's
 * rules). Drawn in the real tab's own elements and classes so the swap to the answer moves nothing
 * (#697 (E)): a text line is a `1em` shimmer inside the element that carries the real line's type
 * register, a region is the real bento tile, a row the real row's grid with its glyph's and action's
 * slots. A region's title is known before its read answers wherever every viewer of that side gets the
 * region, so it is drawn as text; a region that a read may leave out is not drawn at all.
 *
 * - **Overview:** for a seller, the readiness strip (the Discovery Score draws whenever it has a
 *   figure or a sentence; a buyer's setup checklist leaves once it is done, so it is not drawn);
 *   Needs you, Active work's two cards and, for a seller, the pipeline; the next 48 hours.
 * - **Activity:** the stream's tile — its filter strip, a day and its events — and Full records.
 * - **Analytics:** the stat row; the money chart and, for a seller, the reach tile; the aside's tiles.
 *
 * The region announces nothing of its own: the swap host keeps a live region that was in the tree
 * first. Its classes live in `home-swap.css`, the real ones in `home.css`.
 */

// #region Parts
/** One line of text, `1em` tall, set on the middle of the line box of the element around it. */
function Ph({ width }: { width: string }): JSX.Element {
	return <Skeleton shape="text" animation="shimmer" width={width} height="1em" class="home-ph" />;
}

/** A section's head in the label register: its known title, or a line when the title varies. */
function Head({ title, width }: { title?: string; width?: string }): JSX.Element {
	return (
		<div class="home-sec__head">
			<div class="home-sec__title">{title ?? <Ph width={width ?? "8em"} />}</div>
		</div>
	);
}

/** One row of a region's list: the glyph, the title and its facts, and (when it has one) its action. */
function Row({ index, action = true }: { index: number; action?: boolean }): JSX.Element {
	return (
		<li>
			<div class="home-row">
				<span class="home-row__glyph">
					<Skeleton
						shape="circle"
						animation="shimmer"
						width="var(--space-4)"
						height="var(--space-4)"
					/>
				</span>
				<div class="home-row__text">
					<p class="home-row__title">
						<Ph width={index % 2 ? "11em" : "14em"} />
					</p>
					<p class="home-row__note">
						<Ph width={index % 2 ? "60%" : "75%"} />
					</p>
				</div>
				<div class="home-row__end">
					{action
						? (
							<Skeleton
								shape="rect"
								animation="shimmer"
								width="4.5em"
								height="var(--fld-h-sm)"
							/>
						)
						: null}
				</div>
			</div>
		</li>
	);
}

/** A bento tile of rows: its head, then its list. */
function Tile(
	{ title, titleWidth, rows, action = true, class: cls }: {
		title?: string;
		titleWidth?: string;
		rows: number;
		action?: boolean;
		class?: string;
	},
): JSX.Element {
	return (
		<div class={cls ? `home-sec home-sec--tile ${cls}` : "home-sec home-sec--tile"}>
			<Head title={title} width={titleWidth} />
			<ol class="home-list">
				{Array.from({ length: rows }, (_, i) => <Row key={i} index={i} action={action} />)}
			</ol>
		</div>
	);
}
// #endregion

// #region Overview
/** One engagement card of Active work: its title, its facts, its stage bar and its three links. */
function ProjectCard({ index }: { index: number }): JSX.Element {
	return (
		<li>
			<div class="home-proj">
				<p class="home-proj__title">
					<Ph width={index % 2 ? "9em" : "12em"} />
				</p>
				<p class="home-row__note">
					<Ph width="70%" />
				</p>
				<div class="home-proj__stage">
					<p class="home-row__note">
						<Ph width="55%" />
					</p>
					<Skeleton shape="rect" animation="shimmer" height="var(--space-1)" />
				</div>
				<div class="home-skel__links">
					<Ph width="3em" />
					<Ph width="4em" />
					<Ph width="5em" />
				</div>
			</div>
		</li>
	);
}

function OverviewSkeleton({ seller }: { seller: boolean }): JSX.Element {
	return (
		<SkeletonRegion class="home-overview home-skel" announce={false}>
			{seller
				? (
					<div class="home-readiness">
						<div class="home-skel__strip">
							<Skeleton
								shape="circle"
								animation="shimmer"
								width="calc(var(--space-5) + var(--space-1))"
								class="home-skel__ring"
							/>
							<Ph width="9em" />
							<Ph width="12em" />
						</div>
					</div>
				)
				: null}
			<div class="home-overview__main">
				<Tile title="Needs you" rows={2} />
				<div class="home-sec">
					<Head title="Active work" />
					<ul class="home-work__grid">
						<ProjectCard index={0} />
						<ProjectCard index={1} />
					</ul>
				</div>
				{seller ? <Tile titleWidth="14em" rows={2} /> : null}
			</div>
			<div class="home-overview__aside">
				<Tile title="Next 48 hours" rows={2} />
			</div>
		</SkeletonRegion>
	);
}
// #endregion

// #region Activity
function ActivitySkeleton(): JSX.Element {
	return (
		<SkeletonRegion class="home-activity home-skel" announce={false}>
			<div class="home-sec home-sec--tile home-feed home-activity__main">
				<Head title="Activity" />
				<div class="home-skel__filters">
					<Ph width="2em" />
					<Ph width="8em" />
					<Ph width="9em" />
				</div>
				<div class="home-feed__group">
					<div class="home-feed__day">
						<Ph width="5em" />
					</div>
					<ol class="home-list">
						{Array.from({ length: 4 }, (_, i) => <Row key={i} index={i} action={false} />)}
					</ol>
				</div>
			</div>
			<Tile title="Full records" rows={3} action={false} class="home-activity__aside" />
		</SkeletonRegion>
	);
}
// #endregion

// #region Analytics
/** One figure of the stat row: its label, its value and, on a seller's row, its caption. */
function Stat({ index, caption }: { index: number; caption: boolean }): JSX.Element {
	return (
		<div class="ui-stat">
			<span class="ui-stat__label">
				<Ph width={index % 2 ? "6em" : "8em"} />
			</span>
			<div class="ui-stat__row">
				<span class="ui-stat__value">
					<Ph width="4em" />
				</span>
			</div>
			{caption
				? (
					<p class="ui-stat__caption">
						<Ph width="9em" />
					</p>
				)
				: null}
		</div>
	);
}

/**
 * The money chart, drawn as the cash-flow chart lays out: its title beside the period control, the
 * series' legend row, then the plot with its axis (`--chart-h` and the axis band under it).
 */
function Chart(): JSX.Element {
	return (
		<div class="home-sec home-sec--tile home-chart">
			<div class="home-skel__chart">
				<div class="home-skel__chart-head">
					<span class="home-skel__chart-title">
						<Ph width="5em" />
					</span>
					<Skeleton shape="rect" animation="shimmer" width="10em" height="var(--fld-h-sm)" />
				</div>
				<div class="home-skel__legend">
					{[0, 1, 2].map((i) => (
						<span key={i} class="home-skel__legend-item">
							<Ph width={i === 2 ? "6em" : "8em"} />
						</span>
					))}
				</div>
				<Skeleton
					shape="rect"
					animation="shimmer"
					height="calc(var(--chart-h) + var(--space-5))"
				/>
			</div>
		</div>
	);
}

function AnalyticsSkeleton({ seller }: { seller: boolean }): JSX.Element {
	return (
		<SkeletonRegion class="home-analytics home-skel" announce={false}>
			<div class="home-sec home-sec--tile home-analytics__full">
				<div class="ui-stats home-stats">
					{Array.from(
						{ length: seller ? 4 : 3 },
						(_, i) => <Stat key={i} index={i} caption={seller} />,
					)}
				</div>
			</div>
			<div class={seller ? "home-analytics__main" : "home-analytics__full"}>
				<Chart />
				{seller ? <Tile titleWidth="12em" rows={2} action={false} /> : null}
			</div>
			{seller
				? (
					<div class="home-analytics__aside">
						<Tile titleWidth="9em" rows={3} action={false} />
						<Tile titleWidth="10em" rows={2} action={false} />
					</div>
				)
				: null}
		</SkeletonRegion>
	);
}
// #endregion

// #region Tab
/** Props for {@link HomeTabSkeleton}. */
export interface HomeTabSkeletonProps {
	tab: HomeTab;
	/** Whether the home is a seller's (a freelancer's, not a 13–17 account's): its pipeline and figures. */
	seller: boolean;
}

/** The placeholder of one tab's body. */
export function HomeTabSkeleton(props: HomeTabSkeletonProps): JSX.Element {
	return props.tab === "activity"
		? <ActivitySkeleton />
		: props.tab === "analytics"
		? <AnalyticsSkeleton seller={props.seller} />
		: <OverviewSkeleton seller={props.seller} />;
}
// #endregion
