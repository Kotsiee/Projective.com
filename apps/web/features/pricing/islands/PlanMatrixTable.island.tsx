import type { JSX } from "preact";
import { type DataColumn, DataTable } from "@projective/ui/display";
import { Icon } from "@projective/ui/icons";
import type { MatrixCell, MatrixRow, PlaneMatrix } from "../core/pricing-view.ts";

/**
 * PlanMatrixTable — one plane's comparison as the platform's one table (`DataTable`, Decision #224):
 * a row per lever, a column per plan (SBP S6; audits/subscriptions.md D1, D2). An island because the
 * table is a `role="grid"` whose keyboard model needs its script; it takes only the serialisable
 * {@link PlaneMatrix} the server built.
 *
 * A static comparison: nothing sorts, filters, resizes, reorders or selects, so the table renders none
 * of those controls (§3.11). An included lever is a check icon and an excluded one a dash, each with
 * its words for assistive technology, never a chip (§B.11); a limit is its words ("10 included").
 */
export interface PlanMatrixTableProps {
	matrix: PlaneMatrix;
	/** The table's accessible name ("Team / Agency plans compared"). */
	label: string;
}

/** One cell: the grant's words, a check for an included flag, a dash for a lever not granted. */
function Cell({ cell }: { cell: MatrixCell }): JSX.Element {
	if (cell === null) {
		return (
			<span class="pricing-matrix__none">
				<span aria-hidden="true">–</span>
				<span class="ui-visually-hidden">Not included</span>
			</span>
		);
	}
	if (cell === true) {
		return (
			<span class="pricing-matrix__mark">
				<Icon name="check" size="sm" />
				<span class="ui-visually-hidden">Included</span>
			</span>
		);
	}
	return <span>{cell}</span>;
}

export default function PlanMatrixTable(props: PlanMatrixTableProps): JSX.Element {
	const { matrix } = props;
	const columns: DataColumn<MatrixRow>[] = [
		{
			id: "lever",
			header: "What it includes",
			type: "text",
			value: (row) => row.label,
			sortKey: null,
			fill: true,
			minWidth: 200,
			hideable: false,
		},
		...matrix.plans.map((plan, index): DataColumn<MatrixRow> => ({
			id: plan.code,
			header: plan.label,
			type: "custom",
			render: (row) => <Cell cell={row.cells[index] ?? null} />,
			sortKey: null,
			width: 170,
			hideable: false,
		})),
	];
	return (
		<DataTable
			aria-label={props.label}
			rows={matrix.rows}
			rowKey={(row) => row.label}
			columns={columns}
			selectionMode="none"
			resizable={false}
			reorderable={false}
			columnChooser={false}
			virtualize={false}
		/>
	);
}
