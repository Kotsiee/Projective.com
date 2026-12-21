import type { JSX } from "preact";
import { Skeleton, SkeletonRegion } from "@projective/ui/feedback";

/**
 * InboxSkeletons — the loading placeholders for the two `/messages` list surfaces: the body inbox
 * ({@link InboxListSkeleton}) and the navigation lane ({@link ConversationListSkeleton}).
 *
 * Each placeholder row is built from the REAL row's own parts — the same block, element and density
 * classes {@link InboxRow} and {@link ConversationRow} render — with a `shimmer` {@link Skeleton}
 * seated inside each part instead of its content. Every measurement (gutter, padding, grid tracks,
 * avatar, line boxes, the step between rows, density and each container-query reflow) is therefore
 * the row's by construction, not a copy of it, and the swap to real conversations moves nothing. The
 * lane's rows are the shared `LaneRow`'s own parts, so they follow the lane through its width states.
 * Text bars are `1em` of the line's own type, centred inside the real line box (`inbox.css`), so a typography overlay that widens leading moves the placeholder with the row.
 *
 * Each set sits in a {@link SkeletonRegion} (`aria-busy`, laid out by the real list's class) with its
 * own announcement OFF: {@link InboxLoadingStatus} is the announcement, and both islands render it
 * UNCONDITIONALLY, because a live region has to be in the accessibility tree BEFORE its text
 * changes — one mounted with its message already set is routinely never announced at all.
 */

// #region Row count
const MIN_ROWS = 3;
const MAX_ROWS = 8;
const DEFAULT_ROWS = 6;

/**
 * How many placeholder rows to draw, given how many real rows are on screen at the moment the
 * placeholder takes over.
 *
 * The count is a SIZING input and never a gating one — it mirrors the outgoing list so the swap costs
 * no height, and falls back to a readable default when there is nothing to mirror. Whether a skeleton
 * shows at all is a question about the fetch lifecycle, which emptiness cannot answer.
 */
export function skeletonRowCount(visible: number): number {
	if (visible <= 0) return DEFAULT_ROWS;
	return Math.min(MAX_ROWS, Math.max(MIN_ROWS, visible));
}

/** The `i`th entry of a width cycle, so neighbouring rows read as different conversations. */
function cycle(widths: readonly string[], i: number): string {
	return widths[i % widths.length];
}
// #endregion

// #region Announcement
export interface InboxLoadingStatusProps {
	/** Whether the placeholder is on screen. */
	busy: boolean;
	/** What is loading — announced verbatim, so it names the surface, not the mechanism. */
	label: string;
}

/**
 * The spoken half of a skeleton: a permanently-mounted polite live region that carries the loading
 * message while the placeholder is up and is empty otherwise.
 *
 * It is tied to the placeholder rather than to the raw in-flight flag on purpose. A request that
 * resolves inside the delay threshold shows a sighted viewer nothing, and announcing it anyway would
 * make a debounced search chatter on every keystroke — both audiences get told the same thing.
 */
export function InboxLoadingStatus(props: InboxLoadingStatusProps): JSX.Element {
	return (
		<p class="ui-visually-hidden" role="status">
			{props.busy ? props.label : ""}
		</p>
	);
}
// #endregion

// #region Body list
const NAME_WIDTHS = ["58%", "44%", "66%", "50%"] as const;
const CONTEXT_WIDTHS = ["42%", "56%", "34%"] as const;
const PREVIEW_WIDTHS = ["72%", "54%", "64%", "46%"] as const;
const TIME_WIDTHS = ["2.5rem", "2rem", "3rem"] as const;

/** One text bar for the body row: `1em` of its line's type, seated in that line box. */
function RowBar({ width }: { width: string }): JSX.Element {
	return (
		<Skeleton
			shape="text"
			width={width}
			height="1em"
			radius="var(--radius-full)"
			animation="shimmer"
			class="inbox-row__bar"
		/>
	);
}

/**
 * One body placeholder row — an {@link InboxRow}'s parts: the unread gutter, then the four-track link
 * with the avatar, the identity (name, and the context line at comfortable density), the preview and
 * the metadata.
 */
