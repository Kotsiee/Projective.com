import type { JSX } from "preact";
import { Skeleton, SkeletonRegion } from "@projective/ui/feedback";
import { styleVars } from "@ui/core/style.ts";

/**
 * TimelineSkeleton — the Timeline / Gantt's loading placeholder (Decision #704 (D)), drawn in the
 * engine's own elements and classes so the swap to the answer moves nothing (#697 (E)): the region IS
 * a `.gantt` (the bounded flex row `.tl__workspace` sizes), the rail is the real `.gantt__lanes` with
 * its two-row `.gantt__lanehead` and `.gantt-lane` rows at the live row height, and the main column is
 * the real `.gantt__main` with the `.gantt-head` strip over a `.gantt__viewport`. A text line is a
 * `1em` shimmer inside the element that carries the real line's type register; the lane heading
 * ("Stages" · "Tickets") is known before the read answers, so it is drawn as text.
 *
 * The canvas the engine paints is stood in for by one shimmer bar per lane row, on the lattice's own
 * hairline and inset. The region announces nothing of its own: `ProjectTimeline` keeps a live region
 * that was in the tree first (`skeleton.css`'s announce contract). Layout lives in `timeline.css`.
 */

// #region Shape
/** Lane rows drawn: enough to read as a schedule without promising how many stages there are. */
const LANES = 4;
/** Header cells drawn on each row; the strip clips what the viewport cannot show. */
const MINOR_CELLS = 24;
const MAJOR_CELLS = 4;
/** The live header's cell pitch at the default zoom: a day cell and a month span. */
const MINOR_REM = 4;
const MAJOR_REM = MINOR_REM * (MINOR_CELLS / MAJOR_CELLS);

const LABEL_WIDTHS = ["62%", "48%", "70%", "54%"] as const;
const SUB_WIDTHS = ["40%", "52%", "34%", "46%"] as const;
/** Each lane's bar: where it starts and how far it runs, as a share of the viewport. */
const BARS = [
	{ x: "6%", w: "30%" },
	{ x: "24%", w: "26%" },
	{ x: "40%", w: "36%" },
	{ x: "14%", w: "20%" },
] as const;

const SHIMMER = "shimmer" as const;

/** One line of text, `1em` tall, on the middle of the line box of the element around it. */
function Ph({ width }: { width: string }): JSX.Element {
	return (
		<Skeleton shape="text" animation={SHIMMER} width={width} height="1em" class="tl-skel__ph" />
	);
}
// #endregion

// #region Parts
/** One rail row: the lane's dot, its label and sub-line, and the trailing count. */
function LaneRow({ index }: { index: number }): JSX.Element {
	return (
		<div class="gantt-lane">
			<div class="gantt-lane__row">
				<span class="gantt-lane__dot tl-skel__dot">
					<Skeleton shape="circle" animation={SHIMMER} width="100%" height="100%" />
				</span>
				<span class="gantt-lane__text">
					<span class="gantt-lane__label">
						<Ph width={LABEL_WIDTHS[index % LABEL_WIDTHS.length]} />
					</span>
					<span class="gantt-lane__sub">
						<Ph width={SUB_WIDTHS[index % SUB_WIDTHS.length]} />
					</span>
				</span>
				<span class="gantt-lane__meta">
					<Ph width="1.25em" />
				</span>
			</div>
		</div>
	);
}

/** One header row: cells at the live pitch, each holding a label line. */
function HeadRow({ cells, pitch, label }: {
	cells: number;
	pitch: number;
	label: string;
}): JSX.Element {
	return (
		<div class="gantt-head__row">
			{Array.from({ length: cells }, (_, i) => (
				<span
					key={i}
					class="gantt-head__cell"
					style={styleVars({
						"--gantt-cell-x": `${i * pitch}rem`,
						"--gantt-cell-w": `${pitch}rem`,
					})}
				>
					<Ph width={label} />
				</span>
			))}
		</div>
	);
}
// #endregion

/** Props for {@link TimelineSkeleton}. */
export interface TimelineSkeletonProps {
	/** The rail's heading, as the live Gantt names it ("Stages" on a project, "Tickets" on a stage). */
	laneHeading: string;
}

/** The Timeline / Gantt still loading, in the engine's own frame. */
export function TimelineSkeleton(props: TimelineSkeletonProps): JSX.Element {
	return (
		<SkeletonRegion class="gantt tl-skel" announce={false}>
			<div class="gantt__lanes">
				<div class="gantt__lanehead">
					<span class="gantt__laneheading">{props.laneHeading}</span>
				</div>
				<div class="gantt-lanes">
					<div class="gantt-lanes__list">
						{Array.from({ length: LANES }, (_, i) => <LaneRow key={i} index={i} />)}
					</div>
				</div>
			</div>
			<div class="gantt__main">
				<div class="gantt-head">
					<div class="gantt-head__strip">
						<HeadRow cells={MAJOR_CELLS} pitch={MAJOR_REM} label="4.5em" />
						<HeadRow cells={MINOR_CELLS} pitch={MINOR_REM} label="1.5em" />
					</div>
				</div>
				<div class="gantt__viewport">
					{BARS.map((bar, i) => (
						<div key={i} class="tl-skel__lane">
							<span
								class="tl-skel__bar"
								style={styleVars({ "--tl-skel-x": bar.x, "--tl-skel-w": bar.w })}
							>
								<Skeleton
									animation={SHIMMER}
									width="100%"
									height="100%"
									radius="var(--gantt-bar-radius)"
								/>
							</span>
						</div>
					))}
				</div>
			</div>
		</SkeletonRegion>
	);
}
