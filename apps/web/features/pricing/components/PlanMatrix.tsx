import type { JSX } from "preact";
import { Icon } from "@projective/ui/icons";
import PlanMatrixTable from "../islands/PlanMatrixTable.island.tsx";
import type { MatrixCell, PlaneMatrix } from "../core/pricing-view.ts";

/**
 * PlanMatrix — one plane's comparison (SBP S6; audits/subscriptions.md D1, D2, D8): rows are the levers,
 * columns are the plane's plans. From `--bp-md` of page width it is the `DataTable` island
 * ({@link PlanMatrixTable}); below it, where a table of four plans cannot be read, the same facts fold
 * into one `<details>` per plan, each listing what that plan includes. CSS shows one or the other; both
 * are in the server HTML. Unboxed: the table draws its own rows and the disclosures one hairline each.
 */
export interface PlanMatrixProps {
	matrix: PlaneMatrix;
	/** The plane's name, for the table's accessible name ("Team / Agency"). */
	planeLabel: string;
	/** The heading's id, so the section is named by it. */
	headingId: string;
}

/** A disclosure line's value: the grant's words, "Included", or "Not included". */
function cellWords(cell: MatrixCell): string {
	if (cell === null) return "Not included";
	return cell === true ? "Included" : cell;
}

export function PlanMatrix(props: PlanMatrixProps): JSX.Element | null {
	const { matrix } = props;
	if (matrix.rows.length === 0) return null;
	return (
		<section class="pricing-matrix" aria-labelledby={props.headingId}>
			<h3 class="pricing-matrix__title" id={props.headingId}>Compare plans</h3>
			<div class="pricing-matrix__table">
				<PlanMatrixTable matrix={matrix} label={`${props.planeLabel} plans compared`} />
			</div>
			<ul class="pricing-matrix__plans">
				{matrix.plans.map((plan, index) => (
					<li key={plan.code} class="pricing-matrix__plan">
						<details>
							<summary class="pricing-matrix__summary">
								{plan.label}
								<Icon name="chevron-down" size="sm" class="pricing-matrix__chevron" />
							</summary>
							<dl class="pricing-matrix__levers">
								{matrix.rows.map((row) => (
									<div key={row.label} class="pricing-matrix__lever">
										<dt>{row.label}</dt>
										<dd>{cellWords(row.cells[index] ?? null)}</dd>
									</div>
								))}
							</dl>
						</details>
					</li>
				))}
			</ul>
		</section>
	);
}
