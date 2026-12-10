import type { JSX, RefObject } from "preact";
import type { Signal } from "@preact/signals";
import "@features/discovery/styles/discovery-score.css";
import { Dialog } from "@projective/ui/feedback";
import { ScoreHelpLink } from "@features/discovery/components/ScoreHelpLink.tsx";
import { DiscoveryChecklistRow } from "@features/discovery/components/DiscoveryChecklistRow.tsx";
import { DiscoveryStepGroup } from "@features/discovery/components/DiscoveryStepGroup.tsx";
import {
	JourneyList,
	PhaseBar,
	ScoreFigure,
	ScoreRun,
} from "@features/discovery/components/ScoreParts.tsx";
import { READINESS_TITLE } from "../core/readiness-model.ts";
import { READINESS_COMPLETE_LINE, type ReadinessCardModel } from "../core/readiness-card.ts";

/**
 * ReadinessScoreModal — a business's Readiness Score in full (Decision #716): the Discovery Score
 * modal's own layout, so a person, a team and a business read one family. It is the same house
 * `Dialog`, 680px (`--discovery-modal-w`) with `--space-6` around the body. Inside: the figure in the
 * display register with the phase reached as meta, a phase bar split Profile & trust · Team · Money ·
 * Go live by each phase's points and filled in order, and the phase list. Then the open steps, with the
 * done ones greyed last under `Completed`; every step carries its glyph in a 28px icon well (`building`
 * for the profile, `shield-check` for KYB, `user-plus` for the invite, `wallet` for funding). The
 * profile is the Discovery Score's accordion (Decision #719): brand mark, headline, description and
 * location, each opening its own editor. The footer links to `/help/discovery-score#businesses`.
 *
 * A step the viewer may take is a row link straight to where it is done. One they may not is static,
 * and its subtitle says whose step it is. Following a step closes the modal first, so its editor is
 * in view.
 */
export interface ReadinessScoreModalProps {
	/** Bound visibility — a Signal (the `Dialog` contract). */
	visible: Signal<boolean>;
	model: ReadinessCardModel;
	/** Where focus returns when the modal closes: the pill's left segment. */
	returnFocusRef?: RefObject<HTMLElement | null>;
}

export function ReadinessScoreModal(
	{ visible, model, returnFocusRef }: ReadinessScoreModalProps,
): JSX.Element {
	const close = () => (visible.value = false);
	return (
		<Dialog
			visible={visible}
			header={READINESS_TITLE}
			width="var(--discovery-modal-w)"
			class="discovery-modal"
			returnFocusRef={returnFocusRef}
			footer={<ScoreHelpLink href={model.helpHref} />}
		>
			<section
				class="discovery-score discovery-modal__card"
				aria-label={READINESS_TITLE}
				data-phase={model.complete ? "growth" : "setup"}
			>
				<ScoreFigure score={model.score} max={model.max} meta={[model.phase]} />
				<PhaseBar
					label={READINESS_TITLE}
					value={model.score}
					max={model.max}
					valueText={model.valueText}
					segments={model.segments}
				/>
				<JourneyList steps={model.journey} label="The business's phases" />
				{model.complete ? <p class="discovery-score__done">{READINESS_COMPLETE_LINE}</p> : null}
				<div class="discovery-score__steps">
					{model.runs.map((run) => (
						<ScoreRun
							key={run.id}
							id={run.id}
							label={run.label}
							listLabel={run.label ?? "Readiness steps"}
						>
							{run.rows.map((row) =>
								row.parts.length > 0
									? (
										<DiscoveryStepGroup
											key={row.id}
											row={row}
											defaultOpen={!row.done}
											onNavigate={close}
										/>
									)
									: <DiscoveryChecklistRow key={row.id} row={row} onNavigate={close} />
							)}
						</ScoreRun>
					))}
				</div>
			</section>
		</Dialog>
	);
}
