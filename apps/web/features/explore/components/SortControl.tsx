import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { Button, Select } from "@projective/ui/fields";
import { Tooltip } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import type { ExploreSortDir } from "@projective/types/explore";
import { sortOptionsFor } from "../core/filter-config.ts";

/** The sort pair's inputs: the active order and direction, the query they order, and the commits. */
interface SortControlProps {
	value: string;
	query: string;
	/** The direction the order runs in, or `null` when the order is a ranking and cannot be reversed. */
	dir: ExploreSortDir | null;
	onChange: (value: string) => void;
	onDirChange: (dir: ExploreSortDir) => void;
}

/** Why the direction toggle is inert for a ranked order — its tooltip and its accessible name. */
const IRREVERSIBLE: Record<string, string> = {
	best_match: "Relevance order cannot be reversed",
	recommended: "Recommended order cannot be reversed",
};

/**
 * SortControl — the results bar's order pair: the criterion `Select` and, flush beside it, a 40px
 * icon-only direction toggle (`?dir=`). The parent island owns both values and writes them to the
 * URL; a synced local signal keeps the Select controlled across back/forward.
 *
 * Composed from the package `Select` + `Button` rather than the package `SortControl`, because this
 * bar's direction button must be able to REFUSE: the two ranked orders (Best match, Recommended)
 * have no other end, so the toggle stays in place, focusable, `aria-disabled`, with a tooltip saying
 * why — a control that silently vanished would move the Select under the reader's pointer. A field
 * order shows the arrow of the direction it runs in; the tooltip and name say what a press does.
 * Best match is offered only while there is a query (`sortOptionsFor`).
 */
export function SortControl(
	{ value, query, dir, onChange, onDirChange }: SortControlProps,
): JSX.Element {
	const sel = useSignal(value);
	useEffect(() => {
		sel.value = value;
	}, [value]);
	const next: ExploreSortDir = dir === "asc" ? "desc" : "asc";
	const label = dir === null
		? IRREVERSIBLE[value] ?? "This order cannot be reversed"
		: next === "asc"
		? "Sort ascending"
		: "Sort descending";
	return (
		<div class="ex-sort" role="group" aria-label="Sort results">
			<Select
				class="ex-sort__select"
				size="md"
				aria-label="Sort by"
				options={sortOptionsFor(query)}
				value={sel}
				onValueChange={(v) => onChange(v)}
			/>
			<Tooltip content={label}>
				<Button
					class="ex-sort__dir"
					variant="outlined"
					severity="neutral"
					size="md"
					iconOnly
					icon={
						<Icon
							name={dir === null ? "sort" : dir === "asc" ? "arrow-up" : "arrow-down"}
							size="sm"
						/>
					}
					aria-label={label}
					aria-disabled={dir === null ? "true" : undefined}
					onClick={() => {
						if (dir !== null) onDirChange(next);
					}}
				/>
			</Tooltip>
		</div>
	);
}
