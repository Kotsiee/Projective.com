import type { JSX } from "preact";
import { Skeleton, SkeletonRegion } from "@projective/ui/feedback";
import { styleVars } from "@ui/core/style.ts";
import "@web/features/projects/styles/file-card.css";
import "../styles/files-hub.css";

/**
 * FilesSkeleton — the hub body's placeholders for a location nothing is held for, in the geometry of
 * the view that will replace them, so the swap to real rows moves nothing.
 *
 * - **Grid** — the `VirtualGrid` the hub mounts: cells exactly the zoom's column width (capped at the
 *   row), the same gap between cells and rows, and each cell the two card families' shared shape: a
 *   square thumbnail over the 62px `.fx-card__meta` caption. The caption is the REAL one, so each line
 *   placeholder sits in the real name and byline line boxes.
 * - **List** — `FileTable`'s default columns (lead check · Name · Sender · Date · Size · kebab), its
 *   2.5rem header and rows at the zoom's row height, each placeholder inside the table's own cell and
 *   label typography. Columns drop at the widths the table drops them (`files-hub.css`).
 *
 * Pure: the host passes the geometry it reads from the zoom store. The region announces itself.
 */

// #region Props
interface GridProps {
	view: "grid";
	/** The cell width the grid lays out at this zoom, in px (before the row caps it). */
	cellWidth: number;
	/** The gap between cells and between rows, in px. */
	gap: number;
}

interface ListProps {
	view: "list";
	/** The table's row height at this zoom, in px. */
	rowHeight: number;
}

/** Props for {@link FilesSkeleton}: the view in force and the geometry it lays out at. */
export type FilesSkeletonProps = GridProps | ListProps;
// #endregion

// #region Constants
/** Placeholder cells in a grid: a couple of rows at a mid zoom. */
const GRID_CELLS = 12;

/** Placeholder rows in a list, as many as the table's own first load draws. */
const LIST_ROWS = 8;

/** What loading is announced as. */
const LOADING_LABEL = "Loading files";

/** A stable, varied width for placeholder `n` of a column, so rows read as text and not as bars. */
function lineWidth(n: number, column: number, from: number, span: number): string {
	return `${from + ((n * 7 + column * 13) % span)}%`;
}
// #endregion

// #region Grid
function GridPlaceholders({ cellWidth, gap }: GridProps): JSX.Element {
	return (
		<div
			class="fh-skel"
			style={styleVars({ "--fh-skel-cell": `${cellWidth}px`, "--fh-skel-gap": `${gap}px` })}
		>
			<SkeletonRegion label={LOADING_LABEL} class="fh-skel__grid">
				{Array.from({ length: GRID_CELLS }, (_, n) => (
					<div key={n} class="fh-skel__tile">
						<Skeleton
							animation="shimmer"
							height="auto"
							radius="var(--card-radius)"
							class="fh-skel__thumb"
						/>
						<span class="fx-card__meta">
							<span class="fx-card__name">
								<Skeleton
									shape="text"
									animation="shimmer"
									width={lineWidth(n, 0, 55, 30)}
									height="1em"
									class="fh-skel__line"
								/>
							</span>
							<span class="fx-card__by">
								<Skeleton
									shape="circle"
									animation="shimmer"
									width="var(--space-4)"
									height="var(--space-4)"
									class="fh-skel__mark"
								/>
								<span class="fx-card__sender fh-skel__fill">
									<Skeleton
										shape="text"
										animation="shimmer"
										width={lineWidth(n, 1, 35, 25)}
										height="1em"
										class="fh-skel__line"
									/>
								</span>
							</span>
						</span>
					</div>
				))}
			</SkeletonRegion>
		</div>
	);
}
// #endregion

// #region List
/** One body cell: a placeholder line in the table's own cell typography. */
function ListCell(
	{ column, n, align }: { column: "sender" | "date" | "size"; n: number; align?: "end" },
): JSX.Element {
	const at = column === "sender" ? 1 : column === "date" ? 2 : 3;
	return (
		<span class={`ui-dt__cell fh-skel__col--${column}`} data-align={align}>
			<span class="fh-skel__fill">
				<Skeleton
					shape="text"
					animation="shimmer"
					width={lineWidth(n, at, 40, 35)}
					height="1em"
					class="fh-skel__line"
				/>
			</span>
		</span>
	);
}

/** One header label, static, in the table's own header typography. */
function ListHead(
	{ label, column, align }: { label: string; column?: string; align?: "end" },
): JSX.Element {
	return (
		<span class={column ? `ui-dt__th fh-skel__col--${column}` : "ui-dt__th"} data-align={align}>
			<span class="ui-dt__sort ui-dt__sort--static">{label}</span>
		</span>
	);
}

function ListPlaceholders({ rowHeight }: ListProps): JSX.Element {
	return (
		<div class="fh-skel" style={styleVars({ "--fh-skel-row": `${rowHeight}px` })}>
			<SkeletonRegion label={LOADING_LABEL} class="fh-skel__list">
				<div class="fh-skel__row fh-skel__row--head">
					<span class="fh-skel__lead" />
					<ListHead label="Name" />
					<ListHead label="Sender" column="sender" />
					<ListHead label="Date" column="date" />
					<ListHead label="Size" column="size" align="end" />
					<span class="fh-skel__tail" />
				</div>
				{Array.from({ length: LIST_ROWS }, (_, n) => (
					<div key={n} class="fh-skel__row">
						<span class="fh-skel__lead" />
						<span class="ui-dt__cell">
							<Skeleton
								animation="shimmer"
								width="var(--fh-skel-mark)"
								height="var(--fh-skel-mark)"
								radius="var(--radius-sm)"
								class="fh-skel__mark"
							/>
							<span class="ui-dt__name fh-skel__fill">
								<Skeleton
									shape="text"
									animation="shimmer"
									width={lineWidth(n, 0, 45, 35)}
									height="1em"
									class="fh-skel__line"
								/>
							</span>
						</span>
						<ListCell column="sender" n={n} />
						<ListCell column="date" n={n} />
						<ListCell column="size" n={n} align="end" />
						<span class="fh-skel__tail" />
					</div>
				))}
			</SkeletonRegion>
		</div>
	);
}
// #endregion

/** The placeholders for the view in force. */
export function FilesSkeleton(props: FilesSkeletonProps): JSX.Element {
	return props.view === "grid" ? <GridPlaceholders {...props} /> : <ListPlaceholders {...props} />;
}
