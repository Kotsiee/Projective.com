import type { JSX } from "preact";
import "../styles/fair-exit.css";
import { MetaLine } from "@projective/ui/display";
import type { FairExitFloor, FairExitTier } from "../types/projects-types.ts";
import { raisedMoreText, raisedTickets } from "../core/fair-exit-model.ts";

/**
 * FairExitRaised — under a Fair Exit confirmation's figures, the tickets whose floor is above the
 * chosen tier, so they settle at their floor instead (Decision #338 ruling P1): one meta line each,
 * "Mobile companion screens · settles at 100% · a submission is waiting for review", never a box or a
 * tag (§3 gates 6, 7). Renders nothing when the tier is at or above every floor.
 */
export interface FairExitRaisedProps {
	/** Every ticket's floor, as the preview lists it. */
	floors: readonly FairExitFloor[];
	/** The tier chosen; null renders nothing. */
	tier: FairExitTier | null;
}

export function FairExitRaised(props: FairExitRaisedProps): JSX.Element | null {
	const { lines, more } = raisedTickets(props.floors, props.tier);
	if (lines.length === 0) return null;
	const rest = raisedMoreText(more);
	return (
		<div class="fexit__raised" aria-live="polite">
			{lines.map((line) => (
				<MetaLine
					key={line.ticketId}
					class="fexit__raised-line"
					items={[line.title, { text: line.settles, tabular: true }, line.reason]}
				/>
			))}
			{rest
				? <MetaLine class="fexit__raised-line" items={[{ text: rest, tabular: true }]} />
				: null}
		</div>
	);
}
