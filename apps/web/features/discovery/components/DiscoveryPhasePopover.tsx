import type { JSX } from "preact";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import type { ScoreCardModel } from "../core/score-model.ts";
import { stripNext } from "../core/score-strip.ts";
import { DiscoveryChecklistRow } from "./DiscoveryChecklistRow.tsx";
import { DiscoveryStepGroup } from "./DiscoveryStepGroup.tsx";

/**
 * DiscoveryPhasePopover — what the split strip's segment A opens (Decision #690): the ACTIVE phase
 * only, light enough to read over the page without dimming it. The phase in the section-header
 * register (`Phase 2`), its name and progress (`Profile & trust · 1 of 3 done`), then its open
 * steps as the house checklist — a composite step as its accordion, opened on the group holding the
 * strip's next step. Every step goes straight to where it is done and flashes it there.
 *
 * The icon-only expand control at the top right opens the full modal (every phase, the scoring
 * rules). Later phases are never listed here: Phase 3 stays out of sight until Phase 2 is done.
 */
export interface DiscoveryPhasePopoverProps {
	model: ScoreCardModel;
	/** Close the popover and open the full Discovery Score modal. */
	onExpand: () => void;
	/** A step was followed: the popover closes so its target is in view. */
	onNavigate: () => void;
}

export function DiscoveryPhasePopover(props: DiscoveryPhasePopoverProps): JSX.Element {
	const { model, onExpand, onNavigate } = props;
	const next = stripNext(model);
	const rows = model.activeRows;
	return (
		<div class="discovery-pop__body">
			<div class="discovery-pop__head">
				<div class="discovery-pop__titles">
					<p class="discovery-pop__eyebrow">{model.current.phase}</p>
					<p class="discovery-pop__title">
						<span class="discovery-pop__name">{model.current.label}</span>
						{model.activeNote ? <span class="discovery-pop__note">{model.activeNote}</span> : null}
					</p>
				</div>
				<Button
					type="button"
					class="discovery-pop__expand"
					variant="text"
					severity="secondary"
					size="sm"
					rounded
					iconOnly
					icon={<Icon name="expand" />}
					aria-label="Open the full Discovery Score"
					title="Open the full Discovery Score"
					onClick={onExpand}
				/>
			</div>
			{rows.length > 0
				? (
					<ol class="ui-checklist discovery-pop__list" aria-label={`${model.current.label} steps`}>
						{rows.map((row) =>
							row.parts.length > 0
								? (
									<DiscoveryStepGroup
										key={row.id}
										row={row}
										defaultOpen={row.parts.some((p) => !p.done && p.href === next?.href)}
										onNavigate={onNavigate}
									/>
								)
								: <DiscoveryChecklistRow key={row.id} row={row} onNavigate={onNavigate} />
						)}
					</ol>
				)
				: <p class="discovery-pop__empty">Every step in this phase is done.</p>}
		</div>
	);
}
