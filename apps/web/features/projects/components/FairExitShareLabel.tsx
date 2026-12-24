import type { JSX } from "preact";
import "../styles/fair-exit.css";
import { HintPopover } from "@projective/ui/feedback";
import { FAIR_EXIT_HELP_HREF } from "../core/fair-exit-model.ts";

/** Props for {@link FairExitShareLabel}. */
export interface FairExitShareLabelProps {
	/** Set on the hidden copy of the explanation, for the share switch's `aria-describedby`. */
	hintId: string;
	/** Who the rest goes back to, as this dialog addresses them. */
	refundedTo: "the client" | "you";
}

/**
 * FairExitShareLabel — "Work delivered" over a Fair Exit share switch, with how the money splits
 * behind its "?" (Decision #338 ruling P1), so the dialog's lede keeps to what ending does.
 */
export function FairExitShareLabel(props: FairExitShareLabelProps): JSX.Element {
	const split =
		`The work has already earned a floor, the least it settles at, and a higher share raises it. The freelancer is paid that share less their commission. The rest goes back to ${props.refundedTo} with its part of the service fee.`;
	return (
		<span class="fexit__label-row">
			<span class="fexit__label" aria-hidden="true">Work delivered</span>
			<HintPopover label="How the money is split">
				<p>{split}</p>
				<p>
					<a class="ui-hit-line" href={FAIR_EXIT_HELP_HREF} target="_blank" rel="noopener">
						How Fair Exit works
						<span class="ui-visually-hidden">(opens in a new tab)</span>
					</a>
				</p>
			</HintPopover>
			<span class="ui-visually-hidden" id={props.hintId}>{split}</span>
		</span>
	);
}
