import type { JSX } from "preact";
import { MetaLine } from "@projective/ui/display";
import { Button } from "@projective/ui/fields";
import { ChecklistRow } from "@projective/ui/navigation";
import type { ScoreRow } from "../core/score-model.ts";

/**
 * DiscoveryChecklistRow — one Discovery Score step or growth action (Decision #675), as the house
 * `ChecklistRow`: the whole row is one link to where the step is done, a 20px ring on the left (filled
 * `--primary` with a check once complete, the title stepping back to `--text-secondary`), and on the
 * right the step's points with what it unlocks as one `MetaLine` — `+12 pts · Unlocks Explore` —
 * never a pill (§B.11). An optional control (the gate step's `Verify identity`) sits above the row's
 * link and keeps its own behaviour.
 *
 * `emphasis` decides that control: `fill` where this card owns the page's one fill, `quiet` — a text
 * button — where the host already holds it.
 */
export interface DiscoveryChecklistRowProps {
	row: ScoreRow;
	emphasis: "fill" | "quiet";
	/** Called when the row or its control is followed (e.g. to close the modal hosting it). */
	onNavigate?: () => void;
}

export function DiscoveryChecklistRow(props: DiscoveryChecklistRowProps): JSX.Element {
	const { row, emphasis, onNavigate } = props;
	return (
		<ChecklistRow
			class="discovery-row"
			href={row.href}
			title={row.title}
			subtitle={row.done ? null : row.subtitle}
			done={row.done}
			onNavigate={onNavigate}
			meta={
				<MetaLine
					as="span"
					class="discovery-row__meta"
					items={[{ text: row.points, tabular: true }, row.unlocks]}
				/>
			}
			action={row.action
				? (
					<Button
						href={row.action.href}
						onClick={onNavigate}
						size="sm"
						label={row.action.label}
						class="discovery-row__action"
						{...(emphasis === "fill"
							? { severity: "primary" as const }
							: { variant: "text" as const, severity: "primary" as const })}
					/>
				)
				: null}
		/>
	);
}