function BodyRow({ index: i, compact }: { index: number; compact: boolean }): JSX.Element {
	return (
		<div class="inbox-row inbox-row--placeholder">
			<span class="inbox-row__mark" />
			<span class="inbox-row__link">
				<span class="inbox-row__avatar">
					<Skeleton shape="circle" width={compact ? "32px" : "40px"} animation="shimmer" />
				</span>
				<span class="inbox-row__identity">
					<span class="inbox-row__name">
						<RowBar width={cycle(NAME_WIDTHS, i)} />
					</span>
					{!compact && (
						<span class="inbox-row__context">
							<RowBar width={cycle(CONTEXT_WIDTHS, i)} />
						</span>
					)}
				</span>
				<span class="inbox-row__preview">
					<span class="inbox-row__snippet">
						<RowBar width={cycle(PREVIEW_WIDTHS, i)} />
					</span>
				</span>
				<span class="inbox-row__meta">
					<span class="inbox-row__time">
						<RowBar width={cycle(TIME_WIDTHS, i)} />
					</span>
				</span>
			</span>
		</div>
	);
}

export interface InboxListSkeletonProps {
	/** Placeholder rows to draw — see {@link skeletonRowCount}. */
	rows?: number;
	/** The list's density: compact rows carry the 32px avatar and drop the context line, as real ones do. */
	compact?: boolean;
}

/**
 * The `/messages` BODY placeholder: a {@link BodyRow} per row, inside the list's own `inbox__list` /
 * `inbox__group` frame.
 */
export function InboxListSkeleton(
	{ rows = DEFAULT_ROWS, compact = false }: InboxListSkeletonProps,
): JSX.Element {
	return (
		<SkeletonRegion class="inbox__list" announce={false}>
			<div class="inbox__group">
				{Array.from({ length: rows }, (_, i) => <BodyRow key={i} index={i} compact={compact} />)}
			</div>
		</SkeletonRegion>
	);
}
// #endregion

// #region Lane list
const LANE_NAME_WIDTHS = ["52%", "64%", "44%"] as const;
const LANE_PREVIEW_WIDTHS = ["76%", "58%", "68%", "50%"] as const;

/** One text bar for the lane row: `1em` of its line's type, seated in that line box. */
function LaneBar({ width }: { width: string }): JSX.Element {
	return (
		<Skeleton
			shape="text"
			width={width}
			height="1em"
			radius="var(--radius-full)"
			animation="shimmer"
			class="msg-conv__bar"
		/>
	);
}

export interface ConversationListSkeletonProps {
	/** Placeholder rows to draw — see {@link skeletonRowCount}. */
	rows?: number;
}

/**
 * The lane placeholder — a {@link ConversationRow} per row: its face beside the name and the last
 * message, with the time where the expanded lane shows it. A narrower lane folds these parts away
 * exactly as it folds the real row's.
 */
export function ConversationListSkeleton(
	{ rows = DEFAULT_ROWS }: ConversationListSkeletonProps,
): JSX.Element {
	return (
		<SkeletonRegion class="msg-conv-list" announce={false}>
			{Array.from(
				{ length: rows },
				(_, i) => (
					<div class="ui-lane-row msg-conv--placeholder" data-compact-leading="true" key={i}>
						<span class="ui-lane-row__target">
							<span class="ui-lane-row__lead">
								<span class="msg-conv__avatar">
									<Skeleton shape="circle" width="100%" height="100%" animation="shimmer" />
								</span>
							</span>
							<span class="ui-lane-row__text">
								<span class="ui-lane-row__head">
									<span class="ui-lane-row__label">
										<LaneBar width={cycle(LANE_NAME_WIDTHS, i)} />
									</span>
									<span class="ui-lane-row__meta">
										<LaneBar width="1.75rem" />
									</span>
								</span>
								<span class="ui-lane-row__subtitle">
									<LaneBar width={cycle(LANE_PREVIEW_WIDTHS, i)} />
								</span>
							</span>
						</span>
					</div>
				),
			)}
		</SkeletonRegion>
	);
}
// #endregion
