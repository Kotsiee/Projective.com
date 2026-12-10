import type { JSX } from "preact";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import type { ScoreCardModel, StepRowView } from "../core/score-model.ts";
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
	return (
		<PhasePopoverBody
			eyebrow={model.current.phase}
			name={model.current.label}
			note={model.activeNote || null}
			rows={model.activeRows}
			nextHref={stripNext(model)?.href ?? null}
			expandLabel="Open the full Discovery Score"
			onExpand={onExpand}
			onNavigate={onNavigate}
		/>
	);
}

/**
 * The active phase as a split pill's popover lists it (Decision #690), for any score (Decision #719:
 * a business's Readiness Score opens the same popover): the phase in the section-header register, its
 * name and progress, its open steps — a step with parts as its accordion, opened on the group holding
 * the pill's next step — and the icon-only expand into the full modal.
 */
export interface PhasePopoverBodyProps {
	/** `Phase 2`. */
	eyebrow: string;
	/** `Profile & trust`. */
	name: string;
	/** `1 of 3 done`, or `null`. */
	note: string | null;
	/** The active phase's open steps. */
	rows: readonly StepRowView[];
	/** The pill's next step: the group holding it starts open. */
	nextHref: string | null;
	/** The expand control's name: `Open the full Discovery Score`. */
	expandLabel: string;
	onExpand: () => void;
	onNavigate: () => void;
}

export function PhasePopoverBody(props: PhasePopoverBodyProps): JSX.Element {
	const { rows, nextHref, onExpand, onNavigate } = props;
	return (
		<div class="discovery-pop__body">
			<div class="discovery-pop__head">
				<div class="discovery-pop__titles">
					<p class="discovery-pop__eyebrow">{props.eyebrow}</p>
					<p class="discovery-pop__title">
						<span class="discovery-pop__name">{props.name}</span>
						{props.note ? <span class="discovery-pop__note">{props.note}</span> : null}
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
					aria-label={props.expandLabel}
					title={props.expandLabel}
					onClick={onExpand}
				/>
			</div>
			{rows.length > 0
				? (
					<ol class="ui-checklist discovery-pop__list" aria-label={`${props.name} steps`}>
						{rows.map((row) =>
							row.parts.length > 0
								? (
									<DiscoveryStepGroup
										key={row.id}
										row={row}
										defaultOpen={row.parts.some((p) => !p.done && p.href === nextHref)}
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
