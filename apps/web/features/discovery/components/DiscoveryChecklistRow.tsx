import type { JSX } from "preact";
import { MetaLine } from "@projective/ui/display";
import { ChecklistRow } from "@projective/ui/navigation";
import type { ScoreRow } from "../core/score-model.ts";
import { armTargetFlash } from "../core/target-flash.ts";

/**
 * DiscoveryChecklistRow — one Discovery Score step or growth action (Decision #675), as the house
 * `ChecklistRow`: the whole row is one link to where the step is done, a 20px ring on the left, and
 * on the right the step's points with what it unlocks as one `MetaLine` — `+12 pts · Unlocks
 * Explore` — never a pill (§B.11). The row holds no second control (Decision #689 retired the gate
 * step's nested `Verify identity` button: the row's own link goes to the same place).
 *
 * A DONE step is no longer something to act on, so it renders static (Decision #689): no `href`, so
 * no border, no lift, no chevron and a default cursor — the house `ui-checklist-row--static` — and
 * the list greys it under its `Completed` divider.
 */
export interface DiscoveryChecklistRowProps {
	row: ScoreRow;
	/** Called when the row is followed (e.g. to close the modal hosting it). */
	onNavigate?: () => void;
}

export function DiscoveryChecklistRow(
	{ row, onNavigate }: DiscoveryChecklistRowProps,
): JSX.Element {
	return (
		<ChecklistRow
			class="discovery-row"
			href={row.done ? null : row.href}
			title={row.title}
			subtitle={row.done ? null : row.subtitle}
			done={row.done}
			onNavigate={() => {
				armTargetFlash(row.href);
				onNavigate?.();
			}}
			meta={
				<MetaLine
					as="span"
					class="discovery-row__meta"
					items={[{ text: row.points, tabular: true }, row.unlocks]}
				/>
			}
		/>
	);
}
