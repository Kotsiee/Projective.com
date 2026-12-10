import type { JSX } from "preact";
import { MetaLine } from "@projective/ui/display";
import { ChecklistRow } from "@projective/ui/navigation";
import type { StepRowView } from "../core/score-model.ts";
import { armTargetFlash } from "../core/target-flash.ts";

/**
 * DiscoveryChecklistRow — one Discovery Score step or growth action (Decision #675), as the house
 * `ChecklistRow`: the whole row is one link to where the step is done, the step's own glyph in a 28px
 * `--surface-2` icon well on the left (Decision #716 — `shield-check` for identity, `wallet` for
 * payouts; done, a `--primary` check badge sits on the well), and
 * on the right the step's points with what it unlocks as one `MetaLine` — `+12 pts · Unlocks
 * Explore` — never a pill (§B.11). The row holds no second control (Decision #689 retired the gate
 * step's nested `Verify identity` button: the row's own link goes to the same place).
 *
 * A DONE step is no longer something to act on, so it renders static (Decision #689): no `href`, so
 * no border, no lift, no chevron and a default cursor — the house `ui-checklist-row--static` — and
 * the list greys it under its `Completed` divider. So does a step the viewer may not take (a business's
 * step without its capability, Decision #719): `href` is `null`, and its subtitle says whose it is.
 */
export interface DiscoveryChecklistRowProps {
	row: StepRowView;
	/** Called when the row is followed (e.g. to close the modal hosting it). */
	onNavigate?: () => void;
}

export function DiscoveryChecklistRow(
	{ row, onNavigate }: DiscoveryChecklistRowProps,
): JSX.Element {
	return (
		<ChecklistRow
			class="discovery-row"
			icon={row.icon}
			href={row.done ? null : row.href}
			title={row.title}
			subtitle={row.done ? null : row.subtitle}
			done={row.done}
			onNavigate={() => {
				if (row.href) armTargetFlash(row.href);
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
