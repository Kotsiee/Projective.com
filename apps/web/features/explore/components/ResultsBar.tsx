import type { JSX } from "preact";
import { Button } from "@projective/ui/fields";
import { OverlayBadge } from "@projective/ui/display";
import { Tooltip } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import type { ExploreSortDir } from "@projective/types/explore";
import { SortControl } from "./SortControl.tsx";

/** The locale the count formats in — fixed so SSR and the client print the same figure. */
const COUNT_LOCALE = "en-US";

/**
 * The filter toggle the bar leads with, when the page has a filter surface for this scope. `column`
 * shows and hides the desktop column (the guest's own, or the signed-in shell lane) it names through
 * `aria-controls`; `dialog` opens the phone's bottom sheet or a guest's tablet drawer; `lane` opens the
 * signed-in shell's lane over the page on a tablet.
 */
export interface ResultsBarFilters {
	mode: "column" | "dialog" | "lane";
	/** Whether the surface is showing (the column) or open (the dialog). The lane says so itself. */
	open: boolean;
	/** Facets off their default — any at all puts the dot on the toggle. */
	activeCount: number;
	onToggle: () => void;
}

/** The results bar's inputs. */
export interface ResultsBarProps {
	/** The result count, or `null` while a failed refinement shows its notice instead. */
	count: number | null;
	query: string;
	/** Absent on the "All" scope, which carries no facets of its own (Decision #359). */
	filters?: ResultsBarFilters;
	sort: string;
	dir: ExploreSortDir | null;
	onSort: (value: string) => void;
	onDir: (dir: ExploreSortDir) => void;
}

/**
 * ResultsBar — the single row above the results: a circular 40px filter toggle at the inline-start
 * edge, the result count beside it in the Meta register, and the sort pair at the inline-end edge.
 *
 * The toggle is the tier-4 neutral outlined icon Button (`--hairline-strong` at rest) under a portal
 * Tooltip, and it says "filters are set" with a solid `--primary` dot on its top-end corner — a mark,
 * never a figure: the count of applied filters already sits in the panel's own header, and a numeric
 * pill here would be a second, competing count (§B.11). The dot wrapper is always rendered and only
 * its mark hidden, so a filter landing never remounts the button under the reader's focus.
 *
 * The count is Meta — `--text-sm`, normal weight, `--text-secondary`, tabular figures. It is a
 * description of the results, not a heading over them, so it carries no bold figure.
 */
export function ResultsBar(
	{ count, query, filters, sort, dir, onSort, onDir }: ResultsBarProps,
): JSX.Element {
	return (
		<div class="ex-dash__bar">
			<div class="ex-dash__lead">
				{filters && <FilterToggle {...filters} />}
				{count !== null && (
					<p class="ex-dash__count" aria-live="polite">
						{count.toLocaleString(COUNT_LOCALE)} {count === 1 ? "result" : "results"}
						{query && <>{" "}for “{query}”</>}
					</p>
				)}
			</div>
			<div class="ex-dash__tools">
				<SortControl value={sort} query={query} dir={dir} onChange={onSort} onDirChange={onDir} />
			</div>
		</div>
	);
}

function FilterToggle({ mode, open, activeCount, onToggle }: ResultsBarFilters): JSX.Element {
	const column = mode === "column";
	const action = column && open ? "Hide filters" : "Show filters";
	const name = activeCount > 0
		? `${action} (${activeCount} ${activeCount === 1 ? "filter" : "filters"} applied)`
		: action;
	return (
		<Tooltip content={action}>
			<OverlayBadge
				class={activeCount > 0
					? "ex-dash__filter-mark"
					: "ex-dash__filter-mark ex-dash__filter-mark--idle"}
				badge={{ dot: true, severity: "primary" }}
			>
				<Button
					class="ex-dash__filter-toggle"
					variant="outlined"
					severity="neutral"
					size="md"
					iconOnly
					rounded
					icon={<Icon name={column && !open ? "filter-off" : "filter"} size="sm" />}
					aria-label={name}
					aria-expanded={mode === "lane" ? undefined : open}
					aria-controls={mode === "dialog" ? undefined : "explore-filter-lane"}
					aria-haspopup={mode === "dialog" ? "dialog" : undefined}
					onClick={onToggle}
				/>
			</OverlayBadge>
		</Tooltip>
	);
}
